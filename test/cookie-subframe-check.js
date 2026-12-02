// Gate driver (node): cookies a script sets reach the page's subframe requests, as in PhantomJS
// (Session 12, html-pdf `load with cookies js`).
// A script sets cookies through page.cookies = [...], phantom.addCookie and page.addCookie
// for a setContent() page whose iframe is served from http://localhost (a cross-site
// request from the about:blank top frame). The server must see all three cookies, and the
// jar the script reads back (page.cookies, phantom.cookies) must report `secure` as the
// script set it, although Chromium stores the cookies as SameSite=None; Secure.
// Prints "COOKIE SUBFRAME OK" and exits 0, else prints why and exits 1.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const seen = [];
const server = http.createServer((req, res) => {
  if (/favicon/.test(req.url)) { res.statusCode = 204; return res.end(); }
  seen.push(req.headers.cookie || '');
  res.setHeader('content-type', 'text/html');
  res.end('<p>frame</p>');
});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-cookie-'));
  const script = path.join(dir, 'cookies.js');
  fs.writeFileSync(script, `
var page = require('webpage').create();
var port = require('system').args[1];
page.cookies = [{ name: 'A', value: '1', domain: 'localhost', path: '/' }];
phantom.addCookie({ name: 'B', value: '2', domain: 'localhost', path: '/' });
page.addCookie({ name: 'C', value: '3', domain: 'localhost', path: '/' });
phantom.addCookie({ name: 'S', value: 's', domain: 'example.com', path: '/', secure: true });
phantom.addCookie({ name: 'P', value: 'p', domain: 'example.com', path: '/', secure: false });
page.setContent('<iframe src="http://localhost:' + port + '/f"></iframe>', null);
var jar = {};
page.cookies.concat(phantom.cookies).forEach(function (c) { jar[c.name] = c.secure; });
console.log('JAR ' + JSON.stringify(jar));
phantom.exit(0);`);
  const c = spawn(path.join(__dirname, '..', 'bin', 'phantomjs'), [script, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const timer = setTimeout(() => c.kill('SIGKILL'), 60000);
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('close', (rc) => {
    clearTimeout(timer);
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
    let bad = '';
    if (rc !== 0) bad += 'rc=' + rc + ' ' + err + '; ';
    const m = /JAR (.*)/.exec(out);
    const jar = m ? JSON.parse(m[1]) : null;
    const want = { A: false, B: false, C: false, S: true, P: false };
    if (!jar || JSON.stringify(Object.keys(want).map((k) => jar[k])) !== JSON.stringify(Object.keys(want).map((k) => want[k]))) {
      bad += 'jar secure flags ' + JSON.stringify(jar) + ' want ' + JSON.stringify(want) + '; ';
    }
    // The iframe request carries all three script-set cookies (the example.com ones stay off it).
    const hasAll = (s, names) => names.every((n) => new RegExp('(^|; )' + n + '=').test(s));
    if (!seen.some((s) => hasAll(s, ['A', 'B', 'C']) && !/(^|; )[SP]=/.test(s))) bad += 'iframe request did not carry exactly A, B, C (saw ' + JSON.stringify(seen) + '); ';
    if (bad) { console.error('COOKIE SUBFRAME FAIL: ' + bad); process.exit(1); }
    console.log('COOKIE SUBFRAME OK');
  });
});
