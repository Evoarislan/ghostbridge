// Gate driver (node): PhantomJS's child_process module, spawn only (gb-child.js, Session 14 verdict round).
// Checks stdout/stderr 'data' events, exit code via 'exit', pid 0 after exit, pid 0 for a missing
// executable, kill() reporting signal numbers (15) as the exit code, and that a script exits cleanly.
// Prints "CHILD PROCESS OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-child-check-'));
const script = path.join(dir, 'check.js');
fs.writeFileSync(script, `
var cp = require('child_process'), bad = [];
function eq(w, g, x) { if (g !== x) bad.push(w + ': got ' + JSON.stringify(g) + ', want ' + JSON.stringify(x)); }
var out = '', err = '', code = null, pidAtStart;
var c = cp.spawn('/bin/sh', ['-c', 'echo hello; echo oops >&2; exit 3']);
pidAtStart = c.pid;
c.stdout.on('data', function (d) { out += d; });
c.stderr.on('data', function (d) { err += d; });
c.on('exit', function (n) { code = n; });
var miss = cp.spawn('/nonexistent/gb-nope', []);
eq('missing pid', miss.pid, 0);
var k = cp.spawn('/bin/sleep', ['30']), kcode = null;
k.on('exit', function (n) { kcode = n; });
setTimeout(function () { k.kill(); }, 200);
var t0 = Date.now();
var iv = setInterval(function () {
  if ((code !== null && kcode !== null) || Date.now() - t0 > 8000) {
    clearInterval(iv);
    eq('pid at start > 0', pidAtStart > 0, true);
    eq('stdout', out, 'hello\\n'); eq('stderr', err, 'oops\\n'); eq('exit code', code, 3);
    eq('pid after exit', c.pid, 0); eq('kill exit code', kcode, 15);
    console.log(bad.length ? 'BAD ' + bad.join(' | ') : 'CHILD OK');
    phantom.exit(bad.length ? 1 : 0);
  }
}, 50);
`);
const r = spawnSync(SHIM, [script], { encoding: 'utf8', timeout: 30000 });
fs.rmSync(dir, { recursive: true, force: true });
if (r.status === 0 && /CHILD OK/.test(r.stdout)) { console.log('CHILD PROCESS OK'); process.exit(0); }
console.log('child_process check failed (rc=' + r.status + '): ' + r.stdout + r.stderr);
process.exit(1);
