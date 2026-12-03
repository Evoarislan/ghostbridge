// gb-page.js
//
// Host-side support for the PhantomJS `webpage` surface beyond open/evaluate:
// per-page configuration (viewportSize, settings), render (PNG/JPEG/WebP via
// Chromium capture, PDF via print-to-PDF), content/plainText, evaluateAsync,
// includeJs/injectJs on the target page, and pageerror -> onError traces.
//
// Everything here runs in gb-host (Node) against the target page over CDP.
// The runtime page only sends sync-channel ops that land here.

const DEFAULT_VIEWPORT = { width: 400, height: 300 }; // PhantomJS default

// ---- configuration (viewportSize, settings) ----

function getCfg(ctx, pageId) {
  if (!ctx.pageConfigs) ctx.pageConfigs = {};
  if (!ctx.pageConfigs[pageId]) ctx.pageConfigs[pageId] = { settings: {}, viewportSize: null, handlers: {} };
  return ctx.pageConfigs[pageId];
}

function mergeCfg(ctx, pageId, config) {
  const cfg = getCfg(ctx, pageId);
  if (config && config.viewportSize) cfg.viewportSize = config.viewportSize;
  if (config && config.settings) cfg.settings = Object.assign({}, config.settings);
  if (config && config.handlers) cfg.handlers = Object.assign({}, config.handlers);
  if (config && config.customHeaders) cfg.customHeaders = config.customHeaders;
  return cfg;
}

// Apply stored config to a live target page. Safe to call repeatedly.
async function applyConfig(ctx, pageId) {
  const entry = ctx.targetPages[pageId];
  if (!entry) return; // applied when the page is created
  const page = entry.page;
  const cfg = getCfg(ctx, pageId);
  const vp = cfg.viewportSize || DEFAULT_VIEWPORT;
  await page.setViewport({
    width: Math.max(1, vp.width | 0),
    height: Math.max(1, vp.height | 0),
    deviceScaleFactor: 1,
  });
  const s = cfg.settings || {};
  // userAgent: only override when the script changed it from the browser default.
  if (typeof s.userAgent === 'string' && s.userAgent && s.userAgent !== entry.defaultUA) {
    await page.setUserAgent(s.userAgent);
  }
  if (typeof s.javascriptEnabled === 'boolean') {
    await page.setJavaScriptEnabled(s.javascriptEnabled);
  }
  // page.customHeaders: sent with every request the page makes, as in PhantomJS.
  const chKey = JSON.stringify(cfg.customHeaders || {});
  if (chKey !== (entry.customHeadersKey || '{}')) {
    const ch = {};
    for (const k of Object.keys(cfg.customHeaders || {})) ch[k] = String(cfg.customHeaders[k]);
    await page.setExtraHTTPHeaders(ch);
    entry.customHeadersKey = chKey;
  }
  // loadImages / local-url-access / setContent and POST overrides all need request
  // interception; one handler (below) serves them, installed on first need.
  if (s.loadImages === false) await ensureIntercept(ctx, pageId, entry);
  const hd = cfg.handlers || {};
  // onResourceRequested is blocking: the request is held until the script's handler ran.
  if (hd.onResourceRequested) await ensureIntercept(ctx, pageId, entry);
  if (hd.onInitialized) await ensureInitHook(ctx, pageId, entry);
}

// page.onInitialized (Session 8): PhantomJS fires it when a new document's window exists
// and before any of the page's own scripts run, with the page still usable
// (page.injectJs / page.evaluate from the handler land in that window). Chromium:
// a script registered with evaluateOnNewDocument runs first in every new document;
// it executes `debugger`, the host (Debugger domain) catches the pause, runs the
// script's handler (its evaluate/injectJs calls work while paused), then resumes.
// Main frame only. A `debugger` statement of the page's own is resumed untouched.
const INIT_SOURCE_URL = 'gb-initialized.js';

// While the page is paused for onInitialized, puppeteer's frame.evaluate cannot be used: it
// asks for awaitPromise, and a paused page never settles promises. Runtime.evaluate on the
// debugger's own session does run while paused, so the handler's page.evaluate / injectJs /
// evaluateJavaScript go through it (same semantics: the function runs in the new window,
// the result comes back by value). Other page operations fail loudly instead of hanging.
const PAUSED_OPS = ['evaluateJavaScript', 'injectJs', 'evaluateAsync'];
async function evalPaused(entry, fnSource, args) {
  const expr = '(function (s, a) { var f = (0, eval)("(" + s + ")"); a = a.map(function (x) {' +
    ' return x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length === 1 && typeof x.__gbFnSrc__ === "string" ? (0, eval)("(" + x.__gbFnSrc__ + ")") : x; });' +
    ' return f.apply(null, a); })(' +
    JSON.stringify(String(fnSource)) + ', ' + JSON.stringify(args || []) + ')';
  const r = await entry.initPaused.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: false });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error((d.exception && d.exception.description) || d.text || 'evaluate failed');
  }
  return r.result ? r.result.value : undefined;
}
// Frame switches are allowed during the pause (Session 14): PhantomJS runs navigation handlers
// (CasperJS calls page.switchToMainFrame() from onNavigationRequested) with the whole page API
// available, and the bridge raises that event while the page is paused. The paused window is a
// brand-new main document whose scripts have not run and whose HTML has not been parsed, so it
// has no child frames: the main frame is the only frame there is, and evalPaused always runs in
// it. Switching to the main frame or "up" from it therefore lands on the main frame (and the
// current frame stays the main frame once the pause lifts, before any script or queued evaluate
// runs); switching to a child finds none and reports false, as PhantomJS does for a missing frame.
const FRAME_SWITCH_OPS = ['switchToMainFrame', 'switchToFrame', 'switchToParentFrame'];
function pausedFrameSwitch(entry, fn) {
  entry.frame = null;
  return fn === 'switchToMainFrame' ? null : false;
}
async function ensureInitHook(ctx, pageId, entry) {
  if (entry.initHook) return;
  entry.initHook = true;
  const page = entry.page;
  // The page's own session: a paused page only serves the session that holds the debugger.
  const cdp = page._client();
  const scripts = {};
  const onParsed = (e) => { if (e.url === INIT_SOURCE_URL) scripts[e.scriptId] = true; };
  cdp.on('Debugger.scriptParsed', onParsed);
  try {
    await cdp.send('Debugger.enable');
  } catch (e) {
    // settings.javascriptEnabled = false: Chromium refuses the Debugger domain ("Script
    // execution is prohibited"), and a page that runs no script has no onInitialized pause.
    // Not failing here keeps page creation and open() alive (Session 14: casper/open.js and
    // urls.js hung on it); applyConfig installs the hook once JavaScript is enabled again.
    cdp.off('Debugger.scriptParsed', onParsed);
    entry.initHook = false;
    return;
  }
  cdp.on('Debugger.paused', async (ev) => {
    const top = ev.callFrames && ev.callFrames[0];
    const ours = top && scripts[top.location.scriptId];
    let lifted = null;
    try {
      if (ours && (getCfg(ctx, pageId).handlers || {}).onInitialized) {
        entry.initPaused = cdp;
        entry.frame = null;
        // The handler normally runs as a queued dispatch. If the runtime is blocked on a call
        // that met this navigation, that call hands the event over on its `retry` reply
        // instead (gb-host.js navigationRetry) and its repeat releases the pause (initRelease).
        const reposted = new Promise((r) => { entry.initRelease = r; });
        entry.initLifted = new Promise((r) => { lifted = r; });
        const handled = ctx.dispatchWait(ctx, pageId, 'initialized', [], 30000);
        (entry.pauseWaiters || []).splice(0).forEach((f) => f());
        await Promise.race([handled, reposted]);
      }
    } finally {
      entry.initPaused = null;
      entry.initRelease = null;
      entry.initHandedOver = false;
      try { await cdp.send('Debugger.resume'); } catch { /* page already navigated away */ }
      if (lifted) lifted();
    }
  });
  await page.evaluateOnNewDocument('if (window === window.top) { debugger; }\n//# sourceURL=' + INIT_SOURCE_URL);
}

// Resolves when the page next pauses for onInitialized (Session 14). A call that is in
// flight at that moment cannot finish (the new document is paused, the old one is gone),
// so gb-host.js races its calls against this and retries them (navigationRetry).
// `cancel()` drops the waiter once the call has finished.
function pauseSignal(entry) {
  let fire;
  const p = new Promise((r) => { fire = r; });
  const list = entry.pauseWaiters = entry.pauseWaiters || [];
  list.push(fire);
  p.cancel = () => { const i = list.indexOf(fire); if (i >= 0) list.splice(i, 1); };
  return p;
}

// Resolves once a blocking sync call is in flight, or when `until` settles.
function syncStarted(ctx, until) {
  return new Promise((r) => {
    let over = false;
    until.then(() => { over = true; }, () => { over = true; });
    (function poll() {
      if (over) return;
      if (ctx.syncInFlight > 0) return r();
      setTimeout(poll, 10);
    })();
  });
}

