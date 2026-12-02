# GhostBridge: Session 12 Result

- Member 4, html-pdf 3.0.1: **NOT VERIFIED**. No receipt written (rcpt-0005 held).
- Receipt chain unchanged: 4 records, head `638eeeac...a1143`
  (`node proofs/receipt.js verify receipts/bridge-core.jsonl`: chain OK).
- Code commit: `388d908` "Session 12 (code): ...". Docs commit follows it.
- Push to origin/main failed: `fatal: could not read Username for 'https://github.com'`
  (no credentials in this sandbox). Both commits are local only.

The verdict could not pass on this machine for a reason outside the bridge.
The suite's `load external js` test needs Chromium to fetch
https://code.jquery.com. The sandbox proxy refuses Chromium (403
policy_denied), and the resulting error crashes tape at test/index.js:194,
so 12 assertions never run. Two more assertions still fail for bridge reasons
that need design calls the spec does not cover (callPhantom timing, frame
flattening). Two of the three decided fixes landed and work in the suite.

## Relaunch note

This is attempt 2. Attempt 1 changed no bridge files and made no commits
(`git status` showed only untracked prompt files and `.gate-probe.out` at
start). From its scratch (`/home/hatch/gbtmp/s12`) I reused `run.sh`,
`diagrun.sh`, `skip-many.js` and the hash lists. The hash lists were checked
again: they match Session 7's lists and the tree as it is now. Its
`baseline.txt` was discarded and the baseline was re-run.

## Method

`npm test` (= `standard && tape test/index.js examples/*/test.js`, 17 tests,
49 planned assertions) in the v3.0.1 checkout at
`/home/hatch/gbtmp/s7/html-pdf-repo` (bac0f69), with
`GB_PHANTOM_BINARY=<repo>/bin/phantomjs` and
`NODE_OPTIONS=-r <repo>/proofs/html-pdf-substitute.js`. Before each run the
runner restores `examples/businesscard/businesscard.pdf` from git and records
`git status` (empty every time). Member files were never edited. Checkout,
24 tracked files, and installed package, 13 files: byte-identical before and
after (`members/html-pdf/evidence/s12-*-sha256-{before,after}.txt`).

## Numbers

| Run | Pass | Fail | Not run | End |
| --- | --- | --- | --- | --- |
| Session 8 record | 39 | 1 | 9 | crash in test 11 (cookies) |
| Before (bridge at 6149e19) | 35 | 2 | 12 | crash at test/index.js:194 (test 10, external jQuery) |
| After run 1 | 35 | 2 | 12 | same |
| After run 2 | 35 | 2 | 12 | same, identical to run 1 |
| Diagnostic: `load external js` skipped in memory (not a verdict) | 44 | 2 | 3 skipped | completes |

`standard` passed in every run. Failing in the diagnostic run:
`rendered in response to callPhantom` and
`Renders a page 5 pages as the content is present`.

## External host (`load external js`)

Re-run first, as asked. The baseline failed the same way attempt 1 saw:
`ReferenceError: jQuery is not defined`, then the TypeError crash. Cause
(`evidence/s12-diagnostic-external-host-proxy.txt`):
- Chromium already takes its proxy from the environment. The net-log shows
  `PROXY hatch-egress-proxy:3128` with no flag. Adding `--proxy-server`
  changes nothing.
- The proxy answers Chromium's CONNECT with
  `403 {"detail":"The proxy did not authorize this connection.","error":"policy_denied"}`.
  It is a 403, not a 407, so Chromium is never asked for credentials.
- curl gets 200 through the same proxy. Node fetch got 200 at the start of
  the session and hung about 45 minutes later.

So there is nothing for the bridge to "honor". The environment denies this
client. I did not route Chromium through a local relay or inject the proxy
credentials, because either one would bypass the egress policy. The test
stays in the verdict runs as it is. Session 8 passed it on 2026-11-21, so a
verdict needs a machine where Chromium may reach code.jquery.com.

## Fix 1: cookies (landed)

Failure addressed: `load with cookies js`, `req.headers.cookie` undefined at
test/index.js:203.

Mechanism: CDP `Network.setCookie` with explicit `sameSite: 'None'` and
`secure: true`, in `cookieOp` `add` (`gb-page.js`). That one path serves
`page.cookies = [...]`, `phantom.addCookie` and `page.addCookie`. A per-run
shadow map keeps the `secure` flag the script set, and `page.cookies` and
`phantom.cookies` report that flag rather than Chromium's. Chromium sends a
Secure cookie over plain http to `localhost` and loopback (potentially
trustworthy origins), so the first mechanism worked for the suite's
`http://localhost:<port>` iframe. The interception fallback was not needed.

