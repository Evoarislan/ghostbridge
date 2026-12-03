// gb-child.js
//
// Host side of PhantomJS's `child_process` module (Session 14, verdict round), spawn only.
// The process lives here in Node; its output and exit reach the runtime as events for
// pageId 'proc' (window.__gbProc), the same host-to-runtime path the webserver uses.
//
// Ops (sync channel, op 'proc'):
//   spawn {id, cmd, args}  -> pid (0 when the executable could not be started)
//   kill  {id, signal}     -> true
//
// PhantomJS 2.1.1 (QProcess) reports a signal-killed child's exit code as the signal
// number (SIGTERM 15, SIGKILL 9); CasperJS's wait.js asserts those values.

const cp = require('child_process');
const os = require('os');

function createChildHost(ctx, deliver) {
  const procs = new Map(); // id -> ChildProcess

  function spawn(p) {
    const id = p.id;
    let child;
    try {
      child = cp.spawn(String(p.cmd), (p.args || []).map(String), { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch { return 0; }
    child.on('error', () => {}); // ENOENT etc.: no pid, no exit event (PhantomJS: pid 0)
    child.stdin.on('error', () => {});
    if (!child.pid) return 0;
    procs.set(id, child);
    let chain = Promise.resolve(); // events reach the runtime in order
    const send = (type, arg) => { chain = chain.then(() => deliver('proc', type, arg)).catch(() => {}); return chain; };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => send('stdout', { id, data: d }));
    child.stderr.on('data', (d) => send('stderr', { id, data: d }));
    let closed = false;
    const closedP = new Promise((r) => child.on('close', () => { closed = true; r(); }));
    child.on('exit', async (code, signal) => {
      // Output first: wait for the pipes to drain, but not for a grandchild that still holds them.
      // A signal-killed child is reported at once (its elapsed time is asserted by wait.js).
      if (!closed && !signal) await Promise.race([closedP, new Promise((r) => setTimeout(r, 100))]);
      procs.delete(id);
      const exitCode = code != null ? code : (os.constants.signals[signal] || null);
      send('exit', { id, code: exitCode });
    });
    return child.pid;
  }

  function kill(p) {
    const child = procs.get(p.id);
    if (!child) return true;
    try { child.kill(p.signal || 'SIGTERM'); } catch {}
    return true;
  }

  async function call(payload) {
    const p = payload || {};
    if (p.fn === 'spawn') return spawn(p);
    if (p.fn === 'kill') return kill(p);
    throw new Error('unknown proc op ' + p.fn);
  }

  function closeAll() {
    for (const child of procs.values()) { try { child.kill('SIGKILL'); } catch {} }
    procs.clear();
  }

  return { call, closeAll };
}

module.exports = { createChildHost };