// One 'request' handler per target page. It re-reads live state on every request,
// so toggling a setting back works and handlers never fight over a request.
async function ensureIntercept(ctx, pageId, entry) {
  if (entry.intercepting) return;
  entry.intercepting = true;
  const page = entry.page;
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const live = getCfg(ctx, pageId).settings || {};
    const url = req.url();
    // Blocking onResourceRequested (Session 8): hold the request, run the script's handler in
    // the runtime, then apply abort() / changeUrl() / setHeader() before anything is sent.
    // The handler can only run while the runtime is free. If a sync call is in flight (the
    // runtime is blocked on it, possibly waiting on this very request) the request is not
    // held: it is reported as before and the networkRequest calls are flagged as too late.
    const rh = (getCfg(ctx, pageId).handlers || {}).onResourceRequested;
    let held = null;
    if (entry.announceNav && !isBrowserIconFetch(req)) entry.announceNav(req); // nav events precede the request report
    if (rh && !isBrowserIconFetch(req)) {
      const shown = (req.isNavigationRequest() && entry.urlAliases && entry.urlAliases[url]) || url;
      // An open() with headers: the request as sent carries them (applied below).
      const nh = req.isNavigationRequest() && req.frame() === page.mainFrame() && entry.nextHttp && entry.nextHttp.url === url && entry.nextHttp.headers;
      const data = {
        id: ctx.nextResId = (ctx.nextResId || 0) + 1, method: req.method(), url: shown,
        headers: requestHeaderList(nh ? mergeHeaders(req.headers(), nh) : req.headers()), time: new Date().toISOString(),
      };
      if (req.postData()) data.postData = req.postData();
      if (ctx.syncInFlight > 0) {
        ctx.emit(pageId, 'resourceRequested', { request: data, late: true });
      } else if (req.isNavigationRequest() && ((!entry.navigating && !entry.hostNav) || entry.asyncNav)) {
        // reload/back/forward too (entry.asyncNav): those return at once, so the runtime is
        // free to make the same blocking call (Session 14 R3, casper wait.js reload().waitFor:
        // a 15 s stall per hit, the waitFor timing out).
        // A navigation the page started itself (Session 14). The runtime may block on a call
        // right after this request arrived (CasperJS's next step), and that call cannot finish
        // while the navigation is held (gb-host.js navigationGuard), nor the handler run before
        // it returns. So the hold ends when a sync call starts: the request proceeds unchanged,
        // and the handler, which still runs once the runtime is free, is too late to change it.
        const handled = ctx.dispatchWait(ctx, pageId, 'resourceRequested', { request: data }, 15000);
        held = await Promise.race([handled, syncStarted(ctx, handled).then(() => null)]);
        if (held === null) {
          handled.then((act) => {
            if (act && (act.abort || act.url || act.headers)) process.stderr.write('ghostbridge: onResourceRequested for ' + url + ': too late (a blocking call was in flight), request sent unchanged\n');
          });
        }
      } else {
        held = await ctx.dispatchWait(ctx, pageId, 'resourceRequested', { request: data }, 15000);
      }
    }
    const isMainNav = req.isNavigationRequest() && req.frame() === page.mainFrame();
    let action;
    if (held && held.abort) {
      action = () => req.abort('failed');
    } else if (ctx.options.localUrlAccess === false && /^file:/i.test(url)) {
      action = () => req.abort('accessdenied');
    } else if (live.loadImages === false && req.resourceType() === 'image') {
      action = () => req.abort();
    } else if (isMainNav && entry.override && entry.override.url === url) {
      const o = entry.override; entry.override = null;
      action = () => req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: o.html });
    } else if (isMainNav && entry.nextHttp && entry.nextHttp.url === url) {
      const h = entry.nextHttp; entry.nextHttp = null;
      const o = { method: h.method };
      if (h.data != null) o.postData = h.data;
      if (h.headers) o.headers = mergeHeaders(req.headers(), h.headers);
      action = () => req.continue(o);
    } else if (held && (held.url || held.headers)) {
      const o = {};
      if (held.url) o.url = held.url;
      if (held.headers) o.headers = mergeHeaders(req.headers(), held.headers);
      action = () => req.continue(o);
    } else {
      action = () => req.continue();
    }
    Promise.resolve().then(action).catch(() => {});
  });
}

// ---- onError trace parsing ----

function parseStack(stack) {
  const trace = [];
  String(stack || '').split('\n').forEach((line) => {
    const m = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (m) trace.push({ file: m[2], line: +m[3], function: m[1] || '' });
  });
  return trace;
}

function errorPayload(err) {
  const stack = err && err.stack ? String(err.stack) : '';
  // Message in PhantomJS form ("ReferenceError: x is not defined"): the stack's
  // text before the first "    at" frame, falling back to err.message.
  const head = stack.split(/\n\s*at /)[0].trim();
  // Puppeteer wraps the page's error as "Error: Uncaught <original>"; unwrap it.
  const message = (head || (err && err.message) || String(err)).replace(/^Error: Uncaught /, '');
  // Drop frames that belong to puppeteer's own evaluate wrapper, not the page.
  const trace = parseStack(stack).filter((f) => f.file.indexOf('pptr:') !== 0);
  return { message, trace };
}

// ---- render ----

const IMAGE_FORMATS = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' };

function formatFromPath(p) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(p || ''));
  return m ? m[1].toLowerCase() : 'png'; // PhantomJS defaults to PNG
}

// PhantomJS dimension -> inches: "46mm", "1cm", "0.5in", "20px" or a bare
// number / numeric string (pixels). Anything else is an error, not a guess.
function toInches(v) {
  if (typeof v === 'number' && isFinite(v)) return v / 96;
  const m = /^\s*(-?\d*\.?\d+)\s*(mm|cm|in|px)?\s*$/i.exec(String(v));
  if (!m) throw new Error("paperSize: unsupported dimension '" + v + "' (use mm, cm, in, px or a number of pixels)");
  const n = parseFloat(m[1]);
  switch ((m[2] || 'px').toLowerCase()) {
    case 'mm': return n / 25.4;
    case 'cm': return n / 2.54;
    case 'in': return n;
    default: return n / 96;
  }
}

// paperSize.margin / paperSize.border (PhantomJS accepts both): a single value
// or {top,right,bottom,left}. Returns the four sides, undefined where unset.
function paperMargins(paper) {
  const mg = paper && paper.margin != null ? paper.margin : (paper ? paper.border : null);
  if (mg == null) return null;
  if (typeof mg === 'object') return { top: mg.top, right: mg.right, bottom: mg.bottom, left: mg.left };
  return { top: mg, right: mg, bottom: mg, left: mg };
}

function hasSection(paper, name) {
  return !!(paper && paper[name] && typeof paper[name] === 'object');
}

// Template for a header/footer section. `pages` is the section's HTML for
// pages 1..N (what the PhantomJS callback returned for each page), `html` a
// static string. Chromium renders one template on every page and can only vary
// the page number and the page total (<span class="pageNumber|totalPages">),
// so the per-page output must be expressible that way. It is derived from page
// 1 (digit runs in TEXT equal to 1 become the page number, equal to N the
// total) and then checked against every page's real output; any mismatch is an
// error, never a silently wrong header.
function sectionTemplate(sec, n, name) {
  if (typeof sec.html === 'string') return sec.html;
  const pages = sec.pages;
  if (!Array.isArray(pages) || pages.length !== n) throw new Error('paperSize.' + name + ': internal error (expected ' + n + ' page entries)');
  if (pages.every((h) => h === pages[0])) return pages[0];
  const PN = '<span class="pageNumber"></span>';
  const TP = '<span class="totalPages"></span>';
  const parts = String(pages[0]).split(/(<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]*>)/i);
  const tpl = (pn, tp) => parts.map((seg, k) => {
    if (k % 2 === 1) return seg;
    return seg.replace(/\d+/g, (d) => (d === '1' ? pn : (d === String(n) ? tp : d)));
  }).join('');
  const t = tpl(PN, TP);
  const inst = (i) => t.split(PN).join(String(i)).split(TP).join(String(n));
  for (let i = 1; i <= n; i++) {
    if (inst(i) !== String(pages[i - 1])) {
      const err = new Error('paperSize.' + name + ': the callback output for page ' + i + ' differs from page 1 in more than the page number and page total; Chromium print-to-PDF can only vary those two values across pages');
      err.perPage = true; // renderPdf prints each page with its own template and merges (Session 8)
      throw err;
    }
  }
  return t;
}

// Chromium print parameters for a PhantomJS paperSize. With a header/footer
// the reserved heights are added to the top/bottom margins (PhantomJS puts the
// header and footer in that extra space) and `n` (the page count) is needed.
function pdfOptions(paper, n) {
  const o = { printBackground: true, preferCSSPageSize: false };
  if (!paper) return o;
  const hasSize = paper.width != null && paper.height != null;
  if (hasSize) {
    o.width = paper.width;   // "8.5in", "21cm", "800px" or a number (px)
    o.height = paper.height;
  } else if (paper.format) {
    o.format = String(paper.format);
    if (String(paper.orientation || '').toLowerCase() === 'landscape') o.landscape = true;
  }
  const mg = paperMargins(paper);
  const hdr = hasSection(paper, 'header'), ftr = hasSection(paper, 'footer');
  if (!hdr && !ftr) {
    if (mg) o.margin = mg;
    return o;
  }
  const side = (k) => (mg && mg[k] != null ? toInches(mg[k]) : 0);
  const hh = hdr ? toInches(paper.header.height != null ? paper.header.height : 0) : 0;
  const fh = ftr ? toInches(paper.footer.height != null ? paper.footer.height : 0) : 0;
  o.margin = {
    top: (side('top') + hh) + 'in', bottom: (side('bottom') + fh) + 'in',
    left: side('left') + 'in', right: side('right') + 'in',
  };
  if (n != null) {
    const wrap = (inner) => '<div style="width:100%;box-sizing:border-box;margin:0;padding:0 ' + side('right') + 'in 0 ' + side('left') + 'in;font-size:16px">' + inner + '</div>';
    o.displayHeaderFooter = true;
    // Both templates must be given: an unset one makes Chromium print its own default (date/title, url/page).
    o.headerTemplate = hdr ? wrap(sectionTemplate(paper.header, n, 'header')) : '<span></span>';
    o.footerTemplate = ftr ? wrap(sectionTemplate(paper.footer, n, 'footer')) : '<span></span>';
  }
  return o;
}

