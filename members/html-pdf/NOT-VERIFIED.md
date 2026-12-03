# html-pdf: NOT VERIFIED (Session 7)

## Session 12b update (2026-12-03): scoped verdict run, still NOT VERIFIED, rcpt-0005 NOT written

Run: the member's own `npm test` with the single test `load external js`
carved out at harness level by `proofs/html-pdf-skip-external-js.js` (a
`node -r` preload that registers that one tape test with `test.skip`; used
together with `proofs/html-pdf-substitute.js`). Member files are untouched.
The carve-out exists because the sandbox proxy denies Chromium's CONNECT to
code.jquery.com (403 policy_denied); that is an environment limit, not a
bridge failure. Load average was about 1.0 to 1.8 (near idle). Tree at
953969d plus evidence.

| Run | Pass | Fail | Skipped | Evidence |
| --- | --- | --- | --- | --- |
| Verdict run 1 | 44 | 2 | `load external js` | `evidence/s12b-final-run1.txt` |
| Verdict run 2 | 44 | 2 | `load external js` | `evidence/s12b-final-run2.txt` |

The two runs are identical in outcome. The two failures:
1. `window.callPhantom renders page`, "rendered in response to callPhantom"
   (lib/pdf.js:144). The warm conversion time exceeds the test's 2000 ms
   window on this machine even when idle; host Node startup per spawn is the cost.
2. `allows local file access with localUrlAccess=true`, "Renders a page 5
   pages as the content is present" (lib/pdf.js:52). PhantomJS flattens
   iframes into the printed page count; Chromium print has no equivalent, so
   the flattened page count cannot match. Open design call.

No receipt: the carve-out covered only the external-network test, and these
two are real remaining failures. Project gate on this tree:
`evidence/s12b-final-gate-log.txt` (ALL TESTS PASS, 56 PASS lines, 0 FAIL).
No bridge code changed.

## Session 12 update (2026-12-02): still NOT VERIFIED, no receipt

Method unchanged: `npm test` in the v3.0.1 checkout (bac0f69), dependencies
installed `--ignore-scripts`, `GB_PHANTOM_BINARY=<repo>/bin/phantomjs` with the
`proofs/html-pdf-substitute.js` preload. `examples/businesscard/businesscard.pdf`
was restored from git before every run (the runner does `git checkout --` on it
first); the verdict runs never reach that test. Checkout (24 tracked files) and
installed package (13 files) are byte-identical before and after
(`evidence/s12-*-sha256-before.txt` vs `-after.txt`).

| Run | Pass | Fail | Not run | How it ended |
| --- | --- | --- | --- | --- |
| Session 8 record | 39 | 1 | 9 | crash in test 11 (cookies) |
| Session 12 before (bridge at 6149e19) | 35 | 2 | 12 | crash at test/index.js:194, test 10 `load external js` |
| Session 12 after, run 1 | 35 | 2 | 12 | same |
| Session 12 after, run 2 | 35 | 2 | 12 | same, identical to run 1 |
| Diagnostic only, `load external js` skipped in memory | 44 | 2 | 3 skipped | completes, exit 1 |

`standard` passed in every run. Outputs: `evidence/s12-baseline-before.txt`,
`s12-npm-test-after-run1.txt`, `s12-npm-test-after-run2.txt`,
`s12-diagnostic-skip-external-js.txt`.

Fixed this session (shown by the diagnostic run and by gate checks 10d/10e):
- `load with cookies js`: 3 of 3 pass. Script-set cookies are stored in
  Chromium with SameSite=None; Secure through CDP `Network.setCookie`, and the
  jar reports what the script set.
- `allows local file access with localUrlAccess=true`: the file: iframe now
  loads (no "Not allowed to load local resource"; the PDF grows from 9072 to
  15854 bytes). The 5-page assertion still fails (blocker 3).

Remaining blockers:

1. **`load external js` crashes the suite (environment).** The page loads
   https://code.jquery.com/jquery-2.1.4.min.js. Chromium already uses the
   environment proxy, and the sandbox proxy answers its CONNECT with
   `403 {"error":"policy_denied"}`, while curl gets 200
   (`evidence/s12-diagnostic-external-host-proxy.txt`). The script then throws
   `jQuery is not defined`, html-pdf returns an error, and the test reads
   `pdf.filename` on undefined, which kills tape. This is not a bridge defect.
   It was not worked around: a relay or injected credentials would bypass the
   egress policy. Session 8 passed this test on 2026-11-21, so a verdict needs a
   machine where Chromium may reach code.jquery.com.
