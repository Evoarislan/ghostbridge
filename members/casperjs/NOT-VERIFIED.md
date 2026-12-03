# casperjs 1.1.4: NOT VERIFIED (Session 11, 2026-11-25; Rounds 1-4 and verdict round, Session 14)

**Verdict round (Session 14), current state.** Two identical full 67-file runs on bridge `4171c4b` (`SHELL=/bin/bash`
exported; evidence `evidence/s14-v2/`, `s14-v3/`): 67 files, 1242 executed, 1236 passed, 6 failed, 0 dubious, 0
timeouts, both runs. 64 files are fully green, including navigation.js (8/8) and multiplepopups.js. Remaining:
- `tests/suites/casper/onerror.js`, 1 assertion: JavaScriptCore wording ("Can't find variable: plop") against
  Chromium's ("plop is not defined"). Documented engine difference (orchestrator carve-out).
- `tests/suites/http_status.js`, 3 assertions (resource.status for 101, 102, 118): Chromium exposes no observable
  status for these responses (`s14-r3-1xx-chromium-observation.txt`). Documented engine difference (carve-out).
- `tests/suites/casper/wait.js`, 2 assertions, same in both runs, NOT carved out, so no receipt:
  `waitFor() can not run a last test function after timeout`, and `shell script to trap TERM signal run and killed
  in more than 1500ms and in less than or equal to 1800ms` (1820 ms and 1856 ms). The `child_process` module now
  exists (`gb-child.js`) and every other waitForExec assertion passes; these two are timing margins (50 ms poll
  steps, loaded machine). Not a missing module any more. Flaky when run alone (3 runs: two failures of the TERM
  timing, one pass). No obvious small bridge fix found; the one fix attempt for this target was used.
- 34-file CLI chunk: NOT RUN (`tests/clitests/runtests.py` is Python 2 member tooling, dies on Python 3.12).
See `SESSION-14-RESULT.md`, "Verdict round". The older notes below are history.

**Round 4 (Session 14) update.** Rows marked "(Round 4)" show runs on `f473de1` (`SESSION-14-RESULT.md`, Round 4
section; evidence `evidence/s14-r4-*`). multiplepopups.js is fixed: the bridge now answers CasperJS's fs lookups
with far fewer sync calls (1622 down to 37 per run), and no assertion failed in 20 runs. wait.js is a stable 16/17:
its timing assertions no longer fail. The waitForExec() failure is not a bridge environment fault: the harness does
not export SHELL. With SHELL set, the step needs a `child_process` module the bridge lacks (open question).
navigation.js is 7/8, 7/8, 8/8. Only the files named in the brief were re-run. Still NOT VERIFIED, no receipt.

**Round 3 (Session 14) update.** Rows marked "(Round 3)" show the final Round 3 run on `cea3608`
(`SESSION-14-RESULT.md`, Round 3 section; evidence `evidence/s14-r3-*`). The two Round 2 timeouts are fixed:
wait.js completes (16/17, 15/17) and http_status.js is 154/157. agent.js passes with the PhantomJS 2.1.1 default
UA (orchestrator decision). popup.js and viewport.js had intermittent failures that were already present on
`c854c43`; both are fixed and passed every repeated run. multiplepopups.js still fails in most runs (timing race,
not fixed). Only the 12 files named in the brief were re-run. Still NOT VERIFIED, no receipt.

**Round 2 (Session 14) update.** Rows marked "(Round 2)" show the latest Round 2 result on the code named
(`SESSION-14-RESULT.md`, Round 2 section; evidence `evidence/s14-r2-*`). HEAD is `eec76d6`. A 67-file run on HEAD
(`evidence/s14-r2-all1/`) was cut off by a VM restart after 59 files: 53 green, 3 with failures, 3 timed out.
Two Round 2 regressions are open. `wait.js` and `http_status.js` time out on HEAD with `chromium disconnected
unexpectedly`; both completed earlier in the round (bisect in `evidence/s14-r2-bisect-*`). Still NOT VERIFIED,
no receipt. The verdict needs two identical full 67-file runs.

**Round 1 (Session 14) update.** The navigation hang and the frames API were fixed
(`SESSION-14-RESULT.md`). Rows marked "(Round 1)" in the table below show the Session 14 re-run of that file
on the final bridge code (`evidence/s14-final2/`, `s14-final3/`); the "After 1" column keeps the Session 11
number, and every other row and the blocker list below are the Session 11 record, not re-run. Still NOT VERIFIED:
no full 67-file run was made, no receipt. Round 1 subset: 0 of the former 11 timeouts remain; formfill, location,
reload, xpath, open and frames are green; click, navigation, pagerequest, urls, wait and http_status now complete
with residual failures. The blocker list at the bottom gains the Round 1 residuals in `SESSION-14-RESULT.md`.

