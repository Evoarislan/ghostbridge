// Gate driver (node, not a PhantomJS script): the webpage surfaces CasperJS 1.1.4 needs, Round 2 of
// Session 14. Each section is one PhantomJS script run through bin/phantomjs.
//   A. page.url, the Qt-object sniff of utils.isWebPage (toString tag + objectName), scrollPosition
//      applied to the page, the status of an empty-body 404 and a 204 in onResourceReceived, the order
//      onNavigationRequested -> onResourceRequested for a link the page follows, onResourceReceived(end)
//      before onLoadFinished, settings.resourceTimeout -> onResourceTimeout.
//   B. page.onConfirm / page.onPrompt answer the page's dialogs; defaults with no handler.
//   C. popups (window.open -> onPageCreated, popup load, self-close -> onClosing).
//   D. modifiers, request headers, .json require, function evaluate args, fs binary write, 404 error.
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

// C. popups: window.open gives the opener's onPageCreated a WebPage before the popup's request
//    (its onResourceRequested sees it), the popup loads, a popup that closes itself raises
//    onClosing, and a call on it afterwards returns null instead of failing.
const c = run('c.js', [
  "var server = require('webserver').create(), out = [];",
  "server.listen(8198, function (rq, rs) {",
  "  rs.statusCode = 200; rs.setHeader('Content-Type', 'text/html');",
  "  if (rq.url === '/pop') rs.write('<title>pop</title><a id=x href=# onclick=\"window.close();return false\">x</a>');",
  "  else rs.write('<title>main</title><script>setTimeout(function () { window.open(\"/pop\", \"named\"); }, 100);</script>');",
  "  rs.close();",
  "});",
  "var page = require('webpage').create(), pop = null;",
  "page.onPageCreated = function (p) {",
  "  pop = p; out.push('created=' + (Object.prototype.toString.call(p) === '[object QtRuntimeObject]'));",
  "  p.onResourceRequested = function (r) { if (/\\/pop$/.test(r.url)) out.push('popreq=1'); };",
  "  p.onLoadFinished = function (st) {",
  "    out.push('popload=' + st + ':' + p.title + ':' + p.windowName);",
  "    p.onClosing = function () { out.push('closing=1'); };",
  "    p.evaluate(function () { document.getElementById('x').click(); });",
  "    out.push('after=' + p.evaluate(function () { return 1; }));",
  "    setTimeout(function () { out.push('later=' + p.evaluate(function () { return 2; })); console.log('OUT ' + out.join(';')); phantom.exit(0); }, 800);",
  "  };",
  "};",
  "page.open('http://localhost:8198/', function () {});",
]);
expect(c, 'created', 'true', 'onPageCreated gets a WebPage');
expect(c, 'popreq', '1', "the popup's own request reaches its onResourceRequested");
expect(c, 'popload', 'success:pop:named', 'popup load, title, windowName');
expect(c, 'closing', '1', 'onClosing for a popup that closed itself');
if (c.after !== '1' && c.after !== 'null') problems.push('call on a closing popup: after=' + c.after);
expect(c, 'later', 'null', 'call on a closed popup');

// D. smaller surfaces: page.event.modifier and a Ctrl/Alt keypress, customHeaders and open()
//    headers sent and reported under their names, webserver request.headers case, require() of a
//    .json module, a function evaluate argument, fs 'wb' bytes, resourceError 203 for a 404.
fs.writeFileSync(path.join(dir, 'm.json'), '{"ok": true}');
const d = run('d.js', [
  "var server = require('webserver').create(), out = [], fs = require('fs');",
  "server.listen(8199, function (rq, rs) {",
  "  if (rq.url === '/missing') { rs.statusCode = 404; rs.write('nope'); rs.close(); return; }",
  "  rs.statusCode = 200; rs.setHeader('Content-Type', 'text/plain');",
  "  rs.write([rq.headers['X-Probe'], rq.headers['Accept'], typeof rq.headers['User-Agent']].join('|')); rs.close();",
  "});",
  "var page = require('webpage').create(), reqh = '';",
  "var m = page.event.modifier; out.push('mods=' + [m.shift, m.ctrl, m.alt, m.meta].join(','));",
  "out.push('json=' + require('./m.json').ok);",
  "fs.write(" + JSON.stringify(path.join(dir, 'b.bin')) + ", '\\u00d8\\u00a5', 'wb'); out.push('wb=' + fs.size(" + JSON.stringify(path.join(dir, 'b.bin')) + "));",
  "page.onResourceRequested = function (r) { if (/\\/h$/.test(r.url)) reqh = r.headers.filter(function (h) { return h.name === 'X-Probe' || h.name === 'Accept' || h.name === 'User-Agent'; }).map(function (h) { return h.name + ':' + (h.name === 'User-Agent' ? 'ua' : h.value); }).join(','); };",
  "page.onResourceError = function (e) { if (/missing/.test(e.url)) out.push('err=' + e.errorCode + ':' + e.status); };",
  "page.customHeaders = { 'X-Probe': 'p' };",
  "page.openUrl('http://localhost:8199/h', { operation: 'GET', headers: { Accept: 'application/json' } }, {});",
  "page.onLoadFinished = function () {",
  "  page.onLoadFinished = null;",
  "  out.push('sent=' + page.plainText); out.push('reported=' + reqh);",
  "  out.push('fnarg=' + page.evaluate(function (f) { return typeof f + ':' + f(2); }, function (x) { return x * 21; }));",
  "  page.setContent('<input><script>var k = []; addEventListener(\"keypress\", function (e) { k.push(e.which + (e.ctrlKey ? \"c\" : \"\") + (e.altKey ? \"a\" : \"\")); });</script>', 'http://localhost:8199/');",
  "  page.evaluate(function () { document.querySelector('input').focus(); });",
  "  page.sendEvent('keypress', 'k'); page.sendEvent('keypress', 'k', null, null, m.ctrl | m.alt);",
  "  out.push('keys=' + page.evaluate(function () { return k.join(','); }));",
  "  page.open('http://localhost:8199/missing', function () { console.log('OUT ' + out.join(';')); phantom.exit(0); });",
  "};",
]);
expect(d, 'mods', '33554432,67108864,134217728,268435456', 'page.event.modifier');
expect(d, 'json', 'true', 'require() of a .json module');
expect(d, 'wb', '2', "fs.write 'wb' writes one byte per character");
expect(d, 'sent', 'p|application/json|string', 'customHeaders and open() headers on the wire, header-name case in request.headers');
expect(d, 'reported', 'User-Agent:ua,X-Probe:p,Accept:application/json', 'request headers reported to onResourceRequested');
expect(d, 'fnarg', 'function:42', 'function evaluate argument');
expect(d, 'keys', '107,107ca', 'keypress with Ctrl+Alt modifiers');
expect(d, 'err', '203:404', 'resourceError for a 404');

if (!process.env.GB_KEEP) fs.rmSync(dir, { recursive: true, force: true }); else console.log(dir);
if (problems.length) { console.log('CASPER R2 FAILED:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('CASPER R2 OK');
