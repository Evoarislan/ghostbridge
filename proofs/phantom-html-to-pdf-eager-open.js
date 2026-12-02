// proofs/phantom-html-to-pdf-eager-open.js
// Optional preload (node -r) for the phantom-html-to-pdf suite check, used IN ADDITION to
// phantom-html-to-pdf-substitute.js. It is not a PhantomJS substitution and it does not
// touch the bridge. It restores the open timing that the member's suite was written for.
//
// The race (Session 13): the package returns `fs.createReadStream(output.pdf)` from its
// conversion callback, and test/test.js calls done() at once; the next test's beforeEach
// (rmDir) then deletes test/temp/*. Before Node 15, ReadStream's constructor queued the
// open() immediately, so the file was already open when rmDir ran. Node 15 and later start
// the open on process.nextTick, which runs after done() has returned into mocha. rmDir
// often wins, the stream emits an unhandled ENOENT, mocha 2.5 attributes it to the next
// test (or ends the run early, "Uncaught error outside test suite"), and the next test's
// own conversion has its input files deleted underneath it (a pool "Timeout"). This
// happens with no bridge involved: see members/phantom-html-to-pdf/evidence/s13-race-repro.txt.
//
// What this does: in the mocha process only, fs.createReadStream opens the file
// synchronously first and hands the fd to the real createReadStream. If the file does not
// exist, the real call runs unchanged and reports ENOENT as before. Nothing else changes.
// Usage (in addition to the substitute):
//   NODE_OPTIONS="-r <repo>/proofs/phantom-html-to-pdf-substitute.js -r <repo>/proofs/phantom-html-to-pdf-eager-open.js"
const fs = require('fs');

if (/(^|[\\/])_?mocha(\.js)?$/.test(process.argv[1] || '')) {
  const real = fs.createReadStream;
  fs.createReadStream = function (p, opts) {
    if (typeof p === 'string' && (!opts || typeof opts === 'string' || (opts.fd == null && opts.fs == null))) {
      let fd;
      try { fd = fs.openSync(p, (opts && opts.flags) || 'r'); } catch (e) { return real.apply(this, arguments); }
      return real.call(this, p, Object.assign({}, typeof opts === 'string' ? { encoding: opts } : opts, { fd }));
    }
    return real.apply(this, arguments);
  };
}
