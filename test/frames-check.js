// Gate driver (node, not a PhantomJS script): the PhantomJS webpage frame surface (Session 14, casperjs).
//   A. childFramesCount/childFramesName/frameName/currentFrameName on the main page and in a
//      switched frame; switchToFrame(name|index), switchToParentFrame, switchToMainFrame;
//      evaluate, frameContent and framePlainText run in the switched frame; switching to an
//      unknown frame returns false and leaves the current frame alone.
//   B. onNavigationRequested may call page.switchToMainFrame() for a navigation the page starts
//      itself (CasperJS modules/casper.js:3006); the next evaluate works, the new page loads.
//   C. a document that never navigates sees no change: its scripts run once, after onInitialized.
// Prints "FRAMES OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-frames-'));
const w = (name, lines) => { const p = path.join(dir, name); fs.writeFileSync(p, lines.join('\n')); return p; };
const url = (n) => JSON.stringify('file://' + path.join(dir, n));

w('main.html', ['<html><body>MAINTEXT<iframe name="fa" src="fa.html"></iframe><iframe name="fb" src="fb.html"></iframe></body></html>']);
w('fa.html', ['<html><body>FATEXT<iframe name="inner" src="inner.html"></iframe></body></html>']);
w('fb.html', ['<html><body>FBTEXT</body></html>']);
w('inner.html', ['<html><body>INNERTEXT</body></html>']);
w('p1.html', ['<html><body>one<script>window.RUNS = (window.RUNS || 0) + 1; window.SAW = window.INIT_MARK || "no";</script></body></html>']);
w('p2.html', ['<html><body>two</body></html>']);

const a = w('a.js', [
  "var page = require('webpage').create(), out = [];",
  "function log(k, v) { out.push(k + '=' + v); }",
  "page.open(" + url('main.html') + ", function () {",
  "  setTimeout(function () {",
  "    log('count', page.childFramesCount()); log('names', page.childFramesName().join('|'));",
  "    log('cur0', JSON.stringify(page.currentFrameName)); log('fn0', JSON.stringify(page.frameName));",
  "    log('sw', page.switchToFrame('fa')); log('cur1', page.currentFrameName); log('fn1', page.frameName);",
  "    log('kids', page.childFramesName().join('|'));",
  "    log('txt', page.evaluate(function () { return document.body.textContent; }));",
  "    log('plain', page.framePlainText.replace(/\\s+/g, ''));",
  "    log('content', /FATEXT/.test(page.frameContent));",
  "    log('swin', page.switchToFrame(0)); log('cur2', page.currentFrameName);",
  "    log('txt2', page.evaluate(function () { return document.body.textContent; }));",
  "    log('par', page.switchToParentFrame()); log('cur3', page.currentFrameName);",
  "    log('bad', page.switchToFrame('nope')); log('cur4', page.currentFrameName);",
  "    page.switchToMainFrame(); log('swi1', page.switchToFrame(1)); log('txt3', page.evaluate(function () { return document.body.textContent; }));",
  "    page.switchToMainFrame(); log('txt4', page.evaluate(function () { return document.body.firstChild.textContent; }));",
  "    console.log('OUT ' + out.join(';')); phantom.exit(0);",
  "  }, 500);",
  "});",
]);
const b = w('b.js', [
  "var page = require('webpage').create(), seen = [];",
  "page.onNavigationRequested = function (u, type, willNav, main) { seen.push('nav'); page.switchToMainFrame(); };",
  "page.onLoadFinished = function () { seen.push('fin'); };",
  "page.open(" + url('p1.html') + ", function () {",
  "  page.evaluate(function () { document.location = 'p2.html'; });",
  "  setTimeout(function () {",
  "    console.log('NAV ' + seen.join(',') + ' ' + page.evaluate(function () { return document.body.textContent; }));",
  "    phantom.exit(0);",
  "  }, 2500);",
  "});",
]);
const c = w('c.js', [
  "var page = require('webpage').create();",
  "page.onInitialized = function () { page.evaluate(function () { window.INIT_MARK = 'set'; }); };",
  "page.open(" + url('p1.html') + ", function () {",
  "  console.log('RUN ' + page.evaluate(function () { return window.RUNS + ':' + window.SAW; }));",
  "  phantom.exit(0);",
  "});",
]);

const run = (script) => spawnSync(SHIM, [script], { encoding: 'utf8', timeout: 60000, cwd: dir });
const problems = [];
try {
  let r = run(a);
  const o = (r.stdout.match(/OUT (.*)/) || [])[1] || '';
  const exp = ['count=2', 'names=fa|fb', 'cur0=""', 'fn0=""', 'sw=true', 'cur1=fa', 'fn1=fa', 'kids=inner', 'txt=FATEXT', 'plain=FATEXT',
    'content=true', 'swin=true', 'cur2=inner', 'txt2=INNERTEXT', 'par=true', 'cur3=fa', 'bad=false', 'cur4=fa', 'swi1=true', 'txt3=FBTEXT', 'txt4=MAINTEXT'];
  if (r.status !== 0 || o !== exp.join(';')) problems.push('A: rc=' + r.status + ' out=' + JSON.stringify(o || r.stdout + r.stderr));
  r = run(b);
  if (r.status !== 0 || !/NAV .*nav.*fin.* two\n/.test(r.stdout)) problems.push('B: rc=' + r.status + ' out=' + JSON.stringify(r.stdout + r.stderr));
  if (/not available inside/.test(r.stdout + r.stderr)) problems.push('B: frame switch refused: ' + JSON.stringify(r.stdout + r.stderr));
  r = run(c);
  if (r.status !== 0 || !/RUN 1:set/.test(r.stdout)) problems.push('C: rc=' + r.status + ' out=' + JSON.stringify(r.stdout + r.stderr));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
if (problems.length) { console.log('FRAMES FAILED\n' + problems.join('\n')); process.exit(1); }
console.log('FRAMES OK');
