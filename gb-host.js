#!/usr/bin/env node
// gb-host.js
//
// The Node process behind the `ghostbridge` CLI. It owns the things the
// binding architecture (design.md) says the host owns: CLI parsing,
// Chromium lifecycle (puppeteer-core over CDP), target page management,
// the loopback server that serves BOTH the dedicated runtime page AND the
// blocking sync channel, and process exit codes.
//
// The user script does NOT run here. It runs inside a dedicated Chromium
// page context (gb-runtime) that this host serves. Only callback-shaped
// operations (page.open, rendering later) plus the sync channel cross to
// the host; synchronous semantics (page.evaluate, fs later, phantom.exit)
// hold by construction because the runtime blocks on a loopback XHR until
// the host answers. The sync-channel primitive itself was de-risked in
// proofs/sync-channel.js (BLOCKED + REAL VALUE).
//
// Usage: node gb-host.js <script.js> [args...]

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const puppeteer = require('puppeteer-core');
const { findExecutable, launchArgs } = require('./gb-chromium.js');
const { createFsHost } = require('./gb-fs.js');
const pageSupport = require('./gb-page.js');
const warm = require('./gb-warm.js');
const { createServerHost } = require('./gb-server.js');
const { createChildHost } = require('./gb-child.js');

const CONSOLE_DRAIN_MS = +(process.env.GB_CONSOLE_DRAIN_MS || 3000); // upper bound on waiting for console output at exit
const WATCHDOG_MS = +(process.env.GB_WATCHDOG_MS || 60000);

