// Gate driver (node): the default page User-Agent presents as PhantomJS 2.1.1 (Session 14 R3 item 4).
// Checks phantom.defaultPageSettings.userAgent, page.settings.userAgent, navigator.userAgent and the
// header a server receives; then a script-set UA must replace it everywhere.
// Prints "DEFAULT UA OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync } = require('child_process');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const WANT = 'Mozilla/5.0 (Unknown; Linux x86_64) AppleWebKit/538.1 (KHTML, like Gecko) PhantomJS/2.1.1 Safari/538.1';
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

(async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-default-ua-'));
  const script = path.join(dir, 'ua.js');
  fs.writeFileSync(script, [
    "var server = require('webserver').create(), seen = null;",
    `server.listen(${port}, function (q, r) { seen = q.headers['User-Agent']; r.statusCode = 200; r.write('<p>x</p>'); r.close(); });`,
    "var page = require('webpage').create(), out = {};",
    "out.phantomDefault = phantom.defaultPageSettings.userAgent;",
    "out.pageSetting = page.settings.userAgent;",
    `page.open('http://127.0.0.1:${port}/', function () {`,
    "  out.wire = seen; out.nav = page.evaluate(function () { return navigator.userAgent; });",
    "  page.settings.userAgent = 'custom/1';",
    `  page.open('http://127.0.0.1:${port}/b', function () {`,
    "    out.customWire = seen; out.customNav = page.evaluate(function () { return navigator.userAgent; });",
    "    console.log('RESULT ' + JSON.stringify(out)); phantom.exit(0);",
    "  });",
    "});",
  ].join('\n'));
  let bad = null;
  try {
    const r = spawnSync(SHIM, [script], { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { GB_WARM: '0' }) });
    const m = /RESULT (.*)/.exec(r.stdout || '');
    if (!m) bad = 'no result (rc=' + r.status + '): ' + r.stdout + r.stderr;
    else {
      const o = JSON.parse(m[1]);
      for (const k of ['phantomDefault', 'pageSetting', 'wire', 'nav']) if (o[k] !== WANT) bad = bad || k + ' = ' + o[k];
      for (const k of ['customWire', 'customNav']) if (o[k] !== 'custom/1') bad = bad || k + ' = ' + o[k];
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  if (bad) { console.log(bad); process.exit(1); }
  console.log('DEFAULT UA OK');
})();