2. **`window.callPhantom renders page` (1000 < ms < 2000).** The trace
   (`evidence/s12-trace-suite-spawns.txt`) shows the warm scope already works
   the way the fix asked: every spawn in one suite run carries the tape pid,
   one warm instance serves all `--local-url-access=false` conversions
   (acquire 3-16 ms after the first), and only the first two concurrent
   spawns pay the cold start. The callPhantom conversion is warm and still
   takes 2552 ms (before) and 2456 ms (after). Warm conversions of
   callback.html measured 2177-2444 ms today, against 1292-1452 ms in
   Session 8. Session 8's bridge measured the same today (2252-2430 ms), so
   the machine is the difference, not the code. The time goes to two Node
   process startups and module loading under memory and IO pressure: about
   0.9-1.4 s from spawn to a ready host (`evidence/s12-conversion-timing.txt`).
   Daemon startup is not on this conversion's clock, so the decided remedy
   (overlap or pre-spawn the daemon) has nothing to act on. Getting under
   2 s here would need a pre-started host process that takes over stdio from
   the shim. That is an architecture change the spec does not cover. Logged
   as a question, not attempted.
3. **`allows local file access with localUrlAccess=true` expects 5 pages.**
   PhantomJS 2.1.1 enables frame flattening (`src/webpage.cpp:416`,
   `FrameFlatteningEnabled, true`), so its 400x100 iframe grows to the
   5-page document. Chromium has no frame flattening and prints the iframe
   inside its box: 1 page (`evidence/s12-diagnostic-localurlaccess-pagecount.txt`).
   Emulating flattening (resizing iframes to their content before render, or
   always) is a new design call, not one of the three decided fixes. Logged
   as a question, not attempted.

Session 8 text follows, left as written.

## Session 8 update (2026-11-21): still NOT VERIFIED, much closer

Same method as Session 7: `npm test` from the v3.0.1 checkout with the
`proofs/html-pdf-substitute.js` preload, member suite unmodified. Two runs,
identical. Outputs: `evidence/s8-npm-test-run1.txt`, `s8-npm-test-run2.txt`.

| Run | Pass | Fail | Not run | How it ended |
| --- | --- | --- | --- | --- |
| Session 7 record, after | 29 | 2 | 18 | crash in test 11 |
| Session 8 run 1 | 39 | 1 | 9 | crash in test 11 (`load with cookies js`), exit 1 |
| Session 8 run 2 | 39 | 1 | 9 | same |

(Not run = 49 planned minus pass minus fail. `standard` passed.)

Improved since Session 7: the per-page header test
(`allows different header and footer for first page`) now passes, and so do
the `load external css` and `load external js` tests, which were behind the
old crash.

Remaining blockers:

1. `window.callPhantom renders page`: "rendered in response to callPhantom"
   still fails (1000 ms < elapsed < 2000 ms). Warm conversions of
   test/callback.html measured now in a separate script: 2322, 1452, 1292,
   1298 ms (`evidence/s8-conversion-timing.txt`). The first, cold one is over
   the window; the suite hits it first. This is an inference from those
   timings, not a traced cause.
2. `load with cookies js` crashes the run: the iframe request arrives
   without a cookie (`req.headers.cookie` undefined, test/index.js:203). This
   is the SameSite=Lax cookie problem from root cause 3 above, unchanged.
   The rest of that test and every test after it (the two localUrlAccess
   tests and the businesscard example) never run. The localUrlAccess file:// iframe issue
   (root cause 4) is therefore still unverified.
3. Neither SameSite mapping nor file: iframe origin is a bug fix this
   session was allowed to make. Both need a design call.

Session 7 text follows, left as written.

This is not a RESURRECTED.md. html-pdf did not pass its gate, and no receipt
was written.

Package: `html-pdf` 3.0.1 (github.com/marcbachmann/node-html-pdf, archived,
MIT). The npm tarball ships no tests, so the suite ran from a checkout of tag
v3.0.1 (commit bac0f69), dependencies installed with `--ignore-scripts`
(phantomjs-prebuilt 2.1.16, `path` = null). The installed npm package was
hashed too. Suite: `npm test` = `standard && tape test/index.js
examples/*/test.js`. That is 17 tape tests (16 in test/index.js, 1 in
examples/businesscard/test.js) with 49 planned assertions. `test/` holds
6 files: index.js and 5 HTML fixtures. `standard` passed in every run.

Substitution is in memory only: `proofs/html-pdf-substitute.js` is a
`node -r` preload. It returns the real phantomjs-prebuilt module with
`path` set to `bin/phantomjs` when `GB_PHANTOM_BINARY` is set.

Reproduce (in the checkout):
`GB_PHANTOM_BINARY=<repo>/bin/phantomjs NODE_OPTIONS="-r <repo>/proofs/html-pdf-substitute.js" npm test`
(omit `GB_PHANTOM_BINARY` for the before run).