// Set true once terminate() runs, so a teardown race (e.g. a pending
// runtimePage.evaluate rejecting as the browser closes) doesn't print a
// misleading "fatal" over the exit code we already chose.
let __terminating = false;

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function sendJson(res, obj) {
  const body = JSON.stringify(obj);
  res.setHeader('content-type', 'application/json');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

// PhantomJS module resolution: the requiring module's directory, then
// libraryPath. Supports name, name.js, name.json (PhantomJS 2.1.1's require.extensions
// order), name/index.js, name/package.json main.
function resolveModule(name, fromDir, init) {
  const bases = name && name.startsWith('/')
    ? ['/']
    : [fromDir || init.scriptDir, ...(init.libraryPath || [])];
  for (const base of bases) {
    const direct = path.join(base, name);
    const candidates = [direct, direct + '.js', direct + '.json', path.join(direct, 'index.js')];
    for (const c of candidates) {
      if (isFile(c)) return { ok: true, value: { source: fs.readFileSync(c, 'utf8'), filename: c } };
    }
    const pkgPath = path.join(direct, 'package.json');
    if (isFile(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg.main) {
          const main = path.join(direct, pkg.main);
          if (isFile(main)) return { ok: true, value: { source: fs.readFileSync(main, 'utf8'), filename: main } };
        }
      } catch { /* malformed package.json, skip */ }
    }
  }
  return { ok: false, error: "Cannot find module '" + name + "'" };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    console.error('usage: ghostbridge <script.js> [args...]');
    process.exit(1);
  }
  // Leading options (the shim forwards the PhantomJS options GhostBridge supports).
  const options = { localUrlAccess: true, ignoreSslErrors: false, webSecurity: true };
  while (argv.length && /^--[a-z-]+=/.test(argv[0])) {
    const [k, v] = [argv[0].slice(2, argv[0].indexOf('=')), argv[0].slice(argv[0].indexOf('=') + 1)];
    const bool = /^(true|yes)$/i.test(v) ? true : /^(false|no)$/i.test(v) ? false : null;
    if ((k === 'local-url-access' || k === 'ignore-ssl-errors' || k === 'web-security') && bool === null) {
      console.error('Error: Invalid value for --' + k + ': ' + v);
      process.exit(1);
    }
    // Set by bin/phantomjs: the pid of the process that spawned the shim. Runs with the
    // same scope share one warm Chromium (gb-warm.js). Absent (direct host runs): cold launch.
    if (k === 'gb-warm-scope') { if (/^\d+$/.test(v)) options.warmScope = +v; argv.shift(); continue; }
    if (k === 'local-url-access') options.localUrlAccess = bool;
    else if (k === 'ignore-ssl-errors') options.ignoreSslErrors = bool;
    else if (k === 'web-security') options.webSecurity = bool;
    // --ssl-protocol=any: Chromium's own TLS range (the shim rejects any other value).
    else if (k === 'ssl-protocol' && /^any$/i.test(v)) { /* nothing to set */ }
    else { console.error('Error: Option --' + k + ' is not supported by GhostBridge'); process.exit(1); }
    argv.shift();
  }
  if (argv.length === 0) {
    console.error('usage: ghostbridge [options] <script.js> [args...]');
    process.exit(1);
  }
  const scriptArg = argv[0];
  const userArgs = argv.slice(1);
  const scriptAbs = path.resolve(scriptArg);

  let scriptSource;
  try {
    scriptSource = fs.readFileSync(scriptAbs, 'utf8');
  } catch (e) {
    console.error('ghostbridge: cannot read script ' + scriptArg + ': ' + e.message);
    process.exit(1);
  }

  const scriptName = scriptArg; // as invoked, matching PhantomJS phantom.scriptName
  const scriptDir = path.dirname(scriptAbs);
  const TOKEN = crypto.randomBytes(16).toString('hex');

  const init = {
    token: TOKEN,
    scriptName,
    scriptDir,
    args: [scriptName, ...userArgs],   // system.args: script name first
    phantomArgs: userArgs,             // phantom.args: after script name
    env: process.env,
    cwd: process.cwd(), // the fs working directory at start (gb-runtime resolves fs.absolute locally)
    pid: process.pid,
    libraryPath: [scriptDir],
    version: { major: 2, minor: 1, patch: 1 }, // PhantomJS 2.1.1 (last release)
    os: { architecture: process.arch, name: process.platform, version: process.version },
  };

  const state = {
    exitCode: null,
    terminating: false,
    openPages: 0,
    inFlightOpens: 0,
    topDone: false,
    lastActivity: Date.now(),
  };

  const ctx = {
    TOKEN,
    init,
    scriptSource,
    state,
    browser: null,
    runtimePage: null,
    targetPages: {},
    server: null,
    fsHost: createFsHost(),
    syncInFlight: 0,
    piggyback: [],
    consoleSeen: 0,
    options,
    stdin: { buf: '', eof: false, started: false, waiter: null },
  };
  ctx.dispatch = dispatch;
  ctx.dispatchWait = dispatchWait;
  ctx.serverHost = createServerHost(ctx, (id, type, arg) => dispatch(ctx, id, type, arg));
  ctx.childHost = createChildHost(ctx, (id, type, arg) => dispatch(ctx, id, type, arg));
  // Page events: ride on the reply of a blocking sync op when one is in flight
  // (so they run before that call returns, as PhantomJS would), else dispatch.
  ctx.emit = (pageId, type, arg) => {
    if (ctx.syncInFlight > 0) ctx.piggyback.push({ pageId, type, arg, order: ctx.eventOrder = (ctx.eventOrder || 0) + 1 });
    else dispatch(ctx, pageId, type, arg).catch(() => {});
  };

  // A consumer that closes our stdout/stderr early (e.g. `| head`) is not a
  // crash: swallow EPIPE, shut down cleanly, exit 0.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (e) => {
      if (e && e.code === 'EPIPE') terminate(ctx, 0);
      else throw e;
    });
  }

  // ---- loopback server: serves the runtime page AND the sync channel ----
  ctx.server = http.createServer((req, res) => handleHttp(req, res, ctx));
  await new Promise((resolve, reject) => {
    ctx.server.listen(0, '127.0.0.1', resolve);
    ctx.server.on('error', reject);
  });
  const port = ctx.server.address().port;
  init.origin = 'http://127.0.0.1:' + port;
  init.channelUrl = init.origin + '/' + TOKEN + '/channel';

  // ---- launch Chromium (a launch failure must not hang) ----
  const exec = findExecutable();
  if (!exec) {
    console.error('ghostbridge: no Chromium executable found (set GB_CHROMIUM_PATH)');
    try { ctx.server.close(); } catch {}
    process.exit(1);
  }
  try {
    if (options.warmScope && process.env.GB_WARM !== '0') {
      // Warm path (only via the shim): a Chromium shared by this parent's spawns, one
      // browser context per run. Cold first spawn = the warm instance starting up.
      const info = await warm.acquire(options.warmScope, exec, options);
      ctx.lease = await warm.lease(info);
      const mine = new Set([ctx.lease.contextId]);
      ctx.browser = await puppeteer.connect({
        browserWSEndpoint: info.ws,
        // Only this run's contexts are attached: other runs' pages are never touched.
        targetFilter: (t) => {
          const i = t._getTargetInfo();
          return i.type === 'browser' || (!!i.browserContextId && mine.has(i.browserContextId));
        },
      });
      ctx.allowContext = (c) => { mine.add(c.id); ctx.lease.add(c.id); };
      ctx.context = ctx.browser.browserContexts().find((c) => c.id === ctx.lease.contextId);
      if (!ctx.context) throw new Error('warm Chromium: handed-out context ' + ctx.lease.contextId + ' not found');
      // The context's pre-made about:blank pages: the runtime page, then target pages (gb-page.js createTarget).
      ctx.sparePages = await ctx.context.pages();
    } else {
      ctx.browser = await puppeteer.launch({
        executablePath: exec,
        headless: true,
        args: launchArgs(options),
      });
    }
  } catch (e) {
    console.error('ghostbridge: chromium launch failed: ' + e.message);
    try { ctx.server.close(); } catch {}
    process.exit(1);
  }
  ctx.browser.on('disconnected', () => {
    if (!state.terminating) {
      console.error('ghostbridge: chromium disconnected unexpectedly');
      terminate(ctx, 1);
    }
  });
  if (ctx.context) {
    // puppeteer.launch kills Chromium on these signals (SIGINT: exit 130; SIGTERM and
    // SIGHUP: Chromium goes away, which the 'disconnected' handler above turns into
    // exit 1). A connected run keeps the shared Chromium, so it releases its own
    // contexts and exits with the same codes and the same message.
    process.on('SIGINT', () => { releaseContexts(ctx).finally(() => process.exit(130)); });
    for (const sig of ['SIGTERM', 'SIGHUP']) {
      process.on(sig, () => {
        if (state.terminating) return;
        state.terminating = true; __terminating = true;
        console.error('ghostbridge: chromium disconnected unexpectedly');
        releaseContexts(ctx).finally(() => process.exit(1));
      });
    }
  }

  // ---- the dedicated runtime page (NOT the page under test) ----
  ctx.runtimePage = (ctx.sparePages && ctx.sparePages.shift()) || await (ctx.context || ctx.browser).newPage();
  // The user script's own console.log writes to the host's real stdout.
  // Console events reach the host asynchronously over CDP, so exit has to wait
  // for them (see drainConsole). `consoleSeen` counts lines actually written.
  // GB_TEST_CONSOLE_DELAY_MS is a fault-injection seam used only by the gate:
  // it delays each write to prove the exit path really waits.
  const consoleDelay = +(process.env.GB_TEST_CONSOLE_DELAY_MS || 0);
  ctx.runtimePage.on('console', (m) => {
    ctx.state.lastActivity = Date.now(); // user output is activity; don't trip the watchdog
    const t = m.text();
    const isErr = m.type() === 'error';
    const write = () => {
      if (isErr) process.stderr.write(t + '\n');
      else process.stdout.write(t + '\n');
      ctx.consoleSeen++;
    };
    if (consoleDelay > 0) setTimeout(write, consoleDelay);
    else write();
  });
  // An uncaught error in the runtime (incl. the user script) is fatal.
  ctx.runtimePage.on('pageerror', (err) => {
    if (ctx.state.errorsHandled > 0) { ctx.state.errorsHandled--; return; } // went to phantom.onError
    console.error('ghostbridge: runtime error: ' + (err && err.message ? err.message : err));
    if (!state.terminating) terminate(ctx, 1);
  });

  // runtime.html's load includes the user script's synchronous top-level (it is a plain
  // <script> tag), and PhantomJS puts no bound on that. The bound here is on silence: the
  // load fails only after 30 s with no channel traffic. A top-level that keeps calling the
  // bridge (CasperJS's patched require makes dozens of fs round trips per module, slow on a
  // loaded machine) runs to its end (Session 14 R2).
  ctx.state.lastActivity = Date.now();
  await untilIdleFails(ctx, ctx.runtimePage.goto(init.origin + '/' + TOKEN + '/runtime.html', {
    waitUntil: 'load',
    timeout: 0,
  }), 30000, 'runtime page load');

  // gb-runtime.js declares ready; then the user-script tag runs.
  await waitUntil(() => ctx.runtimePage.evaluate(() => !!window.__gbReady), 10000, 'runtime ready');

  // Wait for the user script's top-level to finish (script onload) or fail.
  try {
    const topResult = await waitUntil(
      () => ctx.runtimePage.evaluate(() =>
        window.__gbTopDone ? 'done' : (window.__gbUserError ? 'error' : null)
      ),
      30000,
      'user script top-level'
    );
    if (topResult === 'error') {
      const uerr = await ctx.runtimePage.evaluate(() => String(window.__gbUserError || 'unknown error'));
      console.error('ghostbridge: script failed to load: ' + uerr);
      terminate(ctx, 1);
      return;
    }
  } catch (e) {
    console.error('ghostbridge: ' + e.message);
    terminate(ctx, 1);
    return;
  }
  state.topDone = true;

  // ---- drain: run until phantom.exit or idle ----
  await drain(ctx);
}

