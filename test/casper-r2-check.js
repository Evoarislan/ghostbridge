// Gate driver (node, not a PhantomJS script): the webpage surfaces CasperJS 1.1.4 needs, Round 2 of
// Session 14. Each section is one PhantomJS script run through bin/phantomjs.
//   A. page.url, the Qt-object sniff of utils.isWebPage (toString tag + objectName), scrollPosition
//      applied to the page, the status of an empty-body 404 and a 204 in onResourceReceived, the order
//      onNavigationRequested -> onResourceRequested for a link the page follows, onResourceReceived(end)
//      before onLoadFinished, settings.resourceTimeout -> onResourceTimeout.
//   B. page.onConfirm / page.onPrompt answer the page's dialogs; defaults with no handler.
// Prints "CASPER R2 OK" and exits 0, else prints why and exits 1.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-casper-r2-'));
const problems = [];
const run = (name, lines) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, lines.join('\n'));
  const r = spawnSync(SHIM, [f], { encoding: 'utf8', timeout: 90000 });
  const m = /OUT (.*)/.exec(r.stdout || '');
  if (!m) { problems.push(name + ': no OUT line (rc=' + r.status + ') ' + String(r.stderr || r.stdout).slice(0, 300)); return {}; }
  const o = {};
  m[1].split(';').forEach((kv) => { const i = kv.indexOf('='); o[kv.slice(0, i)] = kv.slice(i + 1); });
  return o;
};
const expect = (o, k, v, what) => { if (o[k] !== v) problems.push(what + ': ' + k + '=' + JSON.stringify(o[k]) + ', expected ' + JSON.stringify(v)); };

const a = run('a.js', [
  "var server = require('webserver').create(), out = [], ev = [];",
  "function log(k, v) { out.push(k + '=' + v); }",
  "server.listen(8197, function (rq, rs) {",
  "  var m = /^\\/(\\d+)$/.exec(rq.url);",
  "  if (m) { rs.statusCode = +m[1]; rs.write(''); rs.close(); return; }",
  "  if (rq.url === '/hang') { rs.statusCode = 200; rs.setHeader('Content-Type', 'text/html'); rs.write('<p>partial'); return; }",
  "  rs.statusCode = 200; rs.setHeader('Content-Type', 'text/html');",
  "  rs.write('<html><body style=\"height:3000px\"><a id=l href=\"/link\">go</a></body></html>'); rs.close();",
  "});",
  "var page = require('webpage').create(), statuses = [];",
  "page.onResourceReceived = function (r) { if (r.stage === 'end') { statuses.push(r.status); ev.push('end'); } };",
  "page.onResourceRequested = function (r) { ev.push('req'); };",
  "page.onNavigationRequested = function (u, t, w, main) { if (main) ev.push('nav'); };",
  "page.onLoadFinished = function () { ev.push('fin'); };",
  "page.onResourceTimeout = function (e) { log('timeout', e.errorCode + ':' + /hang/.test(e.url)); };",
  "log('tag', Object.prototype.toString.call(page)); log('objname', page.objectName);",
  "page.open('http://localhost:8197/', function (st) {",
  "  log('open', st); log('url', page.url);",
  "  page.scrollPosition = { left: 0, top: 700 };",
  "  log('scroll', JSON.stringify(page.scrollPosition)); log('scrolly', page.evaluate(function () { return window.scrollY; }));",
  "  ev = []; statuses = [];",
  "  page.evaluate(function () { document.getElementById('l').click(); });",
  "  setTimeout(function () {",
  "    log('order', ev.join(','));",
  "    statuses = [];",
  "    page.open('http://localhost:8197/404', function (s404) {",
  "      log('s404', statuses[statuses.length - 1]);",
  "      page.open('http://localhost:8197/204', function (s204) {",
  "        log('s204', statuses[statuses.length - 1]);",
  "        page.settings.resourceTimeout = 600;",
  "        page.open('http://localhost:8197/hang', function (sh) {",
  "          setTimeout(function () { console.log('OUT ' + out.join(';')); phantom.exit(0); }, 300);",
  "        });",
  "      });",
  "    });",
  "  }, 800);",
  "});",
]);
expect(a, 'tag', '[object QtRuntimeObject]', 'isWebPage sniff');
expect(a, 'objname', 'WebPage', 'isWebPage sniff');
expect(a, 'url', 'http://localhost:8197/', 'page.url after open');
expect(a, 'scroll', '{"left":0,"top":700}', 'page.scrollPosition');
expect(a, 'scrolly', '700', 'page.scrollPosition applied to the page');
if (!/^nav,req,/.test(a.order || '') || !/end,fin$/.test(a.order || '')) problems.push('event order for a followed link: ' + a.order + ' (want nav before req, end before fin)');
expect(a, 's404', '404', 'status of an empty-body 404');
expect(a, 's204', '204', 'status of a 204');
expect(a, 'timeout', '408:true', 'resourceTimeout');

// B. dialogs: onConfirm's result accepts/dismisses confirm(); onPrompt's string answers prompt(),
//    null cancels it; with no handler confirm() gives false and prompt() null.
fs.writeFileSync(path.join(dir, 'd.html'), '<script>var c = confirm("sure?"); var p = prompt("name?", "Norris");</script>');
const dlg = (handlers) => run('b' + (handlers ? 'h' : 'n') + '.js', [
  "var page = require('webpage').create(), out = [];",
  handlers ? "page.onConfirm = function (m) { out.push('cmsg=' + m); return true; };" : '',
  handlers ? "page.onPrompt = function (m, d) { out.push('pmsg=' + m + '|' + d); return 'Chuck ' + d; };" : '',
  "page.open(" + JSON.stringify('file://' + path.join(dir, 'd.html')) + ", function () {",
  "  out.push('c=' + page.evaluate(function () { return c; })); out.push('p=' + page.evaluate(function () { return p; }));",
  "  console.log('OUT ' + out.join(';')); phantom.exit(0);",
  "});",
]);
const bh = dlg(true);
expect(bh, 'cmsg', 'sure?', 'onConfirm message'); expect(bh, 'c', 'true', 'onConfirm result');
expect(bh, 'pmsg', 'name?|Norris', 'onPrompt arguments'); expect(bh, 'p', 'Chuck Norris', 'onPrompt result');
const bn = dlg(false);
expect(bn, 'c', 'false', 'confirm() with no onConfirm'); expect(bn, 'p', 'null', 'prompt() with no onPrompt');

fs.rmSync(dir, { recursive: true, force: true });
if (problems.length) { console.log('CASPER R2 FAILED:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('CASPER R2 OK');
