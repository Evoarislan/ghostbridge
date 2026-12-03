# Session 12b result: html-pdf scoped verdict run

Verdict: NOT VERIFIED. No receipt. rcpt-0005 was not written
(receipts/bridge-core.jsonl unchanged; `grep -c rcpt-0005` returns 0).

## Verdict runs
The member's own `npm test`, two runs back to back at near-idle load
(1.0 to 1.8), with one test carved out.

| Run | Pass | Fail | Skipped |
| --- | --- | --- | --- |
| 1 (`members/html-pdf/evidence/s12b-final-run1.txt`) | 44 | 2 | `load external js` |
| 2 (`members/html-pdf/evidence/s12b-final-run2.txt`) | 44 | 2 | `load external js` |

Identical outcome. Failures:
1. "rendered in response to callPhantom" (window.callPhantom renders page,
   lib/pdf.js:144): warm conversion time exceeds the 2000 ms test window on this
   machine even at idle; host Node startup per spawn is the cost.
2. "Renders a page 5 pages as the content is present" (localUrlAccess=true,
   lib/pdf.js:52): needs PhantomJS frame flattening; Chromium print has no
   equivalent, so the page count cannot match. Open design call.

## Carve-out mechanism
`proofs/html-pdf-skip-external-js.js`, a `node -r` preload (used with
`proofs/html-pdf-substitute.js`). It wraps `require('tape')` so the one test
named `load external js` is registered with `test.skip` and prints a
`# HARNESS CARVE-OUT` line. All other tests run unchanged. Member files are
untouched. Reason: that test makes Chromium fetch code.jquery.com, and the
sandbox proxy returns 403 policy_denied to Chromium's CONNECT, which crashes
the suite at test/index.js:194. Environment limit, not a bridge failure.

## Receipt
None. The carve-out covered only the external test, and two real failures
remain, so the brief's rule is no receipt. No scope text was written.

## Gate
`.kiro/hooks/scripts/run-tests.sh` on the final tree: ALL TESTS PASS
(56 PASS lines, 0 FAIL; `members/html-pdf/evidence/s12b-final-gate-log.txt`),
including "examples md5 unchanged". No bridge code changed this session.

## Not re-run in the docs phase
The suite and gate were not re-run while writing these docs; the numbers above
come from the evidence files listed. No regression spot-checks were run.