// ---------- HTTP routing ----------
async function handleHttp(req, res, ctx) {
  const url = req.url;
  // Chromium requests /favicon.ico at the origin root, not under the token
  // prefix; answer 204 before the prefix check so it never 404s noisily.
  if (url.indexOf('favicon') !== -1) { res.statusCode = 204; return res.end(); }
  const prefix = '/' + ctx.TOKEN + '/';
  if (!url.startsWith(prefix)) { res.statusCode = 404; return res.end(); }
  const rel = url.slice(prefix.length).split('?')[0];

  if (rel === 'runtime.html' && req.method === 'GET') {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.end(runtimeHtml(ctx));
  }
  if (rel === 'gb-runtime.js' && req.method === 'GET') {
    res.setHeader('content-type', 'application/javascript; charset=utf-8');
    return res.end(gbRuntimeSource());
  }
  if (rel === 'user-script.js' && req.method === 'GET') {
    res.setHeader('content-type', 'application/javascript; charset=utf-8');
    return res.end(ctx.scriptSource);
  }
  if (rel === 'channel' && req.method === 'POST') {
    return handleChannel(req, res, ctx);
  }
  res.statusCode = 404;
  res.end();
}

async function handleChannel(req, res, ctx) {
  ctx.state.lastActivity = Date.now();
  let body;
  try { body = await readBody(req); } catch { return sendJson(res, { ok: false, error: 'bad body' }); }
  let msg;
  try { msg = JSON.parse(body); } catch { return sendJson(res, { ok: false, error: 'bad json' }); }
  const { op, payload } = msg || {};

  // evaluate and page ops can trigger page-side alerts while the runtime is
  // blocked on this very request. Alerts raised meanwhile ride on the reply
  // (`events`) and run in the runtime before the sync call returns.
  // pageConfig too (Session 14 R3): applying a setting sends DevTools commands to the page,
  // which Chromium holds while a page-started navigation is under way (see serverKick).
  const blocking = op === 'evaluate' || op === 'page' || op === 'pageConfig';
  if (blocking) ctx.syncInFlight++;
  const done = () => { if (blocking) ctx.syncInFlight--; };
  const reply = (obj) => {
    const ev = ctx.piggyback.splice(0);
    // A `retry` reply already carries events (navigationGuard): deliver all in the order raised.
    if (ev.length) obj.events = (obj.events || []).concat(ev).sort((x, y) => (x.order || 0) - (y.order || 0));
    done();
    return sendJson(res, obj);
  };

  if (op === 'errorHandled') {
    // phantom.onError is about to handle an uncaught runtime error: the matching
    // pageerror event (async, CDP) must not be fatal.
    ctx.state.errorsHandled = (ctx.state.errorsHandled || 0) + 1;
    return reply({ ok: true });
  }

  if (op === 'evaluate') {
    const { pageId, src, args } = payload || {};
    if (ctx.selfClosed && ctx.selfClosed[pageId]) return reply({ ok: true, value: null }); // gb-page.js onSelfClosed
    let target;
    try { target = await pageSupport.ensureTarget(ctx, pageId); } catch (e) {
      return reply({ ok: false, error: 'no such page ' + pageId });
    }
    try {
      // Reconstruct the user function in the TARGET page (current frame) and call
      // it with args. The value comes back synchronously to the script because the
      // runtime is blocked on the sync XHR until we respond here.
      const navSince = target.navRequests;
      const r = await pageSupport.onSelfClosed(ctx, pageId, () => navigationGuard(ctx, target, pageId, payload, (msg || {}).evs, () => {
        if (target.initPaused) {
          // inside page.onInitialized: the page is paused, see gb-page.js evalPaused
          return pageSupport.evalPaused(target, src, args || []);
        }
        return pageSupport.frameOf(target).evaluate(
          (s, a) => {
            const f = eval('(' + s + ')');
            const fnArg = (x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 1 && typeof x.__gbFnSrc__ === 'string';
            return f(...a.map((x) => (fnArg(x) ? eval('(' + x.__gbFnSrc__ + ')') : x)));
          },
          src, args || []
        );
      })) || { value: null };
      if (r.retry) return reply({ ok: false, retry: true, events: r.retry });
      // The call asked the page to navigate: its onLoadStarted/onNavigationRequested ride on this
      // reply, as in PhantomJS (gb-page.js whenNavAnnounced; bounded).
      if (target.whenNavAnnounced) await target.whenNavAnnounced(navSince, 1000);
      return reply({ ok: true, value: r.value });
    } catch (e) {
      return reply({ ok: false, error: e && e.message ? e.message : String(e) });
    }
  }

  if (op === 'open') {
    // open() is callback-shaped in PhantomJS: return immediately, deliver
    // status later. So we ack now and drive the navigation asynchronously.
    const { pageId, config } = payload || {};
    let { http } = payload || {};
    // page.customHeaders as they were at open(): PhantomJS builds the request then, so a script
    // that restores them right after (CasperJS open() with headers) still sends them on this one.
    const ch = config && config.customHeaders;
    if (http && ch && Object.keys(ch).length) http = Object.assign({}, http, { headers: Object.assign({}, ch, http.headers || {}) });
    const url = payload && typeof payload.url === 'string' ? pageSupport.openableUrl(payload.url) : (payload || {}).url;
    pageSupport.mergeCfg(ctx, pageId, config);
    sendJson(res, { ok: true });
    ctx.state.inFlightOpens++;
    (async () => {
      try {
        ctx.state.lastActivity = Date.now();
        const entry = await pageSupport.ensureTarget(ctx, pageId);
        entry.frame = null;
        // A rewritten file URL (%2F form) is reported to onResourceRequested as the script gave it,
        // as PhantomJS does (QUrl keeps the encoded form); scripts compare against their own URL.
        if (url !== (payload || {}).url) {
          try { entry.urlAliases = { [new URL(url).href]: payload.url }; } catch { entry.urlAliases = null; }
        } else entry.urlAliases = null;
        await pageSupport.applyConfig(ctx, pageId);
        await pageSupport.installFileCookies(ctx, entry, url);
        if (http && (http.method !== 'GET' || http.headers)) {
          await pageSupport.ensureIntercept(ctx, pageId, entry);
          let href = url;
          try { href = new URL(url).href; } catch { /* leave as given */ }
          entry.nextHttp = Object.assign({ url: href }, http);
        }
        let status = 'success';
        // about: URLs make no network request, so the 'request' hook (gb-page.js) never
        // raises loadStarted for them. PhantomJS 2.1.1 does raise it for about:blank
        // (checked against the real binary); CasperJS clears page.browserInitializing in
        // onLoadStarted and waits forever without it.
        if (/^about:/i.test(String(url)) && (ctx.pageConfigs && ctx.pageConfigs[pageId] || { handlers: {} }).handlers.onLoadStarted) {
          await dispatch(ctx, pageId, 'loadStarted', []);
        }
        entry.hostNav = true; entry.pageNav = false; // this load's loadFinished comes from here
        try {
          await entry.page.goto(url, { waitUntil: 'load', timeout: 30000 });
        } catch { status = 'fail'; } finally { entry.hostNav = false; }
        entry.nextHttp = null;
        if (entry.whenMainEnded) await entry.whenMainEnded(); // onResourceReceived(end) precedes onLoadFinished
        await dispatch(ctx, pageId, 'loadFinished', status);
        await dispatch(ctx, pageId, 'openCallback', { status, seq: (payload || {}).seq });
      } catch { /* page creation failed */ } finally {
        ctx.state.inFlightOpens = Math.max(0, ctx.state.inFlightOpens - 1);
      }
    })();
    return;
  }

  if (op === 'exitRequested') {
    // phantom.exit() was called; the exit itself follows from a later task.
    ctx.state.pendingExit = payload && payload.code != null ? payload.code : 0;
    ctx.state.pendingExitAt = Date.now();
    return sendJson(res, { ok: true });
  }

  if (op === 'closePage') {
    await pageSupport.closeTarget(ctx, (payload || {}).pageId);
    return sendJson(res, { ok: true });
  }

  if (op === 'cookies') {
    try { return sendJson(res, { ok: true, value: await pageSupport.cookieOp(ctx, payload || {}) }); }
    catch (e) { return sendJson(res, { ok: false, error: 'cookies: ' + (e && e.message ? e.message : String(e)) }); }
  }

  if (op === 'stdin') return handleStdin(res, ctx, (payload || {}).fn);

  if (op === 'exit') {
    // Do NOT respond: the browser close aborts the pending sync XHR and the
    // runtime stops with it. phantom.exit(code) is synchronous in effect.
    const code = payload && payload.code != null ? payload.code : 0;
    terminate(ctx, code, { expectedConsole: payload && payload.consoleCount });
    return;
  }

  if (op === 'stream') {
    const { stream, data } = payload || {};
    const out = stream === 'stderr' ? process.stderr : process.stdout;
    out.write(typeof data === 'string' ? data : String(data));
    return sendJson(res, { ok: true });
  }

  if (op === 'pageConfig') {
    // viewportSize / settings changes from the script; applied live if the page exists.
    const { pageId, config } = payload || {};
    // A setting changed while the page runs a navigation it started itself (CasperJS: the
    // next test's casper.start() reuses the page while the previous test's
    // document.location = ... is still loading from the selftest webserver, wait.js) cannot
    // be applied before that navigation commits, and the navigation may wait on the
    // runtime. It takes the same guarded path as page calls: hand the pending events over,
    // answer `retry`, apply on the repeat (Session 14 R3).
    try {
      pageSupport.mergeCfg(ctx, pageId, config);
      const target = ctx.targetPages[pageId];
      if (target) {
        const r = await navigationGuard(ctx, target, pageId, payload, (msg || {}).evs, () => pageSupport.applyConfig(ctx, pageId));
        if (r.retry) return reply({ ok: false, retry: true, events: r.retry });
      } else {
        await pageSupport.applyConfig(ctx, pageId);
      }
      return reply({ ok: true });
    } catch (e) {
      return reply({ ok: false, error: 'pageConfig: ' + (e && e.message ? e.message : String(e)) });
    }
  }

  if (op === 'page') {
    try {
      const target = ctx.targetPages[(payload || {}).pageId];
      if (target && NAV_RETRY_PAGE_OPS[(payload || {}).fn]) {
        const r = await navigationGuard(ctx, target, payload.pageId, payload, (msg || {}).evs, () => pageSupport.handlePageOp(ctx, payload));
        if (r.retry) return reply({ ok: false, retry: true, events: r.retry });
        return reply({ ok: true, value: r.value });
      }
      return reply({ ok: true, value: await pageSupport.handlePageOp(ctx, payload) });
    } catch (e) {
      return reply({ ok: false, error: 'page.' + ((payload || {}).fn) + ': ' + (e && e.message ? e.message : String(e)) });
    }
  }

  if (op === 'includeJs') {
    const started = pageSupport.startIncludeJs(ctx, payload, dispatch);
    return sendJson(res, started ? { ok: true } : { ok: false, error: 'includeJs: no such page (call page.open first)' });
  }

  if (op === 'fs') {
    // All fs operations are served here; the runtime page has no fs of its own.
    const { fn, args } = payload || {};
    try {
      return sendJson(res, { ok: true, value: ctx.fsHost.call(fn, args) });
    } catch (e) {
      return sendJson(res, { ok: false, error: 'fs.' + fn + ': ' + (e && e.message ? e.message : String(e)) });
    }
  }

  if (op === 'server') {
    // webserver module (gb-server.js)
    try { return sendJson(res, { ok: true, value: await ctx.serverHost.call(payload) }); }
    catch (e) { return sendJson(res, { ok: false, error: 'webserver: ' + (e && e.message ? e.message : String(e)) }); }
  }

  if (op === 'proc') {
    // child_process module (gb-child.js)
    try { return sendJson(res, { ok: true, value: await ctx.childHost.call(payload) }); }
    catch (e) { return sendJson(res, { ok: false, error: 'child_process: ' + (e && e.message ? e.message : String(e)) }); }
  }

  if (op === 'injectJs') {
    const found = ctx.fsHost.findInjectable((payload || {}).path, ctx.init.libraryPath);
    return sendJson(res, { ok: true, value: found });
  }

  if (op === 'resolveModule') {
    const { name, from } = payload || {};
    const result = resolveModule(name, from, ctx.init);
    return sendJson(res, result);
  }

  return sendJson(res, { ok: false, error: 'unknown op ' + op });
}

// system.stdin: line-buffered reads of the host's stdin. readLine blocks (the
// response is held) until a full line or EOF; the PhantomJS script that called
// it is blocked in its sync XHR meanwhile, exactly like a blocking read.
function stdinPump(ctx) {
  const st = ctx.stdin;
  const w = st.waiter;
  if (!w) return;
  const nl = st.buf.indexOf('\n');
  let value;
  if (w.fn === 'readLine') {
    if (nl >= 0) { value = st.buf.slice(0, nl).replace(/\r$/, ''); st.buf = st.buf.slice(nl + 1); }
    else if (st.eof) { value = st.buf; st.buf = ''; }
    else return;
  } else { // read: everything until EOF
    if (!st.eof) return;
    value = st.buf; st.buf = '';
  }
  st.waiter = null;
  sendJson(w.res, { ok: true, value });
}

function handleStdin(res, ctx, fn) {
  const st = ctx.stdin;
  if (!st.started) {
    st.started = true;
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { st.buf += c; ctx.state.lastActivity = Date.now(); stdinPump(ctx); });
    process.stdin.on('end', () => { st.eof = true; stdinPump(ctx); });
    process.stdin.on('error', () => { st.eof = true; stdinPump(ctx); });
  }
  if (fn === 'atEnd') return sendJson(res, { ok: true, value: st.eof && st.buf.length === 0 });
  if (fn !== 'readLine' && fn !== 'read') return sendJson(res, { ok: false, error: 'stdin.' + fn + ' is not supported' });
  if (st.waiter) return sendJson(res, { ok: false, error: 'stdin: concurrent read' });
  st.waiter = { res, fn };
  stdinPump(ctx);
}

