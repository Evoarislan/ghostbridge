// Gate driver (node): fs.absolute/workingDirectory run in the runtime and fs.isFile/exists/isDirectory
// are answered from per-turn directory listings (Session 14 R4, casper multiplepopups.js). A stale
// answer would be a correctness bug, so this checks: answers equal path.resolve/statSync for plain
// files, directories, symlinks (file, dir, broken), paths below a file or a missing directory, and
// '/'; answers follow this script's own changes within one turn; a file created by another process
// while the script busy-waits in one turn is seen; the working directory follows
// changeWorkingDirectory. Prints "STAT CACHE OK" and exits 0, else prints why and exits 1.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SHIM = path.join(__dirname, '..', 'bin', 'phantomjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-stat-cache-'));
const outer = path.join(dir, 'outer');
const lateFile = path.join(dir, 'late.txt');
fs.mkdirSync(path.join(outer, 'sub'), { recursive: true });
fs.writeFileSync(path.join(outer, 'f.txt'), 'x');
fs.symlinkSync('f.txt', path.join(outer, 'lnk-file'));
fs.symlinkSync('sub', path.join(outer, 'lnk-dir'));
fs.symlinkSync('nowhere', path.join(outer, 'lnk-broken'));
fs.writeFileSync(path.join(outer, '__proto__'), 'p');
const script = path.join(dir, 'check.js');
fs.writeFileSync(script, `
var fs = require('fs'), bad = [];
function eq(what, got, want) { if (got !== want) bad.push(what + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
var O = ${JSON.stringify(outer)};
fs.changeWorkingDirectory(O);
eq('cwd', fs.workingDirectory, O);
eq('abs rel', fs.absolute('a/../b/./c//d'), O + '/b/c/d');
eq('abs up', fs.absolute('../x'), ${JSON.stringify(dir)} + '/x');
eq('abs root', fs.absolute('/..'), '/');
eq('abs null', fs.absolute(null), O + '/null');
eq('abs empty', fs.absolute(''), O);
[['f.txt', 1, 1, 0], ['sub', 0, 1, 1], ['lnk-file', 1, 1, 0], ['lnk-dir', 0, 1, 1], ['lnk-broken', 0, 0, 0],
 ['nope', 0, 0, 0], ['f.txt/x', 0, 0, 0], ['nodir/a/b', 0, 0, 0], ['sub/../f.txt', 1, 1, 0], ['__proto__', 1, 1, 0],
 ['constructor', 0, 0, 0], ['/', 0, 1, 1], ['/nonexistent-gb/x', 0, 0, 0]].forEach(function (c) {
  eq('isFile ' + c[0], fs.isFile(c[0]), !!c[1]);
  eq('exists ' + c[0], fs.exists(c[0]), !!c[2]);
  eq('isDirectory ' + c[0], fs.isDirectory(c[0]), !!c[3]);
});
// the script's own changes inside one turn
eq('new before', fs.exists('n.txt'), false);
fs.write('n.txt', 'a');
eq('new after write', fs.isFile('n.txt'), true);
fs.remove('n.txt');
eq('new after remove', fs.exists('n.txt'), false);
eq('mk before', fs.isDirectory('d1/d2'), false);
fs.makeTree('d1/d2');
eq('mk after', fs.isDirectory('d1/d2'), true);
fs.removeTree('d1');
eq('mk removed', fs.exists('d1'), false);
var st = fs.open('s.txt', 'w'); eq('stream before', fs.exists('s.txt'), true); st.close(); fs.remove('s.txt');
eq('removed again', fs.exists('s.txt'), false);
// working directory change moves relative lookups
fs.changeWorkingDirectory('sub');
eq('cwd sub', fs.workingDirectory, O + '/sub');
eq('rel after cd', fs.exists('f.txt'), false);
eq('rel up after cd', fs.isFile('../f.txt'), true);
fs.changeWorkingDirectory(O);
// a file another process creates while this turn busy-waits must be seen within the turn
console.log('READY');
var end = Date.now() + 5000, seen = false;
while (Date.now() < end) { if (fs.exists(${JSON.stringify(lateFile)})) { seen = true; break; } }
eq('busy-wait sees external file', seen, true);
// and across turns
setTimeout(function () {
  eq('next turn removed', fs.exists(${JSON.stringify(lateFile)}), false);
  console.log(bad.length ? 'BAD ' + bad.join(' | ') : 'ALL GOOD'); phantom.exit(bad.length ? 1 : 0);
}, 1000);
`);
const child = spawn('node', [SHIM, script], { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', (d) => {
  out += d;
  if (/READY/.test(out) && !fs.existsSync(lateFile)) {
    setTimeout(() => { fs.writeFileSync(lateFile, 'late'); setTimeout(() => fs.unlinkSync(lateFile), 600); }, 300);
  }
});
child.stderr.on('data', (d) => { out += d; });
const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
child.on('exit', (code) => {
  clearTimeout(timer);
  fs.rmSync(dir, { recursive: true, force: true });
  if (code === 0 && /ALL GOOD/.test(out)) { console.log('STAT CACHE OK'); process.exit(0); }
  console.log('stat cache check failed (rc=' + code + '): ' + out); process.exit(1);
});