Deviation from the spec, stated plainly: the mapping is applied only to
loopback domains (`localhost`, `*.localhost`, `127.x.x.x`, `::1`) and to
cookies the script already marked secure. For any other domain, adding Secure
would stop Chromium sending the cookie on http pages at all, which is a
worse break than the SameSite one. Such cookies are stored as before. The
open gap: a non-secure cookie for a public http host is still Lax in a
cross-site subframe.

Proof:
- `test/cookie-subframe-check.js`, gate step 10d. Before (bridge files at
  HEAD): `iframe request did not carry exactly A, B, C (saw [""])`. After:
  `COOKIE SUBFRAME OK`, with the jar reporting `secure` false/true as set.
  Output in `evidence/s12-gate-checks-cookie-lua-before-after.txt`.
- In the suite (diagnostic run): `load with cookies js` 3 of 3 pass.

## Fix 2: warm timing (traced; no code change)

Trace: a preload logging spawns, `warm.acquire`/`lease` and
`puppeteer.connect` in every process of one suite run, before and after
(`evidence/s12-trace-suite-spawns.txt`). Plus an instrumented scratch copy
of the host that timestamps each phase of a warm conversion
(`evidence/s12-conversion-timing.txt`).

Answers to the questions asked:
- **Warm scope pid:** the shim passes `process.ppid`, which is the tape
  process. Every traced spawn carried the same `--gb-warm-scope=<tape pid>`:
  10 spawns before, 14 after.
- **Sharing:** yes. One warm instance serves all
  `--local-url-access=false` conversions. After the first, `warm.acquire`
  takes 3-16 ms. The cold start (acquire about 1.0-1.2 s) falls only on the
  first two concurrent spawns (tests 3 and 4). The callPhantom conversion is
  the 6th spawn and is warm.
- **Where the time goes in a warm conversion:** host ready 0.9-1.4 s after
  html-pdf spawns the shim. That is two Node startups plus module loading;
  the host process alone takes 638-972 ms to finish its requires, against
  174 ms for the same require in an idle shell. Then lease plus connect
  about 0.1 s, setContent about 0.15 s, the page's own 1 s wait, and render
  plus stream about 0.15-0.25 s.

Before/after:
- In the suite, the callPhantom conversion took 2552 ms before and 2456 ms
  after.
- Standalone callback.html conversions, warm: 2177-2444 ms before and
  2177-2440 ms after.
- Session 8's bridge (`git archive d18bd75`), run today: 2252-2430 ms, where
  Session 8 itself measured 1292-1452 ms.
- Empty-script warm repeat spawns: median 751 ms today, 627 ms in Session 8.

Machine state during these measurements: MemAvailable about 1.1 GB of
7.9 GB, 380 MB swap in use, /proc/pressure/io "full" avg300 7-8%.

Conclusion: the scoping already does what the fix asked. Daemon startup is
not on the callPhantom conversion's clock, so overlapping or pre-spawning
the daemon has nothing to act on. I changed nothing.

Two scratch-only variants were measured and not landed, because neither
reaches the window today:
- Shim requires the host in-process (saves one Node startup): 2041-2316 ms.
- `NODE_COMPILE_CACHE`: 40-100 ms per spawn.

Open design question: a pre-started host process per warm scope that takes
over the shim's stdio, args, env and cwd would remove most of the 0.9-1.4 s.
It touches exit codes, signals, EPIPE and console drain, all of which have
gate checks. Not attempted under the surgeon rule.

## Fix 3: local URL access (landed; the test still fails, see flattening)

Failure addressed: "Not allowed to load local resource" for a file: iframe
in a `setContent(html, null)` page.

Changes:
- `gb-page.js` `setContent`: when `--local-url-access` is on and the html
  references a `file:` URL, the html is written to a per-run temp directory
  (`$TMPDIR/gb-content-*`) and the page goes to its file: URL.
- `gb-host.js` `closeBrowser`: removes that directory, with a process `exit`
  hook as backstop. A SIGKILLed host would leave it behind.
- `gb-chromium.js`: launches with `--allow-file-access-from-files` when
  local-url-access is on.
- `gb-warm.js`: `warmKey` now includes local-url-access, so such runs get
  their own warm instance. In the trace, the suite's localUrlAccess=true run
  starts a second daemon.