// Chromium renders header/footer templates without loading subresources: a
// <link rel=stylesheet>, an @import or an @font-face with a network src in a
// template makes Page.printToPDF fail ("Printing failed") or hang. PhantomJS
// styles its header/footer with such sheets (html-pdf appends the page's own
// <link>/<style> tags to every section). So each <link rel=stylesheet> becomes
// a <style> with the text of the sheet the page itself loaded from that URL
// (read over CDP, cross-origin included); a sheet the page did not load is
// dropped, as a failed stylesheet load is in a browser. Every <style> is then
// re-serialized by Chromium's CSS parser (CSSStyleSheet.replaceSync drops
// @import), skipping @font-face rules whose src loads a non-data: URL.
const LINK_RE = /<link\b[^>]*>/gi;
const STYLE_RE = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
function attr(tag, name) {
  const m = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return m ? (m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]).replace(/&amp;/g, '&') : null;
}

async function loadedSheetText(page, urls) {
  const out = {};
  if (!urls.length) return out;
  const cdp = await page.createCDPSession();
  try {
    const sheets = [];
    cdp.on('CSS.styleSheetAdded', (e) => sheets.push(e.header));
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable'); // reports every existing sheet before it returns
    for (const u of urls) {
      const h = sheets.find((s) => s.sourceURL === u && !s.isInline);
      if (h) {
        try { out[u] = (await cdp.send('CSS.getStyleSheetText', { styleSheetId: h.styleSheetId })).text; } catch { /* sheet gone */ }
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
  }
  return out;
}

async function printableTemplate(page, html) {
  if (!/<(link|style)\b/i.test(html)) return html;
  const base = page.url();
  const resolve = (href) => { try { return new URL(href, base).href; } catch { return null; } };
  const links = (html.match(LINK_RE) || []).filter((t) => /(^|\s)stylesheet(\s|$)/i.test(attr(t, 'rel') || ''));
  const texts = await loadedSheetText(page, links.map((t) => resolve(attr(t, 'href') || '')).filter(Boolean));
  let out = html.replace(LINK_RE, (t) => {
    if (links.indexOf(t) < 0) return t;
    const u = resolve(attr(t, 'href') || '');
    return u && texts[u] != null ? '<style>' + texts[u] + '</style>' : '';
  });
  const raw = [];
  out.replace(STYLE_RE, (m, a, css) => { raw.push(css); return m; });
  const clean = await page.evaluate((list) => list.map((css) => {
    const s = new CSSStyleSheet();
    try { s.replaceSync(css); } catch (e) { return ''; }
    return Array.prototype.filter.call(s.cssRules, (r) => !(r instanceof CSSFontFaceRule &&
      /url\(\s*(?!['"]?data:)/i.test(r.style.getPropertyValue('src')))).map((r) => r.cssText).join('\n');
  }), raw);
  let i = 0;
  out = out.replace(STYLE_RE, (m, a, css, z) => a + clean[i++] + z);
  return out;
}

// `paper` sections carry either static `html` or per-page `pages` (see sectionTemplate).
async function renderPdf(page, paper) {
  let n = 0;
  ['header', 'footer'].forEach((k) => { if (hasSection(paper, k) && Array.isArray(paper[k].pages)) n = Math.max(n, paper[k].pages.length); });
  let o;
  try {
    o = pdfOptions(paper, n);
  } catch (e) {
    if (!e.perPage) throw e;
    return renderPdfPerPage(page, paper, n);
  }
  if (o.displayHeaderFooter) {
    o.headerTemplate = await printableTemplate(page, o.headerTemplate);
    o.footerTemplate = await printableTemplate(page, o.footerTemplate);
  }
  return Buffer.from(await page.pdf(o));
}

// Per-page header/footer content (Session 8): when the callbacks differ in more
// than the page number and total, each page is printed alone (pageRanges) with its
// own static header/footer, then the single-page PDFs are merged with pdf-lib
// (a GhostBridge dependency). Each copied page keeps its own size and MediaBox.
async function renderPdfPerPage(page, paper, n) {
  const { PDFDocument } = require('pdf-lib');
  const merged = await PDFDocument.create();
  for (let i = 1; i <= n; i++) {
    const p = Object.assign({}, paper);
    ['header', 'footer'].forEach((k) => {
      if (!hasSection(paper, k)) return;
      const sec = paper[k];
      p[k] = { height: sec.height, html: Array.isArray(sec.pages) ? sec.pages[i - 1] : sec.html };
    });
    const o = pdfOptions(p, n);
    o.headerTemplate = await printableTemplate(page, o.headerTemplate);
    o.footerTemplate = await printableTemplate(page, o.footerTemplate);
    o.pageRanges = String(i);
    const buf = Buffer.from(await page.pdf(o));
    if (pdfPageCount(buf) !== 1) throw new Error('paperSize: per-page print of page ' + i + ' of ' + n + ' did not produce exactly one page');
    const src = await PDFDocument.load(buf);
    const [cp] = await merged.copyPages(src, [0]);
    merged.addPage(cp);
  }
  return Buffer.from(await merged.save({ useObjectStreams: false }));
}

function pdfPageCount(buf) {
  const m = buf.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g);
  return m ? m.length : 0;
}

// file:///%2Ftmp%2Fx.html: QtWebKit (QUrl::toLocalFile) decodes the path and
// opens /tmp/x.html; Chromium refuses an encoded slash in a file URL path
// (net::ERR_INVALID_URL). phantom-html-to-pdf builds exactly this URL
// ("file:///" + encodeURIComponent(path)). Only file: URLs whose path holds
// %2F are rewritten (decoded, normalized, re-encoded); anything else is as given.
function openableUrl(url) {
  if (!/^file:/i.test(url) || !/%2f/i.test(url)) return url;
  try {
    const u = new URL(url);
    const p = require('path').resolve(decodeURIComponent(u.pathname));
    return require('url').pathToFileURL(p).href + u.search + u.hash;
  } catch { return url; }
}

// Returns a Buffer.
async function renderBuffer(page, req) {
  const fmt = String(req.format || 'png').toLowerCase();
  if (fmt === 'pdf') return renderPdf(page, req.paperSize);
  if (fmt === 'gif') throw new Error('gif is not supported by Chromium capture (use png, jpg/jpeg, webp or pdf)');
  const type = IMAGE_FORMATS[fmt];
  if (!type) throw new Error("unsupported render format '" + fmt + "' (use png, jpg/jpeg, webp or pdf)");
  const opts = { type, encoding: 'binary' };
  const clip = req.clipRect;
  if (clip && clip.width > 0 && clip.height > 0) {
    opts.clip = { x: clip.left || 0, y: clip.top || 0, width: clip.width, height: clip.height };
  } else {
    opts.fullPage = true; // PhantomJS renders the whole document, not just the viewport
  }
  if (type !== 'png' && req.quality != null && req.quality >= 0) {
    opts.quality = Math.min(100, Math.max(0, req.quality | 0));
  }
  // Page.captureScreenshot waits for a compositor frame, and Chromium produces none for a tab
  // it holds hidden (document.visibilityState 'hidden'): the render never returned (casper
  // viewport.js, about 1 run in 3; probe: 'hidden', bringToFront, then the same capture
  // finished in ~30 ms). A PhantomJS page always paints, so a hidden tab comes to the front
  // first (Session 14 R3).
  const hidden = await page.evaluate(() => document.visibilityState === 'hidden').catch(() => false);
  if (hidden) await page.bringToFront().catch(() => {});
  return Buffer.from(await page.screenshot(opts));
}

// ---- target page lifecycle ----

// The target (Chromium) page behind a webpage object is created on first use:
// open, evaluate, setContent, render, ... (a PhantomJS page exists from
// webpage.create(), at about:blank). Concurrent first uses share one creation.
async function ensureTarget(ctx, pageId) {
  if (ctx.targetPages[pageId]) return ctx.targetPages[pageId];
  if (!ctx.targetCreating) ctx.targetCreating = {};
  if (!ctx.targetCreating[pageId]) {
    ctx.targetCreating[pageId] = createTarget(ctx, pageId).finally(() => { delete ctx.targetCreating[pageId]; });
  }
  return ctx.targetCreating[pageId];
}

// Chromium's proxyServer wants scheme://host:port with no path; PhantomJS
// (Qt) accepts a URL such as 'http://localhost:8080/', so drop the path.
function proxyServerArg(url) {
  try {
    const u = new URL(url);
    if (u.host) return u.protocol + '//' + u.host;
  } catch { /* not a URL: pass through (e.g. host:port) */ }
  return url;
}

// QNetworkReply::NetworkError for an HTTP error status (Qt 5.5 statusCodeFromHttp, PhantomJS 2.1.1).
function qtHttpErrorCode(st) {
  const m = { 400: 302, 401: 204, 403: 201, 404: 203, 405: 202, 407: 105, 409: 206, 410: 207, 418: 302, 500: 401, 501: 402, 503: 403 };
  if (m[st]) return m[st];
  return st >= 500 ? 499 : 299;
}
function httpReason(st) {
  try { return require('http').STATUS_CODES[st] || ''; } catch { return ''; }
}

function headerList(h) {
  return Object.keys(h || {}).map((k) => ({ name: k, value: h[k] }));
}

// Request header names. Puppeteer lowercases them; PhantomJS reports (and sends) them as
// "User-Agent", "Accept", ... (CasperJS agent.js and request.js look for those names).
// Chromium's client hints (sec-ch-*) go out lowercase and keep that form.
function canonHeaderName(n) {
  n = String(n);
  if (/^sec-ch-/i.test(n) || /[A-Z]/.test(n)) return n;
  return n.replace(/(^|-)([a-z])/g, (m, d, c) => d + c.toUpperCase());
}
function requestHeaderList(h) {
  return Object.keys(h || {}).map((k) => ({ name: canonHeaderName(k), value: h[k] }));
}
// base (puppeteer's lowercased request headers) with `extra` laid over it, names compared
// without case, as one header set for Fetch.continueRequest.
function mergeHeaders(base, extra) {
  const out = {};
  const drop = new Set(Object.keys(extra || {}).map((k) => k.toLowerCase()));
  for (const k of Object.keys(base || {})) if (!drop.has(k.toLowerCase())) out[canonHeaderName(k)] = base[k];
  for (const k of Object.keys(extra || {})) out[k] = String(extra[k]);
  return out;
}

async function createTarget(ctx, pageId, adopt) {
  const cfg = getCfg(ctx, pageId);
  let bctx = null;
  let tpage;
  if (adopt) {
    tpage = adopt; // a popup Chromium already created (adoptPopup)
  } else if (cfg.proxy) {
    // Chromium sets a proxy per browser context, not per page, so a page with
    // setProxy() lives in its own context (its cookie jar is separate).
    bctx = await ctx.browser.createBrowserContext({ proxyServer: proxyServerArg(cfg.proxy), proxyBypassList: ['<-loopback>'] });
    if (ctx.allowContext) ctx.allowContext(bctx); // warm run: attach to it, and have the daemon dispose it if this run dies
    tpage = await bctx.newPage();
  } else {
    tpage = (ctx.sparePages && ctx.sparePages.shift()) || await (ctx.context || ctx.browser).newPage();
  }
  const defaultUA = await tpage.evaluate(() => navigator.userAgent);
  const entry = { page: tpage, defaultUA, context: bctx, frame: null, navigating: false, nextNav: 'Other', popup: !!adopt };
  ctx.targetPages[pageId] = entry;
  ctx.state.openPages++;
  await applyConfig(ctx, pageId);
  if (ctx.options.localUrlAccess === false) await ensureIntercept(ctx, pageId, entry);
  const live = () => getCfg(ctx, pageId).handlers || {};
  const emit = (type, args) => ctx.emit(pageId, type, args);

  // JS dialogs in the target page would block the page (and any pending
  // evaluate) forever, so settle them at once, then report alerts to
  // page.onAlert. Dismiss happens BEFORE dispatch: the runtime may be
  // blocked on the sync call that triggered the dialog. confirm/prompt
  // go to onConfirm/onPrompt when set, else they are dismissed (false/null).
  tpage.on('dialog', async (d) => {
    const type = d.type(), message = d.message();
    let piggybacked = false;
    if (type === 'alert' && ctx.syncInFlight > 0) {
      piggybacked = true;
      // A sync op (evaluate, page.injectJs) is blocking the runtime:
      // piggyback the alert on that op's response so onAlert fires
      // before the call returns, as in PhantomJS.
      ctx.piggyback.push({ pageId, type: 'alert', arg: message, order: ctx.eventOrder = (ctx.eventOrder || 0) + 1 });
    }
    if ((type === 'confirm' && live().onConfirm) || (type === 'prompt' && live().onPrompt)) {
      // The page is blocked in the dialog until we answer, so the script's handler decides
      // (Session 14 R2, casper confirm.js / prompt.js). It can only run while the runtime is free:
      // if a blocking call is in flight (the dialog came from inside it) wait briefly, then
      // fall back to dismissing, which is also what PhantomJS answers with no handler.
      let answer;
      for (let n = 0; n < 75 && ctx.syncInFlight > 0; n++) await new Promise((r) => setTimeout(r, 20));
      if (ctx.syncInFlight > 0) process.stderr.write('ghostbridge: page.on' + (type === 'confirm' ? 'Confirm' : 'Prompt') + ' not run: the dialog came from inside a blocking call, dismissed\n');
      else answer = await ctx.dispatchWait(ctx, pageId, type, type === 'confirm' ? message : { message, defaultValue: d.defaultValue() }, 15000);
      try {
        if (type === 'confirm') { if (answer === true) await d.accept(); else await d.dismiss(); }
        else if (typeof answer === 'string') await d.accept(answer); else await d.dismiss();
      } catch { /* already handled */ }
      return;
    }
    try { if (type === 'alert') await d.accept(); else await d.dismiss(); } catch { /* already handled */ }
    if (type === 'alert' && !piggybacked) {
      try { await ctx.dispatch(ctx, pageId, 'alert', message); } catch { /* runtime gone */ }
    }
  });
  // uncaught errors in the target page -> page.onError(message, trace)
  tpage.on('pageerror', async (err) => {
    try { await ctx.dispatch(ctx, pageId, 'error', errorPayload(err)); } catch { /* runtime gone */ }
  });
  // target page console -> runtime onConsoleMessage (or stdout fallback)
  tpage.on('console', async (m) => {
    const loc = m.location();
    try {
      await ctx.dispatch(ctx, pageId, 'console', {
        message: m.text(),
        line: loc ? loc.lineNumber : 0,
        sourceId: loc ? loc.url : '',
      });
    } catch { /* runtime page may be gone */ }
  });
  // window.callPhantom(data) -> page.onCallback(data)
  await tpage.exposeFunction('callPhantom', (data) => { emit('callback', [data]); });

  // Resource and navigation events. Only forwarded when the script set the handler.
  const mainNav = (req) => req.isNavigationRequest() && req.frame() === tpage.mainFrame();
  // Sub-frame loads the page starts itself (Session 14): PhantomJS raises the page-level
  // loadStarted / onNavigationRequested(isMainFrame=false) / loadFinished for them, and
  // CasperJS re-enters its current frame from that onLoadFinished.
  const isSubframeNav = (req) => req.isNavigationRequest() && req.frame() && req.frame() !== tpage.mainFrame();
  const frameIdOf = (f) => (f && (f._id || f.id)) || null;
  const subLoads = new Map(); // frameId -> announced with loadStarted, awaiting loadFinished
  const subLoadDone = (fid, status) => {
    if (!fid || !subLoads.has(fid)) return;
    subLoads.delete(fid);
    emit('loadFinished', status || 'success');
  };
  tpage._client().on('Page.frameStoppedLoading', (e) => subLoadDone(e.frameId));
  tpage.on('framedetached', (f) => subLoadDone(frameIdOf(f), 'success'));
  // PhantomJS raises onNavigationRequested (and onLoadStarted) for a navigation the page started
  // itself before the request goes out, and CasperJS only forwards page.resource.requested when
  // the request URL equals the requestUrl its onNavigationRequested set (Session 14 R2,
  // pagerequest.js). The request listener in ensureIntercept calls this before it reports the
  // request; each request is announced once.
  const announced = new WeakSet();
  const resourceTimers = new Map(); // request -> resourceTimeout timer
  // Main-frame requests whose onResourceReceived(end) has not been raised yet. PhantomJS raises it
  // before onLoadFinished, and CasperJS's next step reads the response it set (casper
  // navigation.js 'response is consistent with the internal page', intermittent without this),
  // so loadFinished waits for it (at most 500 ms).
  entry.mainPending = new Set();
  const mainEnded = (req) => {
    entry.mainPending.delete(req);
    if (!entry.mainPending.size && entry.mainWaiters) { const w = entry.mainWaiters; entry.mainWaiters = null; w.forEach((f) => f()); }
  };
  entry.whenMainEnded = () => new Promise((resolve) => {
    if (!entry.mainPending.size) return resolve();
    const t = setTimeout(resolve, 500);
    (entry.mainWaiters = entry.mainWaiters || []).push(() => { clearTimeout(t); resolve(); });
  });
  const clearResourceTimer = (req) => { const t = resourceTimers.get(req); if (t) { clearTimeout(t); resourceTimers.delete(req); } };
  // A main-frame navigation the page asked for (form submit, location change, link) is reported by
  // Chromium (Page.frameRequestedNavigation) before the evaluate that caused it returns, but its
  // request goes out some 25-90 ms later. PhantomJS raises onLoadStarted/onNavigationRequested
  // before the script's next step can run; without that, CasperJS's step checker saw no load in
  // progress and ran the next step with the previous response (casper navigation.js "response is
  // consistent with the internal page", Session 14 verdict round). The evaluate op waits for the
  // announcement (whenNavAnnounced, gb-host.js) so the events ride on its reply.
  entry.navRequests = 0;   // main-frame navigations requested so far
  entry.navAnnounced = 0;  // ... and how many of them were announced (or ended without a request)
  const navAnnouncedNow = () => {
    entry.navAnnounced = entry.navRequests;
    if (entry.navWaiters) { const w = entry.navWaiters; entry.navWaiters = null; w.forEach((f) => f()); }
  };
  tpage._client().on('Page.frameRequestedNavigation', (e) => {
    if (e.frameId !== frameIdOf(tpage.mainFrame()) || /^(javascript|about):/i.test(String(e.url || ''))) return;
    entry.navRequests++;
  });
  entry.whenNavAnnounced = (since, ms) => new Promise((resolve) => {
    if (entry.navRequests === since || entry.navAnnounced >= entry.navRequests) return resolve();
    const t = setTimeout(resolve, ms);
    (entry.navWaiters = entry.navWaiters || []).push(() => { clearTimeout(t); resolve(); });
  });
  entry.announceNav = (req) => {
    if (announced.has(req)) return;
    announced.add(req);
    const h = live();
    if (mainNav(req)) navAnnouncedNow();
    if (mainNav(req) && !entry.navigating) {
      // A main-frame navigation the page started itself (link, form submit,
      // location change): no op is waiting on it, so its 'load' raises loadFinished.
      if (!entry.hostNav) entry.pageNav = true;
      if (h.onLoadStarted) emit('loadStarted', []);
      if (h.onNavigationRequested) emit('navigationRequested', [req.url(), entry.nextNav, true, true]);
      entry.nextNav = 'Other';
    } else if (isSubframeNav(req) && !entry.navigating && !entry.hostNav && !entry.pageNav) {
      const fid = frameIdOf(req.frame());
      if (fid && !subLoads.has(fid)) {
        subLoads.set(fid, true);
        if (h.onLoadStarted) emit('loadStarted', []);
        if (h.onNavigationRequested) emit('navigationRequested', [req.url(), 'Other', true, false]);
      }
    }
  };
  tpage.on('request', (req) => {
    if (isBrowserIconFetch(req)) return;
    const h = live();
    const time = new Date().toISOString();
    if (!entry.intercepting) entry.announceNav(req);
    // settings.resourceTimeout: a request still running after that many ms raises
    // onResourceTimeout (errorCode 408) and is cancelled, as PhantomJS does. Only a main-frame
    // navigation can be cancelled here (Page.stopLoading); other requests are reported only.
    const rt = +((getCfg(ctx, pageId).settings || {}).resourceTimeout);
    if (rt > 0 && h.onResourceTimeout) {
      const id = ctx.nextResId = (ctx.nextResId || 0) + 1;
      const t = setTimeout(() => {
        resourceTimers.delete(req);
        if (tpage.isClosed()) return;
        emit('resourceTimeout', [{ id, url: req.url(), errorCode: 408, errorString: 'Network timeout on resource.', time: new Date().toISOString() }]);
        if (mainNav(req)) tpage._client().send('Page.stopLoading').catch(() => {});
      }, rt);
      resourceTimers.set(req, t);
    }
    if (h.onResourceRequested && !entry.intercepting) {
      emit('resourceRequested', { request: {
        id: ctx.nextResId = (ctx.nextResId || 0) + 1, method: req.method(), url: req.url(),
        headers: requestHeaderList(req.headers()), time,
      } });
    }
    // A main-frame navigation is under way until its document commits (or the request ends
    // without one): Chromium holds DevTools commands meanwhile (gb-host.js serverKick).
    if (mainNav(req)) { entry.navCommitPending = true; entry.lastNavUrl = req.url(); }
    if (mainNav(req)) { req.redirectChain().forEach(mainEnded); entry.mainPending.add(req); }
    entry.announceNav(req);
  });
  tpage.on('response', (res) => {
    if (isBrowserIconFetch(res.request())) return;
    if (!live().onResourceReceived) return;
    emit('resourceReceived', [responseInfo(res, 'start')]);
  });
  tpage.on('requestfinished', (req) => {
    clearResourceTimer(req);
    if (mainNav(req)) entry.navCommitPending = false;
    if (isBrowserIconFetch(req)) return;
    // An HTTP error status is a resource error in PhantomJS (QNetworkReply's error for the
    // status), raised before the response ends; Chromium counts the transfer as a success.
    // CasperJS resources.js expects errorCode 203 for a 404.
    const hres = req.response();
    if (hres && hres.status() >= 400 && live().onResourceError) {
      const st = hres.status();
      emit('resourceError', [{
        id: 0, url: req.url(), errorCode: qtHttpErrorCode(st),
        errorString: 'Error transferring ' + req.url() + ' - server replied: ' + (hres.statusText() || httpReason(st)),
        status: st, statusText: hres.statusText() || httpReason(st),
      }]);
    }
    if (live().onResourceReceived) {
      const res = req.response();
      if (res) emit('resourceReceived', [responseInfo(res, 'end')]);
    }
    mainEnded(req);
  });
  // A main-frame document Chromium refuses to show (empty-body 4xx/5xx: ERR_HTTP_RESPONSE_CODE_FAILURE,
  // 204/205/304: ERR_ABORTED) still had a status line. PhantomJS reports it with a normal
  // onResourceReceived(stage 'end'), and CasperJS reads resource.status / currentHTTPStatus from that
  // (Session 14 R2, casper http_status.js). puppeteer drops the response for a 304, so the status
  // is also taken from Network.responseReceivedExtraInfo.
  const extraStatus = new Map(); // requestId -> {status, headers}
  tpage._client().on('Network.responseReceivedExtraInfo', (e) => {
    if (extraStatus.size > 200) extraStatus.clear();
    extraStatus.set(e.requestId, { status: e.statusCode, headers: e.headers || {} });
  });
  tpage.on('requestfailed', (req) => {
    clearResourceTimer(req);
    mainEnded(req);
    if (mainNav(req)) entry.navCommitPending = false;
    if (isSubframeNav(req)) subLoadDone(frameIdOf(req.frame()), 'fail');
    if (mainNav(req) && live().onResourceReceived && !isBrowserIconFetch(req)) {
      const report = (ex) => {
        const res = req.response();
        if (res) emit('resourceReceived', [responseInfo(res, 'end')]);
        else if (ex && ex.status) {
          emit('resourceReceived', [responseInfo({
            url: () => req.url(), status: () => ex.status, statusText: () => '', headers: () => ex.headers,
          }, 'end')]);
        }
      };
      // net::ERR_UNEXPECTED_PROXY_AUTH is what Chromium raises, with no response event, for a
      // 407 from a server that is not a proxy; the status line is the only thing it can mean.
      const f0 = req.failure();
      if (f0 && f0.errorText === 'net::ERR_UNEXPECTED_PROXY_AUTH' && !req.response() && !extraStatus.has(req.id)) {
        extraStatus.set(req.id, { status: 407, headers: {} });
      }
      if (req.response() || extraStatus.has(req.id)) report(extraStatus.get(req.id));
      else { // the status line can arrive just after the failure (Network.responseReceivedExtraInfo)
        let n = 0;
        const t = setInterval(() => { if (extraStatus.has(req.id) || ++n >= 10) { clearInterval(t); report(extraStatus.get(req.id)); } }, 15);
      }
    }
    if (isBrowserIconFetch(req)) return;
    if (!live().onResourceError) return;
    const f = req.failure();
    emit('resourceError', [{ id: 0, url: req.url(), errorCode: 0, errorString: f ? f.errorText : 'failed' }]);
  });
  // PhantomJS 2.1.1 raises onLoadFinished for every main-frame load, including ones
  // the page started itself (checked against the real binary: a document.location
  // change from evaluate gives loadStarted, then loadFinished('success')). Loads
  // driven by open/setContent/navigate ops raise it from the op instead.
  tpage.on('load', () => {
    if (!entry.pageNav || entry.hostNav || entry.navigating) return;
    entry.pageNav = false;
    entry.whenMainEnded().then(() => emit('loadFinished', 'success'));
  });
  tpage.on('framenavigated', (frame) => {
    if (frame === tpage.mainFrame()) { entry.navCommitPending = false; navAnnouncedNow(); }
    if (frame === tpage.mainFrame() && live().onUrlChanged) emit('urlChanged', [frame.url()]);
  });
  // Popups (window.open, target=_blank links): PhantomJS gives each one a WebPage of its own and
  // raises the opener's onPageCreated (Session 14 R2, casper popup.js). The popup is Chromium's
  // real second target, adopted as a bridge page (adoptPopup).
  await tpage.evaluateOnNewDocument(POPUP_HOLD_SRC);
  tpage.on('popup', (np) => { adoptPopup(ctx, pageId, np).catch(() => {}); });
  // A page the page itself closed (window.close() from its opener): PhantomJS raises onClosing.
  tpage.on('close', () => {
    if (!entry.popup || entry.closedByScript || ctx.targetPages[pageId] !== entry) return;
    (ctx.selfClosed = ctx.selfClosed || {})[pageId] = true;
    delete ctx.targetPages[pageId];
    if (ctx.pageConfigs) delete ctx.pageConfigs[pageId];
    ctx.state.openPages = Math.max(0, ctx.state.openPages - 1);
    ctx.dispatch(ctx, pageId, 'closing', null).catch(() => {});
  });
  return entry;
}

// window.open(url) in PhantomJS raises onPageCreated before the popup's request goes out, so the
// script wires the popup's handlers first. Chromium sends the request before the popup target is
// even reported, so the bridge's page script opens the window on about:blank (no request), leaves
// the URL on the new window, and adoptPopup starts the navigation once onPageCreated has run.
// A window that is not new (a reused name), or a noopener open, is opened as asked.
const POPUP_HOLD_SRC = '(' + function () {
  var open = window.open;
  if (typeof open !== 'function') return;
  window.open = function (url, name, features) {
    var href = '';
    try { href = url == null || url === '' ? '' : new URL(String(url), document.baseURI).href; } catch (e) { href = ''; }
    if (!href || /^(about|javascript):/i.test(href) || /noopener|noreferrer/i.test(String(features || ''))) return open.apply(this, arguments);
    var w = open.call(this, '', name === undefined ? '_blank' : name, features);
    if (!w) return w;
    var fresh = false;
    try { fresh = w.location.href === 'about:blank' && !w.__gbPopupHref && !w.document.documentElement.innerHTML.replace(/<\/?(head|body)>/g, ''); } catch (e) { fresh = false; }
    if (fresh) { try { Object.defineProperty(w, '__gbPopupHref', { value: href, configurable: true }); return w; } catch (e) { /* navigate below */ } }
    try { w.location.href = href; } catch (e) { /* cross-origin window that refuses */ }
    return w;
  };
} + ')();';

async function adoptPopup(ctx, openerId, np) {
  if (!np || !ctx.targetPages[openerId]) return;
  const id = 'popup' + (ctx.popupSeq = (ctx.popupSeq || 0) + 1);
  // The URL a held window.open left on the window (POPUP_HOLD_SRC); none for a link target.
  let held = null;
  for (let n = 0; n < 10 && !held; n++) {
    try { held = await np.evaluate(() => window.__gbPopupHref || null); } catch { held = null; }
    if (!held) await new Promise((r) => setTimeout(r, 10));
  }
  const entry = await createTarget(ctx, id, np);
  // onPageCreated runs before the popup loads (PhantomJS order); its handlers reach the host as
  // pageConfig. The runtime can only run it once free, so this may wait for a blocking call.
  await ctx.dispatchWait(ctx, openerId, 'pageCreated', { id, windowName: await np.evaluate(() => window.name).catch(() => '') }, 15000);
  if (held) {
    // A page-started navigation from here on: loadStarted, onNavigationRequested, resource events
    // and loadFinished follow from the listeners createTarget wired.
    await np.evaluate((h) => { delete window.__gbPopupHref; window.location.href = h; }, held).catch(() => {});
    return;
  }
  // A link target: the document was requested before the script could see it. Its loadFinished
  // still comes once, now if the load is over, else from its 'load' event.
  let state = 'loading';
  try { state = await np.evaluate(() => document.readyState); } catch { /* navigating */ }
  if (state === 'complete' && np.url() !== 'about:blank') ctx.emit(id, 'loadFinished', 'success');
  else entry.pageNav = true;
}

// Chromium itself fetches the page's icon (/favicon.ico or the <link rel=icon>
// href) after load; PhantomJS made no such request, so scripts never saw one.
// Such a fetch is the only request that is resource type 'other' with initiator
// type 'other' and is not a navigation (page-issued requests carry a parser or
// script initiator, or a type such as xhr/fetch/image). Matching on that, not on
// the URL, covers any page, port, or icon path.
function isBrowserIconFetch(req) {
  try {
    if (req.isNavigationRequest()) return false;
    // Chromium's own error page (shown for a refused navigation) loads its images as data: URLs.
    if (req.url().startsWith('data:') && req.frame() && req.frame().url().startsWith('chrome-error:')) return true;
    const init = req.initiator && req.initiator();
    return req.resourceType() === 'other' && !!init && init.type === 'other';
  } catch { return false; }
}

function responseInfo(res, stage) {
  return {
    id: 0, url: res.url(), status: res.status(), statusText: res.statusText(),
    contentType: res.headers()['content-type'] || null, headers: headerList(res.headers()),
    redirectURL: res.headers().location || null, stage, time: new Date().toISOString(), bodySize: 0,
  };
}

// Temp files for setContent html served from a file: URL (see 'setContent'). One
// directory per run, removed when the run's contexts are released (removeContentFiles,
// gb-host.js) and, as a backstop, when the process exits.
function contentFile(ctx, pageId) {
  const fs = require('fs');
  if (!ctx.contentDir) {
    ctx.contentDir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'gb-content-'));
    process.once('exit', () => removeContentFiles(ctx));
  }
  ctx.contentSeq = (ctx.contentSeq || 0) + 1;
  return require('path').join(ctx.contentDir, 'page-' + pageId + '-' + ctx.contentSeq + '.html');
}

function removeContentFiles(ctx) {
  if (!ctx.contentDir) return;
  try { require('fs').rmSync(ctx.contentDir, { recursive: true, force: true }); } catch { /* best effort */ }
  ctx.contentDir = null;
}

// The frame PhantomJS operations act on: the one chosen with switchToFrame,
// else the main frame.
function frameOf(entry) {
  const f = entry.frame;
  return f && !f.detached ? f : entry.page.mainFrame();
}

async function closeTarget(ctx, pageId) {
  const entry = ctx.targetPages[pageId];
  delete ctx.targetPages[pageId];
  if (ctx.pageConfigs) delete ctx.pageConfigs[pageId];
  if (!entry) return;
  entry.closedByScript = true;
  ctx.state.openPages = Math.max(0, ctx.state.openPages - 1);
  try { await entry.page.close(); } catch { /* already gone */ }
  try { if (entry.context) await entry.context.close(); } catch { /* already gone */ }
}

// ---- cookie jar (phantom.cookies / page.cookies / addCookie ...) ----
// One jar for the default browser context, read and written over CDP from the
// runtime page's session.

function toPhantomCookie(c) {
  const o = { name: c.name, value: c.value, domain: c.domain, path: c.path, httponly: !!c.httpOnly, secure: !!c.secure };
  if (c.expires > 0) { o.expiry = c.expires; o.expires = new Date(c.expires * 1000).toUTCString(); }
  return o;
}

// Cookies a script sets reach Chromium as SameSite=None; Secure (Session 12). PhantomJS has
// no SameSite concept and sends a script-set cookie on every request of its page,
// subframes included; Chromium treats an attribute-less cookie as Lax, so a cookie set for a
// setContent() (about:blank) page is withheld from the page's cross-site iframe requests.
// Chromium accepts SameSite=None only with Secure, and sends Secure cookies over plain http
// only to potentially trustworthy hosts (localhost, loopback), so the mapping is applied to
// those hosts and to cookies the script already marked secure. Any other cookie is stored
// as before: forcing Secure there would stop it being sent on http pages at all.
// The jar the script sees (cookieShadow) keeps what the script set: `secure` is reported as
// the script gave it, not as Chromium stores it.
function trustworthyHost(domain) {
  const d = String(domain).replace(/^\./, '').toLowerCase();
  return d === 'localhost' || d.endsWith('.localhost') || d === '::1' || d === '[::1]' || /^127(\.\d{1,3}){3}$/.test(d);
}

function cookieKey(name, domain, path) {
  return [name, String(domain).replace(/^\./, '').toLowerCase(), path].join('\n');
}

function expirySeconds(c) {
  let e = c.expiry != null ? c.expiry : c.expires;
  if (e == null) return undefined;
  if (typeof e === 'string') { e = Date.parse(e); if (isNaN(e)) return undefined; return Math.floor(e / 1000); }
  if (e && typeof e === 'object' && e.getTime) e = e.getTime();
  return e > 1e11 ? Math.floor(e / 1000) : e; // PhantomJS callers pass ms (Date) or seconds
}

async function cookieOp(ctx, p) {
  if (!ctx.cookieSession) ctx.cookieSession = await ctx.runtimePage.createCDPSession();
  const cdp = ctx.cookieSession;
  const all = async () => (await cdp.send('Network.getAllCookies')).cookies;
  switch (p.fn) {
    case 'get': {
      const shadow = ctx.cookieShadow;
      return (await all()).map((c) => {
        const o = toPhantomCookie(c);
        const mapped = shadow && shadow.get(cookieKey(c.name, c.domain, c.path));
        if (mapped) o.secure = mapped.secure;
        return o;
      }).concat(Array.from((ctx.fileCookies || new Map()).values()).map((c) => ({ name: c.name, value: c.value, domain: '', path: c.path, httponly: false, secure: false })));
    }
    case 'add': {
      const c = p.cookie || {};
      if (c.name && !c.domain && c.value != null) {
        // No domain (Session 13, phantom-html-to-pdf `include user defined cookies`): PhantomJS adds the
        // cookie under the page's URL, which is about:blank before page.open, and the cookie then shows
        // in the file: page it opens (document.cookie). Chromium keeps no cookies for file: URLs
        // (Network.setCookie refuses them, and --enable-file-cookies has no effect in this build), so
        // such a cookie is held here and served to file: documents by installFileCookies().
        if (!ctx.fileCookies) ctx.fileCookies = new Map();
        const path = c.path || '/';
        ctx.fileCookies.set(String(c.name) + '\n' + path, { name: String(c.name), value: String(c.value), path });
        return true;
      }
      if (!c.name || !c.domain) return false; // PhantomJS needs at least a name and a domain
      const req = { name: String(c.name), value: String(c.value == null ? '' : c.value), domain: String(c.domain), path: c.path || '/', secure: !!c.secure, httpOnly: !!(c.httponly || c.httpOnly) };
      const exp = expirySeconds(c);
      if (exp !== undefined) req.expires = exp;
      const scriptSecure = req.secure;
      const key = cookieKey(req.name, req.domain, req.path);
      if (!ctx.cookieShadow) ctx.cookieShadow = new Map();
      if (scriptSecure || trustworthyHost(req.domain)) { req.sameSite = 'None'; req.secure = true; }
      const ok = !!(await cdp.send('Network.setCookie', req)).success;
      if (ok && req.sameSite) ctx.cookieShadow.set(key, { secure: scriptSecure });
      else ctx.cookieShadow.delete(key);
      return ok;
    }
    case 'clear':
      await cdp.send('Network.clearBrowserCookies');
      if (ctx.cookieShadow) ctx.cookieShadow.clear();
      if (ctx.fileCookies) ctx.fileCookies.clear();
      return true;
    case 'delete': {
      let n = 0;
      for (const [k, c] of Array.from((ctx.fileCookies || new Map()).entries())) if (c.name === p.name) { ctx.fileCookies.delete(k); n++; }
      for (const c of await all()) {
        if (c.name === p.name) {
          await cdp.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path });
          if (ctx.cookieShadow) ctx.cookieShadow.delete(cookieKey(c.name, c.domain, c.path));
          n++;
        }
      }
      return n > 0;
    }
    case 'setForUrl': {
      // page.cookies = [...] (PhantomJS WebPage::setCookies): drop the jar's
      // cookies for the page's current URL, then add each one; a cookie without
      // a domain gets the URL's host. true only if every cookie was added.
      let host = null;
      try { const u = new URL(p.url); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch { /* about:blank etc. */ }
      if (host) {
        for (const c of await all()) {
          const d = String(c.domain).replace(/^\./, '');
          if (host === d || host.endsWith('.' + d)) {
            await cdp.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path });
            if (ctx.cookieShadow) ctx.cookieShadow.delete(cookieKey(c.name, c.domain, c.path));
          }
        }
      }
      let ok = true;
      for (const c of [].concat(p.cookies || [])) {
        const cc = Object.assign({}, c);
        if (!cc.domain && host) cc.domain = host;
        ok = (await cookieOp(ctx, { fn: 'add', cookie: cc })) && ok;
      }
      return ok;
    }
    default:
      throw new Error('unknown cookie op ' + p.fn);
  }
}

// Domain-less cookies reach file: documents as document.cookie (Session 13). Installed before each
// page.open of a file: URL: a document-start script replaces document.cookie in file: documents only,
// seeded from the jar's domain-less cookies; the setter keeps its own writes for that document. The
// previous open's script is removed first, so the page always carries the jar as of its latest open.
async function installFileCookies(ctx, entry, url) {
  if (entry.fileCookieScript) {
    try { await entry.page.removeScriptToEvaluateOnNewDocument(entry.fileCookieScript); } catch { /* page gone */ }
    entry.fileCookieScript = null;
  }
  if (!/^file:/i.test(String(url)) || !ctx.fileCookies || ctx.fileCookies.size === 0) return;
  const seed = Array.from(ctx.fileCookies.values()).map((c) => [c.name, c.value]);
  const src = '(' + function (seed) {
    if (location.protocol !== 'file:') return;
    var jar = new Map(seed);
    Object.defineProperty(Document.prototype, 'cookie', {
      configurable: true,
      get: function () { return Array.from(jar, function (e) { return e[0] + '=' + e[1]; }).join('; '); },
      set: function (v) {
        var kv = String(v).split(';')[0];
        var i = kv.indexOf('=');
        if (i < 0) return;
        jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
      },
    });
  } + ')(' + JSON.stringify(seed) + ')';
  const r = await entry.page.evaluateOnNewDocument(src);
  entry.fileCookieScript = r && r.identifier;
}

// ---- sync-channel page ops ----

const MOUSE_BUTTONS = { left: 'left', right: 'right', middle: 'middle' };

// sendEvent's modifier argument (page.event.modifier bits) as the keys Chromium holds down.
const MODIFIER_KEYS = [[0x02000000, 'Shift'], [0x04000000, 'Control'], [0x08000000, 'Alt'], [0x10000000, 'Meta']];

async function sendEvent(entry, type, args) {
  const bits = +args[3] || 0;
  const held = MODIFIER_KEYS.filter(([bit]) => bits & bit).map(([, k]) => k);
  if (type === 'keypress' && typeof args[0] === 'string' && (bits & ~0x02000000 & 0x1e000000)) {
    // Ctrl/Alt/Meta + key: Chromium's own key path drops the keypress for such combinations,
    // PhantomJS raises it with the modifier flags (CasperJS keys.js). The raw CDP key events
    // carry the modifiers on a char event, which Blink turns into that keypress.
    const mods = (bits & 0x08000000 ? 1 : 0) | (bits & 0x04000000 ? 2 : 0) | (bits & 0x10000000 ? 4 : 0) | (bits & 0x02000000 ? 8 : 0);
    const cdp = entry.cdp || (entry.cdp = await entry.page.createCDPSession());
    for (const ch of args[0]) {
      const vk = /^[a-z0-9]$/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : 0;
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ch, windowsVirtualKeyCode: vk, modifiers: mods });
      await cdp.send('Input.dispatchKeyEvent', { type: 'char', key: ch, text: ch, unmodifiedText: ch, modifiers: mods });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: vk, modifiers: mods });
    }
    return;
  }
  for (const k of held) await entry.page.keyboard.down(k);
  try {
    await sendEventPlain(entry, type, args);
  } finally {
    for (const k of held.reverse()) await entry.page.keyboard.up(k);
  }
}

