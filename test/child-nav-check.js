// Gate driver (node), Session 14 verdict round (casperjs wait.js, navigation.js):
// 1. require('child_process').spawn (PhantomJS 2.1.1 surface: stdout/stderr 'data', 'exit' with the
//    code, kill; a signal-killed child exits with the signal number; pid 0 for a missing executable
//    and once the child has exited).
// 2. An evaluate that makes the page navigate (form submit, location change) returns only after the
//    page's onLoadStarted and onNavigationRequested have run, as in PhantomJS; a same-document
//    (hash) change is not held.
// Prints "CHILD NAV OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-child-nav-'));
const script = path.join(dir, 'check.js');
fs.writeFileSync(script, `
var cp = require('child_process'), bad = [];
function eq(what, got, want) { if (got !== want) bad.push(what + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function run(cmd, args, then, killWith) {
  var c = cp.spawn(cmd, args), out = '', err = '';
  c.stdout.on('data', function (d) { out += d; });
  c.stderr.on('data', function (d) { err += d; });
  c.on('exit', function (code) { then(c, code, out, err); });
  if (killWith) setTimeout(function () { c.kill(killWith); }, 200);
  return c;
}
eq('missing exe pid', cp.spawn('/nonexistent/gb-no-such-exe', []).pid, 0);
var steps = [
  function (next) { var c = run('/bin/echo', ['hi'], function (c, code, out) { eq('echo out', out, 'hi\\n'); eq('echo code', code, 0); eq('pid after exit', c.pid, 0); next(); }); if (!(c.pid > 0)) bad.push('echo pid ' + c.pid); },
  function (next) { run('/bin/sh', ['-c', 'echo e >&2; exit 3'], function (c, code, out, err) { eq('sh code', code, 3); eq('sh stderr', err, 'e\\n'); next(); }); },
  function (next) { run('/bin/sh', ['-c', 'sleep 30'], function (c, code) { eq('SIGTERM code', code, 15); next(); }, 'SIGTERM'); },
  function (next) { run('/bin/sh', ['-c', 'trap "" TERM; sleep 30'], function (c, code) { eq('SIGKILL code', code, 9); next(); }, 'SIGKILL'); },
  function (next) {
    var server = require('webserver').create();
    server.listen(8097, function (rq, rs) {
      rs.statusCode = 200; rs.setHeader('Content-Type', 'text/html');
      rs.write('<a id="a" href="/link">a</a><form action="/form" method="POST"><input type="submit"></form>'); rs.close();
    });
    var page = require('webpage').create(), started = 0, requested = [];
    page.onLoadStarted = function () { started++; };
    page.onNavigationRequested = function (url) { requested.push(url); };
    page.open('http://localhost:8097/', function () {
      started = 0; requested = [];
      page.evaluate(function () { document.querySelector('form').submit(); });
      eq('form submit: loadStarted before evaluate returns', started, 1);
      eq('form submit: navigationRequested before evaluate returns', requested.join(), 'http://localhost:8097/form');
      page.onLoadFinished = function () {
        page.onLoadFinished = null;
        started = 0; requested = [];
        page.evaluate(function () { window.location.href = '/link'; });
        eq('location: loadStarted before evaluate returns', started, 1);
        eq('location: navigationRequested before evaluate returns', requested.join(), 'http://localhost:8097/link');
        page.onLoadFinished = function () {
          page.onLoadFinished = null;
          var t = Date.now();
          page.evaluate(function () { location.hash = 'x'; });
          if (Date.now() - t > 500) bad.push('hash change held ' + (Date.now() - t) + ' ms');
          server.close(); next();
        };
      };
    });
  },
];
(function go(i) {
  if (i < steps.length) return steps[i](function () { setTimeout(function () { go(i + 1); }, 0); });
  console.log(bad.length ? 'BAD ' + bad.join(' | ') : 'ALL GOOD'); phantom.exit(bad.length ? 1 : 0);
})(0);
`);
const child = spawn('node', [SHIM, script], { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { out += d; });
const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
child.on('exit', (code) => {
  clearTimeout(timer);
  fs.rmSync(dir, { recursive: true, force: true });
  if (code === 0 && /ALL GOOD/.test(out)) { console.log('CHILD NAV OK'); process.exit(0); }
  console.log('child/nav check failed (rc=' + code + '): ' + out); process.exit(1);
});