CasperJS's own test suite is not green under the GhostBridge shim, so Proof of
Life has not passed. No receipt is written (rcpt-0005 held). Counts below come
from the command output saved under `evidence/`.

Package: `casperjs` 1.1.4 (npm, May 2017), github.com/casperjs/casperjs
(archived, last commit Apr 2020). License: MIT per the repo LICENSE (the npm
license field is blank). Obtained with `npm pack`; 295 published files were
hashed before and after all runs and are byte-identical
(`evidence/package-md5-before.txt`, `package-md5-after.txt`).

## Scope of the run

The tarball has **162** files under `tests/` (`find tests -type f`; the brief
and the queue said 163). `evidence/tests-inventory.txt` lists every one by
name with its role and result: 67 SUITE, 34 CLI, 55 FIXTURE, 6 NOT-COLLECTED
(162 total). The 67 suite files were run one file per chunk (`casperjs
selftest <file>`, 180 s limit each, `evidence/run-chunks.sh`), in the runner's
own order. Nothing was silently left out; what did not run is named below.

## Unit suites (67 files), after the shim: two full runs

| | After run 1 | After run 2 | Before (no binary) |
|---|---|---|---|
| Files with a summary | 56 | 56 | 0 |
| Files green (0 failed, 0 dubious) | 36 | 36 | 0 |
| Files with failures | 19 | 19 | not run (67 no-summary) |
| Files dubious only | 1 (resources.js) | 1 | |
| Files timed out (180 s, no summary) | 11 | 11 | |
| Assertions executed / pass / fail / dubious | 695 / 651 / 44 / 1 | 695 / 651 / 44 / 1 | |
| Wall time | 2825 s | 2821 s | 9 s, 6 s |

The two after runs agree file by file (same status and counts for all 67
files; only the elapsed seconds differ). The assertion totals cover only the
56 files that printed a summary; the 11 timed-out files contribute no counts.
Evidence: `evidence/after-run1.txt`, `after-run2.txt`, `before-run1.txt`,
`before-run2.txt`.

**Bridge state of the after runs.** Both full after runs started after the
last edit to `gb-page.js` and `gb-host.js` (file times 22:15 on Nov 24; the
runs ended 23:05 and 23:52 and ran about 47 minutes each), and `gb-runtime.js`
last changed at 11:36. So both include the page-initiated `loadFinished` fix.
The earlier partial run (`evidence/dead-run-after-partial.txt`, stopped at
`steps.js`) predates it and is not used for any count. No chunk was re-run in
this close-out: the fix is in every counted run. `md5sum` of the three files
on the closing tree: gb-page.js `0189885b6a5e3ed2f084304117cf38fc`, gb-host.js
`f47318d822f9846e547e431797f131f7`, gb-runtime.js
`83df9ac59baa327bf8a4e19b3efaf392`.

## CLI chunk (34 files, 42 test methods): NOT RUN

`tests/clitests/runtests.py` cannot start. Both after runs
(`evidence/cli-after-run1.txt`, `cli-after-run2.txt`) die the same way:

```
File ".../tests/clitests/runtests.py", line 59, in <module>   ENGINE = getEngine(ENGINE_EXEC)
File ".../runtests.py", line 47, in getEngine
    parts = re.match('^[^0-9]*([0-9]+)\.([0-9]+)\.([^\s])', version)
TypeError: cannot use a string pattern on a bytes-like object
```

The cause is in CasperJS's own test tooling: `runtests.py` is Python 2 code
(`subprocess.check_output` returns bytes on Python 3.12, and line 47 matches a
str pattern against it). It runs before any test. It does touch the bridge in
one limited way: line 46 runs `phantomjs --version`, and the shim answered it
(the failure is the line after). Before the shim the same file fails one line
earlier with `FileNotFoundError: 'phantomjs'` (`evidence/cli-before.txt`).
Classification: member tooling, not a bridge gap. Because the CLI chunk did
not run, **none of the 42 CLI methods has a result**. Running it would need a
Python 2 interpreter or a change to `runtests.py`; the member's files are not
modified here.

## Failures, per file