async function sendEventPlain(entry, type, args) {
  const page = entry.page;
  const [a, b, c] = args;
  switch (type) {
    case 'click': await page.mouse.click(+a || 0, +b || 0, { button: MOUSE_BUTTONS[c] || 'left' }); return;
    case 'doubleclick': await page.mouse.click(+a || 0, +b || 0, { clickCount: 2 }); return;
    case 'mousemove': await page.mouse.move(+a || 0, +b || 0); return;
    case 'mousedown': await page.mouse.move(+a || 0, +b || 0); await page.mouse.down({ button: MOUSE_BUTTONS[c] || 'left' }); return;
    case 'mouseup': await page.mouse.move(+a || 0, +b || 0); await page.mouse.up({ button: MOUSE_BUTTONS[c] || 'left' }); return;
    case 'keypress': case 'keydown': case 'keyup': {
      // key is a character/string (PhantomJS also takes key codes: not mapped here)
      if (typeof a !== 'string') throw new Error("sendEvent('" + type + "'): only string keys are supported, got " + typeof a);
      if (type === 'keypress') await page.keyboard.type(a);
      else for (const ch of a) await page.keyboard[type === 'keydown' ? 'down' : 'up'](ch);
      return;
    }
    default:
      throw new Error("sendEvent: unknown event type '" + type + "'");
  }
}

