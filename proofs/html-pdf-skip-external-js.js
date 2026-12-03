// proofs/html-pdf-skip-external-js.js
// Optional preload (node -r) for the html-pdf suite run, used IN ADDITION to
// html-pdf-substitute.js. It is a harness-level carve-out, not a bridge change and not a
// PhantomJS substitution. Member files are not edited.
//
// What it does: in any process that requires 'tape', the ONE test named
// 'load external js' (test/index.js) is registered with tape's test.skip instead of
// test. Every other test runs unchanged. The skip prints "# SKIP load external js" and
// the line "# HARNESS CARVE-OUT: ..." so it is visible in the output.
//
// Why: that test makes Chromium fetch https://code.jquery.com/jquery-2.1.4.min.js. The
// sandbox egress proxy answers Chromium's CONNECT with 403 policy_denied (curl gets 200),
// so the page's jQuery is undefined, html-pdf returns an error, and the test then reads
// pdf.filename on undefined, which crashes tape at test/index.js:194 and hides the rest of
// the suite. This is an environment limit, not a bridge failure. See
// members/html-pdf/evidence/s12-diagnostic-external-host-proxy.txt.
// Usage:
//   NODE_OPTIONS="-r <repo>/proofs/html-pdf-substitute.js -r <repo>/proofs/html-pdf-skip-external-js.js"
const Module = require('module');
const orig = Module._load;
const SKIP = 'load external js';
Module._load = function (req) {
  const m = orig.apply(this, arguments);
  if (req === 'tape' && typeof m === 'function' && !m.__gbCarveOut) {
    const w = function (name) {
      if (name === SKIP) {
        console.log('# HARNESS CARVE-OUT (proofs/html-pdf-skip-external-js.js): skipping "' + SKIP + '"');
        return m.skip.apply(this, arguments);
      }
      return m.apply(this, arguments);
    };
    Object.assign(w, m);
    w.__gbCarveOut = true;
    return w;
  }
  return m;
};