Reasons are read from the logs and the member's test source. Only the
timeout cause is backed by a minimal repro; the others are the observed
symptom, not individually root-caused. No failure is an egress failure (no
`ERR_NAME_NOT_RESOLVED` or similar in any after log). Passing files are
listed too.

| File | After 1 | After 2 (rows marked Round 1 / Round 2 show the Session 14 re-run instead) | Verdict | Reason |
|---|---|---|---|---|
| casper/agent.js | 1 exec, 0 pass, 1 fail, 0 dubious, 0 skip | 3/3 (Round 3) | pass | Round 3: default UA is PhantomJS 2.1.1's string (`96bb274`); CasperJS inserts `CasperJS/1.1.4+` as on PhantomJS |
| casper/alert.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/auth.js | 8 exec, 8 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/bypass.js | 10 exec, 10 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/callback.js | 1 exec, 1 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/callutils.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/capture.js | 7 exec, 7 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/click.js | TIMEOUT | 53/53 (Round 2) | pass | Round 2: `page.scrollPosition` applied (`16310e3`) |
| casper/confirm.js | 3 exec, 1 pass, 2 fail, 0 dubious, 0 skip | 3/3 (Round 2) | pass | Round 2: dialogs answered (`0eb7d48`) |
| casper/content.js | 3 exec, 0 pass, 3 fail, 0 dubious, 0 skip | 3/3 (Round 2) | pass | Round 2 |
| casper/css3selector.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/debug.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/elementattribute.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/encode.js | 3 exec, 1 pass, 2 fail, 0 dubious, 0 skip | 8/8 (Round 2) | pass | Round 2: fs binary modes (`eec76d6`) |
| casper/encodedurl.js | 8 exec, 8 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/evaluate.js | 15 exec, 14 pass, 1 fail, 0 dubious, 0 skip | 15/15 (Round 2) | pass | Round 2: function arguments rebuilt in the page (`eec76d6`) |
| casper/events.js | 7 exec, 7 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/exists.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/fetchtext.js | 5 exec, 5 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/formfill.js | TIMEOUT | 130/130 (Round 2, HEAD, `s14-r2-close/`) | pass | one TIMEOUT with `chromium disconnected unexpectedly` in `s14-r2-all1/`; 130/130 on re-run |
| casper/frames.js | 17 exec, 0 pass, 17 fail, 0 dubious, 0 skip | 37/37 (Round 4) | pass | Round 1: frames API implemented |
| casper/getplaintext.js | 1 exec, 0 pass, 1 fail, 0 dubious, 0 skip | 1/1 (Round 2) | pass | Round 2 |
| casper/global.js | 3 exec, 3 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/headers.js | 5 exec, 4 pass, 1 fail, 0 dubious, 0 skip | 5/5 (Round 4, 4 of 4 runs) | pass | Round 2: popups (`f88f1ba`, `a7fc07c`) |
| casper/history.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/hooks.js | 8 exec, 8 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/keys.js | 5 exec, 0 pass, 5 fail, 0 dubious, 0 skip | 7/7 (Round 2) | pass | Round 2: `page.event.modifier` (`eec76d6`) |
| casper/location.js | TIMEOUT | 1/1 (Round 1) | pass | timeout: page-initiated navigation hang (switchToMainFrame in onInitialized); attributed from a minimal repro, not root-caused per file |
| casper/logging.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/mouseevents.js | 20 exec, 20 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/multiplepopups.js | 2 exec, 1 pass, 1 fail, 0 dubious, 0 skip | 20/20 (Round 4: 18 of 20 runs; the other 2 were killed by a 60 s runner limit with no failed assert; 5/5 at 150 s) | pass | Round 4: fs lookups answered from per-turn directory listings, `fs.absolute` computed in the runtime (`f473de1`). Some runs take ~34 s (pre-existing stall, also on `1ee5faf`) |
| casper/navigation.js | TIMEOUT | 7/8, 7/8, 8/8 (Round 4, 3 runs) | FAIL (unstable) | "response is consistent with the internal page" (expected `.../form`) fails in about 2 of 3 runs; not root-caused. A run takes ~61.5 s |
| casper/newpage.js | 5 exec, 5 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/onerror.js | 1 exec, 0 pass, 1 fail, 0 dubious, 0 skip | 0 pass / 1 fail (Round 2, HEAD) | FAIL | engine text difference: Chromium says "plop is not defined", test expects WebKit "Can't find variable: plop"; no bridge mapping implemented (message translation, not a surface) |
| casper/open.js | TIMEOUT | 31/31 (Round 2) | pass | |
| casper/pagerequest.js | TIMEOUT | 4/4 (Round 2) | pass | Round 2 (`16310e3`) |
| casper/popup.js | 1 exec, 0 pass, 1 fail, 0 dubious, 0 skip | 30/30 (Round 4: 12 of 13 runs; the other was killed by a 60 s runner limit, no failed assert) | pass | Round 3: was intermittent (4/8 on `c854c43`); `fs.absolute` memoized (`a25ba9a`); Round 4: `f473de1` (`1ee5faf` was 3/4 in Round 4) |
| casper/prompt.js | 1 exec, 0 pass, 1 fail, 0 dubious, 0 skip | 1/1 (Round 2) | pass | Round 2: dialogs |
| casper/reload.js | TIMEOUT | 3/3 (Round 1) | pass | timeout: page-initiated navigation hang (switchToMainFrame in onInitialized); attributed from a minimal repro, not root-caused per file |
| casper/request.js | 3 exec, 2 pass, 1 fail, 0 dubious, 0 skip | 3/3 (Round 3) | pass | Round 2: customHeaders (`eec76d6`) |
| casper/resources.js | 5 exec, 5 pass, 0 fail, 1 dubious, 0 skip | 8/8 (Round 2) | pass | Round 2: resourceError for HTTP >= 400 (`eec76d6`) |
| casper/scripts.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/scroll.js | 3 exec, 3 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/sendAjax.js | 3 exec, 2 pass, 1 fail, 0 dubious, 0 skip | 8/8 (Round 3) | pass | Round 2 |
| casper/start.js | 4 exec, 4 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/steps.js | 10 exec, 10 pass, 0 fail, 0 dubious, 0 skip | 10/10 (Round 1) | pass |  |
| casper/urls.js | TIMEOUT | 10/10 (Round 2) | pass | Round 2: `page.url` (`bf38a55`) |
| casper/viewport.js | 6 exec, 5 pass, 1 fail, 0 dubious, 0 skip | 7/7 (Round 3, 9 of 9 runs) | pass | Round 3: render hung on a hidden tab about 1 run in 3 (also on `c854c43`); fixed (`cea3608`) |
| casper/visible.js | 11 exec, 11 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| casper/wait.js | TIMEOUT | 16/17 (Round 4, 10 of 10 runs) | FAIL | Round 3: timeout fixed (`927fec4`). Round 4: timing asserts stable (`f473de1`; `1ee5faf` 14-15/17). Every run: `waitForExec()`, SHELL not exported by the harness; with SHELL set: "Can't find module child_process" (not implemented) |
| casper/xpath.js | TIMEOUT | 6/6 (Round 1) | pass | timeout: page-initiated navigation hang (switchToMainFrame in onInitialized); attributed from a minimal repro, not root-caused per file |
| cli.js | 82 exec, 82 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| clientutils.js | 85 exec, 85 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| fs.js | 14 exec, 14 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| http_status.js | TIMEOUT | 154/157 (Round 4) | FAIL | Round 3: timeout fixed (`927fec4`, `08ff759`). 3 fails: `resource.status` for 101/102/118. Chromium exposes no 1xx status (`evidence/s14-r3-1xx-chromium-observation.txt`), so this is a documented engine difference |
| pagestack.js | 2 exec, 1 pass, 1 fail, 0 dubious, 0 skip | 14/14 (Round 2) | pass | Round 2: isWebPage sniff (`16310e3`) |
| require.js | 2 exec, 1 pass, 1 fail, 0 dubious, 0 skip | 2/2 (Round 2) | pass | Round 2: `.json` modules (`eec76d6`) |
| tester/assert.js | 67 exec, 67 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/begin-config.js | 10 exec, 10 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/setup-teardown-async.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/setup-teardown.js | 2 exec, 2 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/skip.js | 4 exec, 4 pass, 0 fail, 0 dubious, 5 skip | identical | pass |  |
| tester/test-order.js | 1 exec, 1 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/testcase.js | 26 exec, 26 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| tester/testsuite.js | 15 exec, 15 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |
| utils.js | 155 exec, 153 pass, 2 fail, 0 dubious, 0 skip | 162/162 (Round 2) | pass | Round 2: modifier + isWebPage |
| xunit.js | 15 exec, 15 pass, 0 fail, 0 dubious, 0 skip | identical | pass |  |