// A popup the page closed itself (window.close()): PhantomJS queues that close, so calls the
// script makes in the same turn (CasperJS click() evaluates right after the click) still return.
// Chromium closes the target at once; calls on it, in flight or later, return null instead of
// failing with 'Target closed' or reopening a fresh page under the old id (multiplepopups.js).
// (page.evaluate goes through the host's 'evaluate' op, which uses the same rule.)
async function handlePageOp(ctx, payload) {
  return onSelfClosed(ctx, payload && payload.pageId, () => handlePageOpLive(ctx, payload));
}

async function onSelfClosed(ctx, pid, fn) {
  if (ctx.selfClosed && ctx.selfClosed[pid]) return null;
  const before = ctx.targetPages[pid];
  try {
    return await fn();
  } catch (e) {
    // The failure can reach here before the target's 'close' event: a popup the script did not
    // close counts as self-closed.
    const gone = (ctx.selfClosed && ctx.selfClosed[pid]) || (before && before.popup && !before.closedByScript);
    if (gone && /Target closed|Session closed|detached/i.test(String(e && e.message))) return null;
    throw e;
  }
}

async function handlePageOpLive(ctx, payload) {
  const { pageId, fn, args } = payload || {};
  const a = args || {};
  if (fn === 'setProxy') {
    if (ctx.targetPages[pageId]) throw new Error('setProxy must be called before the page is first used (a proxy needs its own browser context)');
    getCfg(ctx, pageId).proxy = a.url;
    return null;
  }
  if ((fn === 'url' || fn === 'title' || fn === 'windowName') && !ctx.targetPages[pageId]) {
    return fn === 'url' ? 'about:blank' : ''; // a page never opened: PhantomJS's empty page
  }
  if ((fn === 'scrollPosition' || fn === 'setScrollPosition') && !ctx.targetPages[pageId]) {
    // Nothing to scroll before the page first opens (a scrollPosition assignment must not create it).
    return fn === 'scrollPosition' ? { left: 0, top: 0 } : null;
  }
  const entry = await ensureTarget(ctx, pageId);
  const page = entry.page;
  if (entry.initPaused && FRAME_SWITCH_OPS.indexOf(fn) >= 0) return pausedFrameSwitch(entry, fn);
  if (entry.initPaused) {
    // window.name / document.title of the paused new document: PhantomJS reads them at any
    // time. CasperJS's onLoadFinished reads page.windowName; delivered while the next
    // navigation (http_status.js, 102) is paused for onInitialized, the throw aborted the
    // handler and the run stalled into the timeout (Session 14 R3).
    if (fn === 'windowName') return evalPaused(entry, '(function () { return window.name; })', []);
    if (fn === 'title') return evalPaused(entry, '(function () { return document.title; })', []);
    if (PAUSED_OPS.indexOf(fn) < 0) throw new Error('not available inside page.onInitialized (the page is paused before its scripts run)');
    if (fn === 'evaluateJavaScript') return evalPaused(entry, '(function(){ var f = (0, eval)("(" + ' + JSON.stringify(a.src) + ' + ")"); return typeof f === "function" ? f() : f; })', []);
    if (fn === 'evaluateAsync') {
      return evalPaused(entry, '(function (s, d, argv) { setTimeout(function () { (eval("(" + s + ")")).apply(null, argv); }, d); })', [a.src, a.delay | 0, a.args || []]).then(() => null);
    }
    const found = ctx.fsHost.findInjectable(a.path, ctx.init.libraryPath);
    if (!found) return false;
    await evalPaused(entry, '(function (src) { try { (0, eval)(src); } catch (e) { setTimeout(function () { throw e; }, 0); } })', [found.source + '\n//# sourceURL=' + found.filename]);
    return true;
  }

  switch (fn) {
    case 'content':
      return frameOf(entry).content();
    case 'scrollPosition':
      return page.evaluate(() => ({ left: Math.round(window.scrollX), top: Math.round(window.scrollY) }));
    case 'setScrollPosition':
      // PhantomJS scrolls the main frame; sendEvent coordinates are viewport-relative afterwards
      // (CasperJS mouse.click scrolls the target into view this way, Session 14 R2 click.js).
      await page.evaluate((l, t) => window.scrollTo({ left: l, top: t, behavior: 'instant' }), +a.left || 0, +a.top || 0);
      return null;
    case 'title':
      return page.title();
    case 'windowName':
      return page.evaluate(() => window.name);
    case 'url': {
      // page.url: the main frame's current URL. Chromium's own error page
      // (chrome-error://) reports the URL that was requested, as the PhantomJS page did.
      const u = page.url();
      return /^chrome-error:/.test(u) && entry.lastNavUrl ? entry.lastNavUrl : u;
    }
    case 'plainText':
      return frameOf(entry).evaluate(() => (document.body ? document.body.innerText : ''));
    case 'evaluateAsync':
      // Schedule fn in the target page after `delay` ms; returns immediately.
      await frameOf(entry).evaluate((s, d, argv) => {
        setTimeout(() => { (eval('(' + s + ')'))(...argv); }, d);
      }, a.src, a.delay | 0, a.args || []);
      return null;
    case 'evaluateJavaScript':
      return frameOf(entry).evaluate((src) => {
        const f = (0, eval)('(' + src + ')');
        return typeof f === 'function' ? f() : f;
      }, a.src);
    case 'injectJs': {
      const found = ctx.fsHost.findInjectable(a.path, ctx.init.libraryPath);
      if (!found) return false;
      await frameOf(entry).evaluate((src) => {
        try { (0, eval)(src); } catch (e) { setTimeout(() => { throw e; }, 0); }
      }, found.source + '\n//# sourceURL=' + found.filename);
      return true;
    }
    case 'setContent': {
      entry.frame = null;
      if (!a.url && ctx.options.localUrlAccess !== false && /\bfile:/i.test(a.html)) {
        // --local-url-access=true (Session 12, html-pdf `allows local file access with
        // localUrlAccess=true`): PhantomJS loads file: subframes of a setContent page.
        // Chromium refuses them from an about:blank document ("Not allowed to load local
        // resource"), so html that references a file: URL is written to a temp file and
        // the page is navigated to that file: URL. Other html, and every run with
        // --local-url-access=false, keep the plain setContent path below.
        const file = contentFile(ctx, pageId);
        require('fs').writeFileSync(file, a.html);
        entry.navigating = true;
        try { await page.goto(require('url').pathToFileURL(file).href, { waitUntil: 'load', timeout: 30000 }); } finally { entry.navigating = false; }
      } else if (!a.url) {
        await page.setContent(a.html, { waitUntil: 'load' });
      } else {
        // Serve the html for `url` so location/origin are that url (iframes, relative links).
        await ensureIntercept(ctx, pageId, entry);
        const href = new URL(a.url).href;
        entry.override = { url: href, html: a.html };
        entry.navigating = true;
        try { await page.goto(href, { waitUntil: 'load', timeout: 30000 }); } finally { entry.navigating = false; entry.override = null; }
      }
      ctx.emit(pageId, 'loadFinished', 'success');
      return null;
    }
    case 'navigate': {
      const type = a.how === 'reload' ? 'Reload' : 'BackOrForward';
      entry.frame = null;
      if (getCfg(ctx, pageId).handlers.onNavigationRequested) ctx.emit(pageId, 'navigationRequested', [page.url(), type, true, true]);
      entry.navigating = true; entry.asyncNav = true;
      // reload/goBack/goForward return at once, as in PhantomJS, and loadFinished follows the
      // load (Session 14). Waiting for the load inside this blocking call left the new
      // document's onInitialized pause with no free runtime to run its handler (30 s stall,
      // then 'fail'; CasperJS casper/wait.js reload().waitForText hung).
      ctx.state.inFlightOpens++;
      (async () => {
        let status = 'success';
        try {
          const opts = { waitUntil: 'load', timeout: 30000 };
          if (a.how === 'reload') await page.reload(opts);
          else if (a.how === 'back') await page.goBack(opts);
          else await page.goForward(opts);
        } catch { status = 'fail'; } finally { entry.navigating = false; entry.asyncNav = false; }
        ctx.emit(pageId, 'loadFinished', status);
      })().finally(() => { ctx.state.inFlightOpens = Math.max(0, ctx.state.inFlightOpens - 1); });
      return null;
    }
    case 'stop':
      await frameOf(entry).evaluate(() => window.stop());
      return null;
    case 'sendEvent':
      await sendEvent(entry, a.type, a.args || []);
      return null;
    case 'switchToFrame': {
      const kids = frameOf(entry).childFrames();
      const t = a.target;
      const f = typeof t === 'number' ? kids[t] : kids.find((k) => k.name() === String(t));
      if (!f) return false;
      entry.frame = f;
      return true;
    }
    case 'switchToParentFrame': {
      const cur = frameOf(entry);
      const up = cur.parentFrame();
      if (!up) return false; // already the main frame
      entry.frame = up === page.mainFrame() ? null : up;
      return true;
    }
    case 'switchToMainFrame':
      entry.frame = null;
      return null;
    case 'childFramesCount':
      return frameOf(entry).childFrames().length;
    case 'childFramesName':
      return frameOf(entry).childFrames().map((k) => k.name());
    case 'frameName':
      return frameOf(entry).name();
    case 'uploadFile': {
      const h = await frameOf(entry).$(a.selector);
      if (!h) throw new Error('uploadFile: no element matches ' + a.selector);
      await h.uploadFile(...a.files.map((f) => ctx.fsHost.call('absolute', [f])));
      return null;
    }
    case 'setCookies':
      return cookieOp(ctx, { fn: 'setForUrl', url: page.url(), cookies: a.cookies });
    case 'pdfPageCount':
      // Page count of the document as it would print under paperSize (no header/footer), for per-page callbacks.
      return pdfPageCount(Buffer.from(await page.pdf(pdfOptions(a.paperSize))));
    case 'render': {
      const fmt = a.format || formatFromPath(a.path);
      const buf = await renderBuffer(page, Object.assign({}, a, { format: fmt }));
      if (a.path) {
        const abs = ctx.fsHost.call('absolute', [a.path]);
        require('fs').writeFileSync(abs, buf);
        return true;
      }
      return buf.toString('base64');
    }
    default:
      throw new Error('unknown page op ' + fn);
  }
}

// includeJs is callback-shaped: ack first, then load and dispatch.
function startIncludeJs(ctx, payload, dispatch) {
  const { pageId, url, cbId } = payload || {};
  const entry = ctx.targetPages[pageId];
  if (!entry) return false;
  ctx.state.inFlightOpens++;
  (async () => {
    try {
      await entry.page.addScriptTag({ url });
      await dispatch(ctx, pageId, 'includeJs', { cbId, url });
    } catch (e) {
      process.stderr.write('ghostbridge: includeJs failed for ' + url + ': ' + (e && e.message ? e.message : e) + '\n');
    } finally {
      ctx.state.inFlightOpens = Math.max(0, ctx.state.inFlightOpens - 1);
    }
  })();
  return true;
}

module.exports = { pauseSignal, evalPaused, mergeCfg, applyConfig, ensureIntercept, ensureTarget, closeTarget, frameOf, cookieOp, installFileCookies, removeContentFiles, errorPayload, handlePageOp, onSelfClosed, startIncludeJs, printableTemplate, openableUrl };