// ---- a page-initiated navigation that meets a blocking call (Session 14) ----
// PhantomJS is single-threaded: a page's navigation (document.location = ..., a link or form)
// raises onLoadStarted / onNavigationRequested, and the new document's onInitialized, before
// the script's next synchronous call can run. Here the script's call can reach the page while
// that navigation is under way. The call then fails ("Execution context was destroyed"), or
// lands in the new document while it is paused for onInitialized, whose handler cannot run
// because the runtime is blocked on this very call (CasperJS: casper/click, open, wait, ...).
// navigationGuard waits for the navigation to settle and answers `retry`, handing over the
// navigation events not yet delivered (onInitialized included); the runtime runs them, then
// repeats the call, which releases the pause and runs in the new document. A call made by
// non-navigating code is never paused or destroyed, so it takes the plain path unchanged.
// Known limit: a call that the old document had already run before it went away runs again.
const NAV_RETRY_PAGE_OPS = {
  content: 1, plainText: 1, evaluateJavaScript: 1, evaluateAsync: 1, injectJs: 1,
  childFramesCount: 1, childFramesName: 1, frameName: 1, scrollPosition: 1, setScrollPosition: 1,
  // CasperJS reads page.windowName in every onLoadFinished; read during the next navigation it
  // met 'Execution context was destroyed' or waited on the selftest webserver (Session 14 R3,
  // http_status.js, wait.js).
  windowName: 1, title: 1,
};
const NAV_GONE = /Execution context was destroyed|Cannot find context with specified id|detached Frame|frame got detached/i;
const NAV_MAX_RETRIES = 3;