## Counts (assertions, from tape's own output, in `evidence/`)

| Run | Pass | Fail | Not run | How it ended |
| --- | --- | --- | --- | --- |
| Before: `path` = null | 6 | 0 | 43 | AssertionError "Failed to load PhantomJS module" in test 3, process crash |
| After run 1: `path` = shim | 29 | 2 | 18 | TypeError in test/index.js:166 (test 11), process crash |
| After run 2: `path` = shim | 29 | 2 | 18 | same as run 1 |

The two after runs are identical, so this is not a flake. Tests 12-17 never
run in a real `npm test`, because tape crashes at test 11.

`evidence/diagnostic-skip-two-tests.txt` is a diagnostic only, not a
verdict. It skips tests 11 and 14 in memory so the later tests can be
observed. With those skipped, tests 12, 13, 15 and 17 pass, and test 16
fails (root cause 4 below).

## Failing tests and root causes

1. **`window.callPhantom renders page`: "rendered in response to
   callPhantom"** asserts `1000 ms < elapsed < 2000 ms` for the whole
   conversion. The page calls `callPhantom` after 1000 ms. The render does
   happen in response: the PDF is written, and that assertion passes. The
   conversion is just too slow. Six sequential conversions of
   test/callback.html took 4226-5871 ms each. An empty script through
   the shim takes 2780-3187 ms (3 runs), and a bare Chromium launch takes
   about 1.4 s of that. Root cause: shim startup cost (Chromium launch plus
   the runtime page). Fixing it would need a warm browser kept across
   spawns, which is an architecture decision. Not attempted.
2. **`allows different header and footer for first page`.**
   test/multiple-pages.html has `pageHeader-first`, `pageHeader-3` and
   `pageHeader-last`, so the header differs per page in content, not just
   in the page number. Chromium's Page.printToPDF applies one header
   template to every page and can only vary the page number and page
   total. The bridge refuses loudly ("the callback output for page 2
   differs from page 1 ...") instead of printing a wrong header. The
   alternative is to print each page separately with its own template and
   merge the PDFs. That needs a PDF-merge dependency and a design call,
   so it is logged as an open question.
3. **`load with cookies js`** (seen only in the diagnostic run). The
   cookie that `page.cookies = [...]` sets is not sent on the iframe
   request from a `setContent(html, null)` page. Chromium treats a cookie
   with no SameSite attribute as Lax, and the about:blank top frame makes
   the iframe request cross-site. In
   `evidence/diagnostic-samesite-cookie.txt`, only `SameSite=None; Secure`
   cookies reach the iframe. PhantomJS has no SameSite concept. Mapping
   its cookies to Chromium (SameSite=None plus Secure, which changes the
   reported `secure` flag, or injecting Cookie headers by interception)
   is a design decision. Not attempted.
4. **`allows local file access with localUrlAccess=true`** (seen only in
   the diagnostic run). It expects 5 pages from a `file://` iframe inside
   a `setContent` page. Chromium refuses it ("Not allowed to load local
   resource") because the top document is not a file: origin. PhantomJS
   allowed it with `--local-url-access=true`. A fix would mean serving
   setContent documents from a file: origin or proxying file: subframes, a
   design change. Not attempted.

## What does work (assertions that pass after)

toFile, toBuffer (with the `%PDF` header check), toStream, directory,
renderDelay, the invalid phantomPath ENOENT path, and custom width/height
plus footer (`allows custom page and footer options`). The PDFs the suite
wrote are real files: `%PDF-1.4` header and `%%EOF` trailer. simple.pdf
and callback.pdf have an A4 MediaBox `[0 0 595.92 841.92]`. custom.pdf
(3in x 7in) has MediaBox `[0 0 216 504]`, which is exactly 3 x 72 by
7 x 72 pt.

Bridge work done for this member, kept from the killed first run and gated
by `test/pdf-paper-check.js`: paperSize width/height/border, header/footer
`phantom.callback(fn)` run per page (static output or output that varies
only by page number and total becomes a Chromium template), template
stylesheets inlined from the sheets the page loaded, and a
`page.cookies = [...]` setter.

## Package integrity

The checkout's 24 tracked files and the installed npm package's 13 files
are byte-identical before and after (`evidence/*-sha256-before.txt` vs
`*-after.txt`). The suite's businesscard test overwrites the tracked
`examples/businesscard/businesscard.pdf` with its own output. It was
restored from git before each run. In the verdict runs that test is never
reached.

## Note for the write-up

html-pdf's npm deprecation message says to migrate to puppeteer. A
migration pointer is not a drop-in: html-pdf's API died with the pointer.
