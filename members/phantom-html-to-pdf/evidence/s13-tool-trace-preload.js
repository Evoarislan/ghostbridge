// scratch trace preload (not part of the repo): logs process lifecycle across shim/host/daemon/chromium
const fs = require('fs'), cp = require('child_process');
const LOG = process.env.GB_TRACE_LOG || '/home/hatch/gbtmp/s13/trace.log';
const t0 = Date.now();
const argv = process.argv.slice(1).map((a) => require('path').basename(a)).join(' ').slice(0, 60);
const role = /--daemon/.test(process.argv.join(' ')) ? 'daemon' : /gb-host/.test(process.argv[1] || '') ? 'host' : /phantomjs$/.test(process.argv[1] || '') ? 'shim' : /mocha/.test(process.argv[1] || '') ? 'mocha' : 'node:' + argv.slice(0, 20);
const tag = role + '/' + process.pid;
const log = (m) => { try { fs.appendFileSync(LOG, `${new Date().toISOString().slice(11, 23)} ${tag} ${m}\n`); } catch {} };
log('start ppid=' + process.ppid + ' rss=' + Math.round(process.memoryUsage().rss / 1e6) + 'MB args=' + process.argv.slice(2).join(' ').slice(0, 100));
const origExit = process.exit;
process.exit = function (c) { log('process.exit(' + c + ') from ' + (new Error().stack.split('\n').slice(2, 5).map((s) => s.trim().replace(/\(.*\//, '(')).join(' < '))); return origExit.apply(this, arguments); };
process.on('exit', (c) => log('exit code=' + c));
const ok = cp.ChildProcess.prototype.kill;
cp.ChildProcess.prototype.kill = function (s) { log('kill(' + (s || 'SIGTERM') + ') pid=' + this.pid + ' by ' + (new Error().stack.split('\n').slice(2, 4).map((s) => s.trim().replace(/\(.*\//, '(')).join(' < '))); return ok.apply(this, arguments); };
const os = cp.spawn;
cp.spawn = function (cmd, a) {
  const c = os.apply(this, arguments);
  const args = Array.isArray(a) ? a.join(' ').slice(0, 80) : '';
  log('spawn ' + require('path').basename(cmd) + ' ' + args + ' => ' + c.pid);
  c.on('exit', (code, sig) => log('child ' + c.pid + ' (' + require('path').basename(cmd) + ') exited code=' + code + ' signal=' + sig));
  return c;
};
// wrap warm.acquire/lease and puppeteer.connect to time them
const Module = require('module'); const oload = Module._load;
Module._load = function (req, parent) {
  const m = oload.apply(this, arguments);
  if (/gb-warm(\.js)?$/.test(req) && m && !m.__t) {
    m.__t = 1;
    for (const f of ['acquire', 'lease']) { const o = m[f]; m[f] = async function () { const s = Date.now(); log(f + ' begin'); try { const r = await o.apply(this, arguments); log(f + ' ok ' + (Date.now() - s) + 'ms'); return r; } catch (e) { log(f + ' FAIL ' + (Date.now() - s) + 'ms ' + e.message); throw e; } }; }
  }
  if (req === 'puppeteer-core' && m && m.connect && !m.__t) {
    m.__t = 1; const o = m.connect; m.connect = async function () { const s = Date.now(); log('connect begin'); try { const r = await o.apply(this, arguments); log('connect ok ' + (Date.now() - s) + 'ms'); return r; } catch (e) { log('connect FAIL ' + e.message); throw e; } };
  }
  return m;
};
// log ReadStream open races (member test race: createReadStream opens lazily, next beforeEach rmDir deletes the file)
if (role.startsWith('mocha') || role.startsWith('node:_mocha')) {
  const ocrs = fs.createReadStream;
  fs.createReadStream = function (p) { const s = ocrs.apply(this, arguments); const b = require('path').basename(String(p)).slice(0, 8); log('createReadStream ' + b); s.on('open', () => log('rs open ' + b)); return s; };
  const ou = fs.unlinkSync; fs.unlinkSync = function (p) { log('unlinkSync ' + require('path').basename(String(p)).slice(0, 8)); return ou.apply(this, arguments); };
}

process.on('uncaughtException', (e) => log('UNCAUGHT ' + (e && e.code) + ' ' + String(e && e.message).slice(0, 100)));