async function navigationGuard(ctx, target, pageId, payload, evs, run) {
  const retries = (payload && payload.__gbRetry) | 0;
  // The repeat of a call whose retry reply carried onInitialized: that handler has run.
  if (retries && target.initHandedOver && target.initRelease) {
    target.initRelease();
    await target.initLifted;
  }
  if (target.initPaused) {
    // Calls made from inside an event handler (onInitialized itself, or a navigation handler
    // delivered during the pause) take the paused path. Any other call would, in PhantomJS,
    // run only after onInitialized: hand the handler over first.
    if ((evs && evs.length) || retries >= NAV_MAX_RETRIES) return { value: await run() };
    return { retry: takeNavigationEvents(ctx, target, pageId) };
  }
  // The navigation is waiting on the script's own webserver (see serverKick): hand its
  // request over first; the call could not run before the navigation commits anyway.
  if (target.navCommitPending && hasPendingServerRequest(ctx)) return { retry: takeNavigationEvents(ctx, target, pageId) };
  const paused = pageSupport.pauseSignal(target);
  const kicked = serverKick(ctx, target);
  try {
    const r = await Promise.race([
      run().then((v) => ({ value: v })),
      paused.then(() => ({ paused: true })),
      kicked.then(() => ({ kicked: true })),
    ]);
    if (r.kicked) return { retry: takeNavigationEvents(ctx, target, pageId) };
    if (!r.paused) return r;
    if (retries >= NAV_MAX_RETRIES) throw new Error('the page navigated during the call (paused for onInitialized)');
  } catch (e) {
    if (!NAV_GONE.test(e && e.message ? e.message : String(e)) || retries >= NAV_MAX_RETRIES) throw e;
    await settleNavigation(target);
  } finally {
    paused.cancel();
    kicked.cancel();
  }
  return { retry: takeNavigationEvents(ctx, target, pageId) };
}