## Blockers after Round 4 (current)

1. `wait.js` `waitForExec()`: the harness does not export SHELL; with SHELL set, PhantomJS's `child_process`
   module is missing from the bridge (open design question).
2. `navigation.js`: "response is consistent with the internal page" fails in about 2 of 3 runs.
3. `http_status.js` 1xx (3 asserts) and `onerror.js` (V8 error text): documented engine differences.
4. A ~30 s stall in some popup.js/multiplepopups.js runs (pre-existing, also on `1ee5faf`).
5. CLI chunk NOT RUN (Python 2 member tooling).

## Blockers after Round 3 (superseded by the list above)

1. `multiplepopups.js` timing race (fails in most runs, also on `c854c43`). Open question: reduce the
   sync-channel cost per call, or accept the file as a documented timing difference.
2. `wait.js`: the `waitForExec()` TypeError fails in every run. One timing-dependent wait assertion fails in some
   runs.
3. `http_status.js` 1xx (3 asserts): Chromium exposes no 1xx status. Documented engine difference.
4. `onerror.js`: V8 vs JavaScriptCore error text. Documented engine difference (orchestrator decision).
5. `navigation.js` stability, not re-run in Round 3.
6. CLI chunk NOT RUN (Python 2 member tooling).

## Blockers after Round 2 (superseded by the list above)

