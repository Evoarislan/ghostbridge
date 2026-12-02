// Gate driver (node): file: subframes of a setContent() page (Session 12, html-pdf
// `allows local file access with localUrlAccess=true`).
// 1. --local-url-access=true (the default): a setContent page whose html has a file://
//    iframe loads that iframe (its document text is readable from the frame).
// 2. --local-url-access=false: the same html stays on the plain setContent path (about:blank
//    document; Chromium refuses the file: iframe, as PhantomJS did with the flag off).
// 3. Plain setContent html (no file: reference) keeps the about:blank document.
// 4. The temp files behind (1) are gone after the run (no gb-content-* dir left).
// Prints "LOCAL URL ACCESS OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function runShim(args) {
  return new Promise((res) => {
    const c = spawn(path.join(__dirname, '..', 'bin', 'phantomjs'), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => c.kill('SIGKILL'), 60000);
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (rc) => { clearTimeout(t); res({ rc, out, err }); });
  });
}
const contentDirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('gb-content-')).sort();

(async () => {
  const before = contentDirs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-lua-'));
  const inner = path.join(dir, 'inner.html');
  fs.writeFileSync(inner, '<p id="x">LOCAL-INNER-OK</p>');
  const script = path.join(dir, 'lua.js');
  fs.writeFileSync(script, `
var page = require('webpage').create(), a = require('system').args;
page.setContent(a[1] === 'plain' ? '<p>plain</p>' : '<iframe src="file://' + a[2] + '"></iframe>', null);
var r = { url: page.evaluate(function () { return location.href; }) };
if (a[1] === 'iframe') { page.switchToFrame(0); r.inner = page.evaluate(function () { return document.body ? document.body.innerText : ''; }); page.switchToMainFrame(); }
console.log('RESULT ' + JSON.stringify(r));
phantom.exit(0);`);
  let bad = '';
  const parse = (r) => { const m = /RESULT (.*)/.exec(r.out); return m ? JSON.parse(m[1]) : { rc: r.rc, err: r.err.slice(0, 300) }; };
  const on = parse(await runShim([script, 'iframe', inner]));
  if (on.inner !== 'LOCAL-INNER-OK') bad += 'local-url-access=true: iframe content ' + JSON.stringify(on) + '; ';
  const off = parse(await runShim(['--local-url-access=false', script, 'off', inner]));
  if (off.url !== 'about:blank') bad += 'local-url-access=false: ' + JSON.stringify(off) + '; ';
  const plain = parse(await runShim([script, 'plain', inner]));
  if (plain.url !== 'about:blank') bad += 'plain setContent url ' + JSON.stringify(plain) + '; ';
  fs.rmSync(dir, { recursive: true, force: true });
  const left = contentDirs().filter((n) => !before.includes(n));
  if (left.length) bad += 'temp dirs left behind: ' + left.join(', ') + '; ';
  if (bad) { console.error('LOCAL URL ACCESS FAIL: ' + bad); process.exit(1); }
  console.log('LOCAL URL ACCESS OK');
})();