// A page-initiated navigation to the script's own webserver (CasperJS selftest serves its
// test site from require('webserver')). Chromium holds DevTools commands for a page while
// its main-frame navigation is under way (it runs them once the new document commits), so a
// call made meanwhile cannot finish until the server answers, and the server's handler runs
// in the runtime, which is blocked on that call. When a server request arrives while the
// page has such a navigation pending, the call answers `retry` with the request: the
// runtime serves it, then repeats the call. The held CDP command was never run in the old
// document; it fails against the destroyed context once the new one commits.
function serverKick(ctx, target) {
  let fire;
  const p = new Promise((r) => { fire = r; });
  const check = () => { if (target.navCommitPending && hasPendingServerRequest(ctx)) fire(); };
  const list = ctx.serverWaiters = ctx.serverWaiters || [];
  list.push(check);
  p.cancel = () => { const i = list.indexOf(check); if (i >= 0) list.splice(i, 1); };
  return p;
}
function hasPendingServerRequest(ctx) {
  for (const ev of (ctx.pendingEvents || new Map()).values()) if (ev.pageId === 'server') return true;
  return false;
}

// After a call's document went away: wait until the new document is paused for
// onInitialized or answers an evaluate (bounded; the repeat then fails or succeeds on its own).
async function settleNavigation(target) {
  const until = Date.now() + 10000;
  while (Date.now() < until && !target.initPaused) {
    const paused = pageSupport.pauseSignal(target);
    let timer;
    const r = await Promise.race([
      pageSupport.frameOf(target).evaluate(() => 1).then(() => 'ready', () => 'gone'),
      paused.then(() => 'paused'),
      new Promise((ok) => { timer = setTimeout(() => ok('slow'), 2000); }),
    ]);
    clearTimeout(timer);
    paused.cancel();
    if (r === 'ready' || r === 'paused') return;
    await new Promise((ok) => setTimeout(ok, 50));
  }
}