Deviation from the spec, stated plainly: GhostBridge's default is
local-url-access on (the PhantomJS default), so "every setContent when it is
on" would have changed nearly every script's setContent: about:blank becomes
a file: document, which changes location, document.cookie and storage. To
keep default setContent behavior unchanged, the temp-file path is taken only
when the html references a `file:` URL. That is the only case where the
about:blank origin refuses a load that PhantomJS made. The launch flag does
apply to every local-url-access run; it matches QtWebKit's
LocalContentCanAccessFileUrls.

Proof:
- `test/local-url-access-check.js`, gate step 10e. It checks that the file:
  iframe content is readable when on, that the off case keeps about:blank,
  that plain html keeps about:blank, and that no temp dir is left. Before:
  fail (a navigation timeout). After: `LOCAL URL ACCESS OK`.
- In the suite (diagnostic run): no error. The PDF grows from 9072 bytes
  (off) to 15854 bytes (on), but stays 1 page against the asserted 5. `does
  not allow localUrlAccess by default` still passes.

New blocker found: PhantomJS 2.1.1 `src/webpage.cpp:416` sets
`FrameFlatteningEnabled` true. Its 400x100 iframe therefore grows to the
5-page document. Chromium has no frame flattening, and a pure-Chromium check
gives 1 page with or without the flag
(`evidence/s12-diagnostic-localurlaccess-pagecount.txt`). Emulating
flattening is a new design call, not one of the three decided items.
Logged, not attempted.

## Gate and regressions

- Gate `bash .kiro/hooks/scripts/run-tests.sh` on the final code: exit 0,
  ALL TESTS PASS, 54 `PASS:` lines (52 before plus 10d and 10e).
  Log: `evidence/s12-gate-log.txt`.
- Examples md5 before and after: loadspeed `dec3a8a0...`, rasterize
  `e28e65e9...`, injectme `a7308703...`, unchanged (also gate step 10).
- phantom (`node proofs/phantom-suite-check.js <checkout> --per-file`): 63
  passed, 0 failed, 12 skipped, 0 files aborted. Same as rcpt-0002
  (`evidence/s12-regression-phantom-suite-check.txt`).
- node-webshot (`node proofs/node-webshot-suite-check.js <checkout>`,
  ImageMagick wrappers from Session 9 on PATH): 18 passing, 10 failing. The
  failing set is the same as Session 9's after-run1, test by test, all 10
  being the external-host tests (`evidence/s12-regression-node-webshot-suite-check.txt`).
  The suite's `test/test.png` artifact was deleted afterwards, as in
  Session 9.

## Observations (pre-existing, not fixed, out of scope)

- An iframe on `127.0.0.1` inside a setContent page deadlocks the run
  (runtime navigation timeout after 30 s). Probable cause: it is the same
  site as the runtime page, so it shares the runtime page's renderer, which
  is blocked in a sync XHR. Seen with the HEAD bridge too.
- `switchToFrame(0)` followed by `evaluate` on an iframe whose load was
  refused blocks the script until the same timeout.
- `page.url` and `page.framesCount` are not implemented in the runtime.
- Two `puppeteer_dev_chrome_profile-*` directories were left in /tmp at the
  times of my scratch cold-host repros that ended in `ghostbridge: fatal`. The
  likely cause is that the fatal exit path does not close a cold-launched
  Chromium; I did not confirm it. Both directories were removed.

## Not done, and why

- No receipt: the verdict (two clean runs with all 49 assertions passing) did
  not happen.
- No RESURRECTED.md; NOT-VERIFIED.md updated instead.
- The callPhantom timing and frame flattening are logged as design
  questions.
- The external test needs a machine where Chromium may reach code.jquery.com.

## Evidence (members/html-pdf/evidence/)

`s12-baseline-before.txt`, `s12-npm-test-after-run1.txt`,
`s12-npm-test-after-run2.txt`, `s12-diagnostic-skip-external-js.txt`,
`s12-diagnostic-external-host-proxy.txt`,
`s12-diagnostic-localurlaccess-pagecount.txt`, `s12-trace-suite-spawns.txt`,
`s12-conversion-timing.txt`, `s12-gate-checks-cookie-lua-before-after.txt`,
`s12-gate-log.txt`, `s12-regression-phantom-suite-check.txt`,
`s12-regression-node-webshot-suite-check.txt`,
`s12-checkout-sha256-{before,after}.txt`,
`s12-npm-package-sha256-{before,after}.txt`.
