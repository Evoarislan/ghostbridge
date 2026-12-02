// Gate driver (node): a cookie added with no domain is visible to the file: page the script opens
// (Session 13, phantom-html-to-pdf `include user defined cookies in http requests`).
// phantom-html-to-pdf calls page.addCookie({ name, value, path }) before page.open('file:///...')
// and asserts document.cookie in that page. Chromium keeps no cookies for file: URLs, so the
// bridge serves domain-less cookies to file: documents itself. Checks: both cookies in order in
// document.cookie, a later open sees a cookie added in between and not a cleared one, a
// document's own document.cookie writes are readable, an http page is not given the cookies, and
// phantom.cookies lists the domain-less cookies until they are cleared.
// Prints "FILE COOKIE OK" and exits 0, else prints why and exits 1.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const server = http.createServer((req, res) => {
  if (/favicon/.test(req.url)) { res.statusCode = 204; return res.end(); }
  res.setHeader('content-type', 'text/html');
  res.end('<script>console.log("HTTP=" + document.cookie)</script>');
});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-filecookie-'));
  const html = path.join(dir, 'page.html');
  fs.writeFileSync(html, '<script>document.cookie = "own=3; path=/"; console.log("DOC=" + document.cookie)</script>');
  const script = path.join(dir, 'cookies.js');
  fs.writeFileSync(script, `
var page = require('webpage').create();
var system = require('system');
var url = 'file://' + system.args[1], port = system.args[2];
var seen = [];
page.onConsoleMessage = function (m) { seen.push(m); };
console.log('ADD ' + page.addCookie({ name: 'test-cookie1', value: 'test-value1', path: '/' }) + ' ' + page.addCookie({ name: 'test-cookie2', value: 'test-value2', path: '/' }));
page.open(url, function () {
  console.log('OPEN1 ' + seen.join('|'));
  seen = [];
  page.addCookie({ name: 'late', value: 'x', path: '/' });
  console.log('JAR ' + phantom.cookies.map(function (c) { return c.name; }).join(','));
  page.open(url, function () {
    console.log('OPEN2 ' + seen.join('|'));
    seen = [];
    page.clearCookies();
    console.log('JAR2 ' + phantom.cookies.length);
    page.open(url, function () {
      console.log('OPEN3 ' + seen.join('|'));
      seen = [];
      page.addCookie({ name: 'h', value: '1', path: '/' });
      page.open('http://127.0.0.1:' + port + '/', function () {
        console.log('OPEN4 ' + seen.join('|'));
        phantom.exit(0);
      });
    });
  });
});`);
  const c = spawn(path.join(__dirname, '..', 'bin', 'phantomjs'), [script, html, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const timer = setTimeout(() => c.kill('SIGKILL'), 60000);
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('close', (rc) => {
    clearTimeout(timer);
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    const line = (k) => { const m = new RegExp('^' + k + ' (.*)$', 'm').exec(out); return m ? m[1] : null; };
    const want = {
      ADD: 'true true',
      OPEN1: 'DOC=test-cookie1=test-value1; test-cookie2=test-value2; own=3',
      JAR: 'test-cookie1,test-cookie2,late',
      OPEN2: 'DOC=test-cookie1=test-value1; test-cookie2=test-value2; late=x; own=3',
      JAR2: '0',
      OPEN3: 'DOC=',
      OPEN4: 'HTTP=',
    };
    let bad = rc !== 0 ? 'rc=' + rc + ' ' + err + '; ' : '';
    for (const k of Object.keys(want)) if (line(k) !== want[k]) bad += k + ' got ' + JSON.stringify(line(k)) + ' want ' + JSON.stringify(want[k]) + '; ';
    if (bad) { console.error('FILE COOKIE FAIL: ' + bad); process.exit(1); }
    console.log('FILE COOKIE OK');
  });
});