function takeNavigationEvents(ctx, target, pageId) {
  const out = [];
  for (const ev of (ctx.pendingEvents || new Map()).values()) if (ev.pageId === pageId || ev.pageId === 'server') out.push(ev);
  out.sort((a, b) => a.seq - b.seq);
  out.forEach((ev) => ctx.pendingEvents.delete(ev.seq));
  if (out.some((ev) => ev.type === 'initialized')) target.initHandedOver = true;
  return out;
}

// Host -> runtime event delivery. Runs in the runtime page's main world.
// The runtime must be idle (not blocked on a sync XHR) for this to run;
// between top-level and handlers it is, which is when events arrive.
async function dispatch(ctx, pageId, type, arg) {
  if (!ctx.runtimePage || ctx.state.terminating) return;
  ctx.state.lastActivity = Date.now(); // event delivery is activity
  const seq = trackEvent(ctx, pageId, type, arg);
  if (pageId === 'server') (ctx.serverWaiters || []).slice().forEach((f) => f());
  try {
    await ctx.runtimePage.evaluate(
      (pid, t, a, q) => window.__gbDispatch && window.__gbDispatch(pid, t, a, q),
      pageId, type, arg, seq
    );
  } catch { /* runtime page gone */ } finally { if (seq != null) ctx.pendingEvents.delete(seq); }
}

// Navigation events not yet delivered (Session 14). A queued dispatch only runs once the
// runtime is free. If the runtime is meanwhile blocked on a call that met the navigation
// (see navigationRetry), these are handed to it on that call's `retry` reply, in order, so
// its handlers run before the call is repeated, as they would in PhantomJS. The seq lets
// the runtime drop the queued copy when it arrives later.
const RETRY_DELIVERABLE = { loadStarted: 1, navigationRequested: 1, urlChanged: 1, initialized: 1 };
function trackEvent(ctx, pageId, type, arg) {
  if (!RETRY_DELIVERABLE[type] && !(pageId === 'server' && type === 'request')) return null;
  if (!ctx.pendingEvents) ctx.pendingEvents = new Map();
  const seq = ctx.eventSeq = (ctx.eventSeq || 0) + 1;
  ctx.pendingEvents.set(seq, { pageId, type, arg, seq, order: ctx.eventOrder = (ctx.eventOrder || 0) + 1 });
  return seq;
}

// Like dispatch, but returns the handler's result and gives up after `ms`
// (undefined then): used where the host holds something until the script's handler
// has run (onInitialized, onResourceRequested).
async function dispatchWait(ctx, pageId, type, arg, ms) {
  if (!ctx.runtimePage || ctx.state.terminating) return undefined;
  ctx.state.lastActivity = Date.now();
  let timer;
  const seq = trackEvent(ctx, pageId, type, arg);
  try {
    return await Promise.race([
      ctx.runtimePage.evaluate((pid, t, a, q) => window.__gbDispatch && window.__gbDispatch(pid, t, a, q), pageId, type, arg, seq),
      new Promise((r) => { timer = setTimeout(() => r(undefined), ms || 10000); }),
    ]);
  } catch { return undefined; } finally {
    clearTimeout(timer); ctx.state.lastActivity = Date.now();
    if (seq != null) ctx.pendingEvents.delete(seq);
  }
}

