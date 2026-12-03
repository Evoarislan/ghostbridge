// gb-fs.js
//
// Host-side implementation of the PhantomJS `fs` module. The runtime page
// has no filesystem of its own: every fs call in gb-runtime is a blocking
// sync-channel round trip (op 'fs') that lands here.
//
// Relative paths resolve against `base`, which starts as the process working
// directory (real PhantomJS semantics) and changes only via
// changeWorkingDirectory. workingDirectory always reports `base`, so it and
// the actual resolution base agree. page.render output uses the same base.
// phantom.injectJs is the exception: it searches the script's library path
// first (script-relative), then `base`.
//
// Streams: 'r'/'rb' read, 'w'/'wb' truncate+write, 'a'/'ab' append. Text
// modes are UTF-8; a binary mode ('b' in the mode, also for fs.read/fs.write)
// maps one string character to one byte (Latin-1), as PhantomJS does, so a
// binary string (CasperJS download(), base64decode) is written byte for byte.
// Opening a missing file for read throws.

const fs = require('fs');
const path = require('path');

function createFsHost() {
  let base = process.cwd();
  const streams = new Map();
  let nextStream = 1;

  const abs = (p) => path.resolve(base, String(p));
  const test = (fn) => { try { return !!fn(); } catch { return false; } };
  const access = (p, mode) => test(() => (fs.accessSync(abs(p), mode), true));
  const modeOf = (m) => String((m && typeof m === 'object' ? m.mode : m) || '');
  const encOf = (m) => (modeOf(m).indexOf('b') >= 0 ? 'latin1' : 'utf8');

  function rmTree(p) {
    fs.rmSync(p, { recursive: true, force: true });
  }

  const ops = {
    read: (p, mode) => fs.readFileSync(abs(p), encOf(mode)),
    write: (p, content, mode) => {
      const m = modeOf(mode) || 'w';
      const flag = m[0] === 'a' ? 'a' : 'w';
      fs.writeFileSync(abs(p), Buffer.from(String(content), encOf(m)), { flag });
    },
    exists: (p) => test(() => (fs.statSync(abs(p)), true)),
    isFile: (p) => test(() => fs.statSync(abs(p)).isFile()),
    isDirectory: (p) => test(() => fs.statSync(abs(p)).isDirectory()),
    isLink: (p) => test(() => fs.lstatSync(abs(p)).isSymbolicLink()),
    isReadable: (p) => access(p, fs.constants.R_OK),
    isWritable: (p) => access(p, fs.constants.W_OK),
    isExecutable: (p) => access(p, fs.constants.X_OK),
    list: (p) => ['.', '..'].concat(fs.readdirSync(abs(p)).sort()),
    remove: (p) => fs.unlinkSync(abs(p)),
    removeDirectory: (p) => fs.rmdirSync(abs(p)),
    removeTree: (p) => rmTree(abs(p)),
    makeDirectory: (p) => test(() => (fs.mkdirSync(abs(p)), true)),
    makeTree: (p) => test(() => (fs.mkdirSync(abs(p), { recursive: true }), true)),
    copy: (a, b) => fs.copyFileSync(abs(a), abs(b)),
    move: (a, b) => {
      try { fs.renameSync(abs(a), abs(b)); } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        fs.copyFileSync(abs(a), abs(b));
        fs.unlinkSync(abs(a));
      }
    },
    touch: (p) => {
      const f = abs(p);
      const now = new Date();
      try { fs.utimesSync(f, now, now); } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        fs.closeSync(fs.openSync(f, 'a'));
      }
    },
    size: (p) => fs.statSync(abs(p)).size,
    lastModified: (p) => fs.statSync(abs(p)).mtime.toISOString(),
    absolute: (p) => abs(p),
    // Kinds of the entries of directory d as statSync would report them ('f' file, 'd' directory,
    // 'o' other, 'x' broken symlink), for the runtime's per-turn stat cache (gb-runtime.js).
    // Returns { dirs: [{ dir, kinds }, ...] }: the nearest existing ancestor of d (d itself when it
    // exists), then each of its ancestors up to '/', so one call also answers for sibling and
    // parent lookups (CasperJS's require walks node_modules up the tree). An ancestor that cannot
    // be listed (unreadable, not searchable, over 1000 entries) is left out; null when the first
    // one cannot be listed: the runtime then asks per path.
    dirKinds: (d) => {
      const list = (dir) => {
        try {
          const ents = fs.readdirSync(dir, { withFileTypes: true });
          fs.accessSync(dir, fs.constants.X_OK);
          if (ents.length > 1000) return null;
          const kinds = Object.create(null);
          for (const e of ents) {
            if (e.isFile()) kinds[e.name] = 'f';
            else if (e.isDirectory()) kinds[e.name] = 'd';
            else if (e.isSymbolicLink()) {
              try { const st = fs.statSync(path.join(dir, e.name)); kinds[e.name] = st.isFile() ? 'f' : st.isDirectory() ? 'd' : 'o'; } catch { kinds[e.name] = 'x'; }
            } else kinds[e.name] = 'o';
          }
          return { dir, kinds };
        } catch (e) {
          return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? 'absent' : null;
        }
      };
      let dir = abs(d);
      let first;
      for (;;) {
        first = list(dir);
        if (first !== 'absent') break;
        const up = path.dirname(dir);
        if (up === dir) return null;
        dir = up;
      }
      if (!first) return null;
      const dirs = [first];
      for (let up = path.dirname(dir); up !== dir; dir = up, up = path.dirname(dir)) {
        const l = list(up);
        if (l && l !== 'absent') dirs.push(l);
      }
      return { dirs };
    },
    workingDirectory: () => base,
    changeWorkingDirectory: (p) => {
      const d = abs(p);
      if (!test(() => fs.statSync(d).isDirectory())) return false;
      base = d;
      return true;
    },

    // ---- streams (state lives in the host) ----
    open: (p, mode) => {
      const m = String(mode || 'r');
      const kind = m[0];
      if (kind !== 'r' && kind !== 'w' && kind !== 'a') throw new Error('fs.open: unsupported mode ' + m);
      const f = abs(p);
      const s = { kind, path: f, pos: 0, enc: encOf(m) };
      if (kind === 'r') {
        s.content = fs.readFileSync(f, s.enc); // throws if missing
      } else {
        s.fd = fs.openSync(f, kind === 'w' ? 'w' : 'a');
      }
      const id = nextStream++;
      streams.set(id, s);
      return id;
    },
  };

  function stream(id) {
    const s = streams.get(id);
    if (!s) throw new Error('fs stream: closed or unknown stream');
    return s;
  }
  const sops = {
    read: (id, n) => {
      const s = stream(id);
      if (s.kind !== 'r') throw new Error('fs stream: not opened for reading');
      const end = n == null ? s.content.length : s.pos + n;
      const out = s.content.slice(s.pos, end);
      s.pos += out.length;
      return out;
    },
    readLine: (id) => {
      const s = stream(id);
      if (s.kind !== 'r') throw new Error('fs stream: not opened for reading');
      if (s.pos >= s.content.length) return '';
      let i = s.content.indexOf('\n', s.pos);
      let line;
      if (i === -1) { line = s.content.slice(s.pos); s.pos = s.content.length; }
      else { line = s.content.slice(s.pos, i); s.pos = i + 1; }
      return line.replace(/\r$/, '');
    },
    write: (id, data) => {
      const s = stream(id);
      if (s.kind === 'r') throw new Error('fs stream: not opened for writing');
      const buf = Buffer.from(String(data), s.enc);
      if (s.kind === 'a') fs.writeSync(s.fd, buf);
      else { fs.writeSync(s.fd, buf, 0, buf.length, s.pos); s.pos += buf.length; }
    },
    writeLine: (id, data) => sops.write(id, String(data) + '\n'),
    seek: (id, pos) => {
      const s = stream(id);
      s.pos = Math.max(0, pos | 0);
    },
    atEnd: (id) => {
      const s = stream(id);
      return s.kind === 'r' ? s.pos >= s.content.length : true;
    },
    close: (id) => {
      const s = streams.get(id);
      if (!s) return;
      if (s.fd != null) fs.closeSync(s.fd);
      streams.delete(id);
    },
  };

  return {
    call(fn, args) {
      args = args || [];
      if (fn === 'stream') {
        const [sfn, id, ...rest] = args;
        if (!Object.prototype.hasOwnProperty.call(sops, sfn)) throw new Error('fs stream: unknown op ' + sfn);
        return sops[sfn](id, ...rest);
      }
      if (!Object.prototype.hasOwnProperty.call(ops, fn)) throw new Error('fs: unknown op ' + fn);
      return ops[fn](...args);
    },
    // Used by phantom.injectJs: libraryPath (script dir) first, then the working directory.
    findInjectable(p, libraryPath) {
      const name = String(p);
      const cands = path.isAbsolute(name)
        ? [name]
        : (libraryPath || []).map((d) => path.resolve(d, name)).concat([path.resolve(base, name)]);
      for (const c of cands) {
        if (test(() => fs.statSync(c).isFile())) return { filename: c, source: fs.readFileSync(c, 'utf8') };
      }
      return null;
    },
  };
}

module.exports = { createFsHost };