1. Regressions on HEAD: `wait.js` and `http_status.js` time out at 180 s (`chromium disconnected unexpectedly`).
   http_status first fails at `f88f1ba`; wait.js hangs at `waitForExec()` from `16310e3` on.
2. `agent.js`: the default UA has no `PhantomJS` token, so CasperJS's `CasperJS/` insertion does nothing (design
   decision on the bridge's default UA).
3. `onerror.js`: V8 vs JavaScriptCore error text (documented engine difference).
4. `http_status.js` 1xx residual (101/102/118), once the timeout is fixed.
5. `navigation.js` stability (8/8 once, 7/8 once).
6. CLI chunk NOT RUN (Python 2 member tooling).

The numbered list below is the Session 11 record, kept for history. Blockers 1 and 2 there are closed except
where the list above says otherwise.

## Blockers (Session 11 record)

1. **Page-initiated navigation hangs (10 timed-out files, plus
   `http_status.js` after an assertion failure).** Minimal repro
   (`evidence/navigation-hang-diagnostic.txt`, re-run on the closing tree on
   2026-11-25 with the same result): a CasperJS step does
   `document.location = 'form.html'`. CasperJS's `onNavigationRequested`
   handler calls `page.switchToMainFrame()` (`modules/casper.js:3006`). The
   bridge raises that event while the page is paused in `onInitialized`, where
   `gb-page.js:726-727` allows only `evaluateJavaScript`, `injectJs` and
   `evaluateAsync`, so it logs `ghostbridge: handler error:
   page.switchToMainFrame: not available inside page.onInitialized`. The next
   `evaluate` then fails with `Execution context was destroyed`, and the run
   hangs until the timeout. Not fixed: allowing the call during the pause is a
   design choice about the paused-page contract, and fixing it would not make
   the suite green anyway (blocker 2). Open question for the next session.
2. **Missing bridge surfaces behind 18 of the 19 failing files** (table above): dialogs
   (`confirm`, `prompt`), popups (`popup`, `headers`, `multiplepopups`,
   `viewport`), `page.childFramesName` (`frames`), `page.event.modifier`
   (`keys`, `utils`), `utils.isWebPage` (`pagestack`, `utils`), content of
   non-HTML responses (`content`, `getplaintext`), per-request User-Agent and
   custom headers (`agent`, `request`, `sendAjax`), `.json` modules in
   `require` (`require`), base64 fetch (`encode`), function arguments to
   `evaluate`, and the `resource.error` event (`resources.js`, dubious).
3. **Engine difference:** `onerror.js` expects WebKit's message text
   ("Can't find variable: plop"); Chromium says "plop is not defined".
4. **CLI chunk not run** (member tooling, above).

## What did pass

36 of 67 suite files are green in both runs (including `clientutils.js`,
85 assertions; `utils.js` has 2 failures of 155; `cli.js`, 82; the whole
`tester/` group; `mouseevents.js`, `visible.js`, `steps.js`, `start.js`,
`events.js`, `hooks.js`, `capture.js`, `auth.js`). This is progress evidence,
not a verdict. Nothing in this file claims the project is alive.

## Bridge changes made for this run

See `SESSION-11-RESULT.md` (code commit). Gate on the closing tree: ALL TESTS
PASS, 52 `PASS:` check lines (`evidence/gate-closeout.log`), examples md5
unchanged.