async function drain(ctx) {
  while (!ctx.state.terminating) {
    // A listening webserver keeps the script alive indefinitely, as in PhantomJS.
    if (!ctx.serverHost.listening() && Date.now() - ctx.state.lastActivity > WATCHDOG_MS) {
      console.error('ghostbridge: watchdog timeout (' + WATCHDOG_MS + ' ms) - forcing exit');
      terminate(ctx, 124);
      return;
    }
    // Idle: top-level finished and nothing open or in flight -> exit
    // (matches PhantomJS: a script that ends with no pending work exits 0, or
    // with the code of a phantom.exit() already requested). A pending timer
    // keeps the script alive, as it does in PhantomJS.
    if (ctx.state.topDone && ctx.state.openPages === 0 && ctx.state.inFlightOpens === 0 && (!ctx.serverHost.listening() || ctx.state.pendingExit != null)) {
      // phantom.exit() already requested: its 'exit' op follows within a task and carries the
      // console count. Probing now would race it (the runtime is blocked in that op, so the probe
      // waits out CONSOLE_DRAIN_MS); only fall back to the idle exit if 'exit' never arrives.
      if (ctx.state.pendingExit != null && Date.now() - ctx.state.pendingExitAt < 1000) {
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      let timers = 1;
      try {
        timers = await Promise.race([
          ctx.runtimePage.evaluate(() => window.__gbPendingTimers()),
          new Promise((r) => setTimeout(() => r(1), 1000)), // runtime blocked (e.g. in a stdin read): not idle
        ]);
      } catch { timers = 1; }
      // The probe above can be answered after phantom.exit() ran but before its deferred 'exit'
      // op was sent (the pending-timer count is 0 once the calling timer started). Terminating
      // now would probe a runtime that is about to block in that op, and wait out the whole
      // console drain bound; let the 'exit' op arrive and carry the console count instead.
      if (ctx.state.pendingExit != null && Date.now() - ctx.state.pendingExitAt < 1000) {
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      if (!timers || ctx.state.pendingExit != null) {
        terminate(ctx, ctx.state.pendingExit != null ? ctx.state.pendingExit : 0, { probeConsole: true });
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

// Wait (bounded) until the host has written every console line the runtime
// produced. The runtime counts its console calls (gb-runtime.js); on
// phantom.exit the count rides on the exit message (the runtime is blocked
// then), on idle exit it is read with an evaluate.
async function drainConsole(ctx, expected, probe) {
  const deadline = Date.now() + CONSOLE_DRAIN_MS;
  if (expected == null && probe && ctx.runtimePage) {
    try {
      expected = await Promise.race([
        ctx.runtimePage.evaluate(() => window.__gbConsoleCount || 0),
        new Promise((r) => setTimeout(() => r(null), CONSOLE_DRAIN_MS)),
      ]);
    } catch { expected = null; }
  }
  if (expected == null) return;
  while (ctx.consoleSeen < expected && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

// A warm run closes only what it created (its contexts) and detaches; a cold run
// owns its Chromium and closes it.
async function releaseContexts(ctx) {
  if (!ctx.browser || !ctx.context) return;
  const ids = new Set([ctx.context.id]);
  for (const e of Object.values(ctx.targetPages || {})) if (e.context) ids.add(e.context.id);
  const all = ctx.browser.browserContexts().filter((c) => ids.has(c.id));
  await Promise.race([
    Promise.all(all.map((c) => c.close().catch(() => {}))),
    new Promise((r) => setTimeout(r, 2000)),
  ]);
  try { ctx.lease && ctx.lease.close(); } catch {}
}

async function closeBrowser(ctx) {
  if (!ctx.browser) return;
  if (ctx.context) {
    await releaseContexts(ctx);
    await ctx.browser.disconnect();
  } else {
    await ctx.browser.close();
  }
  pageSupport.removeContentFiles(ctx); // setContent temp files go with the run's pages
}

function terminate(ctx, code, opts) {
  if (ctx.state.terminating) return;
  ctx.state.terminating = true;
  __terminating = true;
  ctx.state.exitCode = code;
  (async () => {
    if (opts && (opts.expectedConsole != null || opts.probeConsole)) {
      try { await drainConsole(ctx, opts.expectedConsole, opts.probeConsole); } catch {}
    }
    try { await closeBrowser(ctx); } catch {}
    try { ctx.serverHost.closeAll(); } catch {}
    try { ctx.childHost.closeAll(); } catch {}
    try { if (ctx.server) ctx.server.close(); } catch {}
    process.exit(code);
  })();
}

// Resolves with `p`; rejects once `idleMs` pass with no channel activity (ctx.state.lastActivity).
function untilIdleFails(ctx, p, idleMs, label) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setInterval(() => {
      if (!done && Date.now() - ctx.state.lastActivity > idleMs) {
        done = true; clearInterval(timer);
        reject(new Error(label + ': no activity for ' + idleMs + ' ms'));
      }
    }, 250);
    p.then((v) => { if (!done) { done = true; clearInterval(timer); resolve(v); } },
      (e) => { if (!done) { done = true; clearInterval(timer); reject(e); } });
  });
}

function waitUntil(fn, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = async () => {
      try {
        const v = await fn();
        if (v) return resolve(v);
      } catch { /* not ready yet */ }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('timed out waiting for ' + (label || 'condition')));
      }
      setTimeout(tick, 25);
    };
    tick();
  });
}

function runtimeHtml(ctx) {
  // __GB_INIT is baked in so gb-runtime knows the token, channel URL, args,
  // env, script name, libraryPath, and version without a channel round trip.
  return '<!doctype html>\n' +
    '<html><head><meta charset="utf-8"><title>ghostbridge-runtime</title></head><body>\n' +
    '<script>window.__GB_INIT = ' + JSON.stringify(ctx.init) + ';</script>\n' +
    '<script src="gb-runtime.js"></script>\n' +
    '<script src="user-script.js" ' +
    'onerror="window.__gbUserError=(event&&event.message)||\'load error\'" ' +
    'onload="window.__gbTopDone=true"></script>\n' +
    '</body></html>\n';
}

function gbRuntimeSource() {
  return fs.readFileSync(path.join(__dirname, 'gb-runtime.js'), 'utf8');
}

main().catch((e) => {
  if (__terminating) return; // teardown race during exit; the chosen code wins
  console.error('ghostbridge: fatal: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
