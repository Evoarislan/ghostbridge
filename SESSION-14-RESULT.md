# GhostBridge: Session 14 Result

## Round 1 (casperjs finale: navigation hang and frames API)

- Member 8, casperjs 1.1.4: **still NOT VERIFIED, no receipt this round** (the verdict is two identical full
  67-file runs, which belong to the final round). rcpt-0005 stays held. Chain unchanged at 5 records.
- Code commits (all pushed before this round's close): `135e25d` (navigationGuard retry, frame switches during the
  onInitialized pause, reload/back/forward, javascriptEnabled fix, frames API), `53ab4fe` (sub-frame navigation
  events), `953969d` (gate check 10g). Baseline docs commit: `5fd57dd`. This docs commit is local; the orchestrator pushes.
- The run was relaunched several times (VM restarts and kills). The numbers below come from the final code
  (HEAD bridge files unchanged since `53ab4fe`) unless a row says otherwise.
- `SESSION-*-PROMPT` files left untracked.

### Baseline (BEFORE, subset, tree at ca24094)

23 files, one per chunk, 180 s limit, `evidence/s14-baseline/`, `s14-baseline-summary.tsv`, runner
`s14-run-subset.sh` (same invocation as `run-chunks.sh`). All 23 match Session 11 file by file: 19 failing files
and `resources.js` (5 pass, 1 dubious) have identical counts, and `click.js`, `open.js`, `wait.js` time out at
180 s. No file's result had changed since Session 11 (the Session 12-13 changes did not touch these files).
Package: 295 files md5-identical before and after (`s14-package-md5-before.txt`, `s14-package-md5-after.txt`).

### Item 1: navigation hang

Mechanism (`135e25d`): frame-switch calls (`switchToMainFrame`, `switchToFrame`, `switchToParentFrame`) are now
accepted during the `onInitialized` pause; the page's own scripts still start only after `onInitialized` returns.
A call that meets a page-initiated navigation is retried (navigationGuard) instead of failing with "Execution
context was destroyed". Minimal repro (`navigation-hang-diagnostic.txt`) passes (rc=0). Also fixed on the way:
`reload`/`back`/`forward` now return at once, `javascriptEnabled=false` no longer breaks page creation.

| File | Session 11 / BEFORE | Round 1 (final code) | Evidence |
|---|---|---|---|
| casper/formfill.js | timeout 180 s | 130/130, rc=0, 54 s | `s14-final3/` |
| casper/location.js | timeout | 1/1, rc=0 | `s14-final3/` |
| casper/reload.js | timeout | 3/3, rc=0 | `s14-final3/` |
| casper/xpath.js | timeout | 6/6, rc=0 | `s14-final3/` |
| casper/open.js | timeout | 31/31, rc=0, 43 s | `s14-final2/` |
| casper/click.js | timeout | 49 pass / 2 fail of 51 | `s14-final3/` |
| casper/urls.js | timeout | 9 pass / 1 fail of 10 | `s14-final2/` |
| casper/wait.js | timeout | 14 pass / 3 fail of 17 | `s14-final2/` |
| casper/navigation.js | timeout | 4 pass / 2 fail / 2 dubious of 6 | `s14-final3/` |
| casper/pagerequest.js | timeout | 0 pass / 1 fail of 1 | `s14-final3/` |
| http_status.js | timeout after assertion | completes in 85 s: 43 pass / 40 fail of 83 | `s14-final3/` |

Timed-out files: 11 (Session 11) to 0. Files green in this subset: 6 more (formfill, location, reload, xpath,
open, frames). This is a subset, not a full 67-file run, so no new suite-wide total is claimed.

Residual failures (the hang is gone; these are separate causes). Only the http_status one is traced:

- **http_status.js, "Status is stored in resource.status", 310 vs 414.** Traced
  (`s14-http-status-empty-body-repro.js/.txt`). 310 is the status left over from the previous open, 414 is what
  the test expects. For an empty-body 4xx/5xx response Chromium reports `net::ERR_HTTP_RESPONSE_CODE_FAILURE`, shows
  its own error page, and the bridge raises resource errors but no `onResourceReceived` carrying the document's
  status; so `resource.status` and `currentHTTPStatus` keep the last good value (310). Same shape for
  204/205/304 (`net::ERR_ABORTED`, no navigation) and 101 (undefined). That is 40 failed assertions: 100 to 509
  in the list minus those that pass. Not fixed: it needs a decision on how the bridge reports the status of a
  navigation Chromium turns into an error page (Round 2).
- **navigation.js, 2 fails:** `response.url` equals `"http://localhost:8092/link"` while `casper.page.url` is
  undefined. A probe (`s14-page-url-env-probe.txt`) shows `page.url` is an empty string on a page whose open
  succeeded. 2 dubious: "resourceTimeout" tests plan 2 assertions and run 1. Not root-caused further.
- **pagerequest.js:** "page.resource.requested was not called on raw unicode url". Not root-caused.
- **click.js:** `Mouse.click() on default X position 50%` got 90, expected 70, and "on specific X position" got
  90, expected 30. Not root-caused.
- **urls.js:** `getCurrentUrl()` with javascript disabled returns undefined (pattern `/urls\.html$/`). Probably the
  same `page.url` gap. Not confirmed.
- **wait.js:** two `waitForUrl` timeouts (`/form\.html$/ did not load in 5000ms`, `form.html did not load`) and a
  TypeError reading `split` of undefined (member code `system.env.PATH.split`, wait.js:199). In my probe
  `system.env.PATH` is defined, so the cause under the casperjs launcher is not established.

### Item 2: frames API

Implemented in `135e25d`: `childFramesCount()`, `childFramesName()`, `currentFrameName`, `switchToFrame(name|index)`,
`switchToParentFrame()`, `switchToMainFrame()`, `frameName`, `frameContent`, `framePlainText`, with evaluate
running in the switched frame's context (CDP frame tree). `53ab4fe` adds sub-frame `loadStarted`,
`onNavigationRequested(isMainFrame=false)` and `loadFinished`, as PhantomJS raises them.

| File | Session 11 | Round 1 |
|---|---|---|
| casper/frames.js | 17 exec, 0 pass, 17 fail | 37/37, rc=0 (executed count grows because the suite now runs past the old crash) |
| casper/steps.js | 10/10 | 10/10 |
| tester/*.js (8 files) | all pass | all pass (assert 67, begin-config 10, setup-teardown-async 2, setup-teardown 2, skip 4 + 5 skipped, test-order 1, testcase 26, testsuite 15) |
| casper/click.js | timeout | 49/51 (above) |

Evidence: `s14-final3/` (final code), `s14-frames2/` (first 37/37 run). `s14-frames2/` also contains a
"tester" row with no summary: that path does not exist (`tests/suites/tester.js`); the 8 `tester/` files were run
in `s14-final3/`.

### Gate and regressions

- **Project gate:** 56 PASS, ALL TESTS PASS on this tree (new check 10g, frames; it fails on ca24094 with
  `page.childFramesCount is not a function`). Evidence: `members/html-pdf/evidence/s12b-final-gate-log.txt`
  (Session 12b run on the tree with these code commits). Earlier 55-PASS run on the code before 10g:
  `s14-gate-committed-code.log`. I did not re-run the gate: no code changed in this docs round.
- **phantom suite check** (`proofs/phantom-suite-check.js ~/gbtmp/phantom-check/src-repo --per-file`): run a
  62 pass / 1 fail / 12 skipped (`phantom.test.js` 8/1/4), run b **63 / 0 / 12**
  (`s14-regression-phantom-suite-check-rerun-a.txt`, `-rerun-b.txt`). The one failing test in run a is the known
  `phantom.test.js` flake that also appears on the old bridge. The three earlier files
  (`s14-regression-phantom-suite-check.txt` 53/10/12, `-run2.txt` 57/6/12, `-old-bridge-ca24094.txt` 55/8/12)
  were taken while the machine was loaded by other work from the interrupted attempt and are kept as evidence of
  that, not as results; the old-bridge file shows the same instability, so load, not this change, explains them.
  I did not isolate the individual failing tests in those three.
- **html-pdf diagnostic** (tape suite, `load external js` skipped in memory): 44 pass / 2 fail, the two known
  open items (`s14-regression-html-pdf-diagnostic.txt`; identical to the Session 12b result).
- **phantom-html-to-pdf verdict-style run with the eager-open preload:** **36 passing, exit 0**
  (`s14-regression-phantom-html-to-pdf-verdict-style-rerun.txt`). An earlier run in the interrupted attempt
  (`s14-regression-phantom-html-to-pdf-verdict-style.txt`: 31 passing, 5 failing, "phantom manager could not start
  all workers") overlapped other Chromium work on the VM; the clean re-run did not repeat it. One clean pass, not
  two; the verdict position (36/36) did not move.
- **Spawn timing, old vs new bridge** (`s14-spawn-timing-old-vs-new.txt`): cold median 5679 ms (ca24094) vs 6654 ms;
  warm repeat median 2117 vs 2061 ms. The cold median is about 1 s higher on a loaded VM with large spread
  (min/max 4871-6229 vs 4683-8466); not investigated further.
- **Examples md5 locked:** loadspeed `dec3a8a0...`, rasterize `e28e65e9...`, injectme `a7308704...` all unchanged
  (checked at the end of the round and by gate check "examples md5 unchanged").

### Remaining blockers for Round 2

From Session 11 (unchanged unless noted): popups (popup, headers, multiplepopups, viewport); dialogs (confirm,
prompt); `page.event.modifier` (keys, utils); `utils.isWebPage` (pagestack, utils); non-HTML content
(content, getplaintext); User-Agent and custom headers (agent, request, sendAjax); `require()` of `.json`;
`evaluate()` function arguments; base64 fetch (encode); `resource.error` (resources.js, dubious);
`onerror.js` engine error text. New from Round 1:

1. Document status for empty-body 4xx/5xx, 204/205/304 and 101 navigations (http_status.js, 40 fails).
2. `page.url` empty after a successful open (navigation.js; probably urls.js).
3. `waitForUrl` timeouts and the `system.env.PATH` TypeError (wait.js).
4. pagerequest.js raw-unicode URL `onResourceRequested`; click.js `Mouse.click` X offsets; navigation.js
   resourceTimeout dubious pair.
5. CLI chunk (34 files) stays NOT RUN (Python 2 tooling).

No full 67-file run was made this round.

## Round 2 (casperjs: remaining surfaces)

- Member 8, casperjs 1.1.4: **still NOT VERIFIED, no receipt this round.** rcpt-0005 stays held; chain unchanged.
- Code commits (all pushed by the orchestrator before this docs phase): `bf38a55` (document status for error-page
  navigations, `page.url`), `16310e3` (group A), `0eb7d48` (group B dialogs, gate check 10h), `bae004d` (runtime
  page load bounded by channel silence), `f88f1ba` and `a7fc07c` (group C popups), `eec76d6` (group D, gate 10h
  extended). This docs commit is local; not pushed. `SESSION-*-PROMPT` files left untracked.
- The round ran across several relaunches (SIGTERM, two VM restarts). No bridge code was written in this docs
  phase; it re-ran regressions, the gate and a few files on HEAD (`eec76d6`).
- Package: 295 files md5-identical before and after the round (`s14-r2-package-md5-before.txt`,
  `s14-r2-package-md5-after.txt`; also identical to the Session 11 `package-md5-before.txt`).

**Headline failure, found in this docs phase:** on HEAD, `casper/wait.js` and `http_status.js` **time out at
180 s again**. Both logs end in `ghostbridge: chromium disconnected unexpectedly`; http_status.js also prints
`handler error: page.windowName: Execution context was destroyed`. Both files completed earlier in Round 2. Each
was bisected with git worktrees of the committed code, one run per commit:

| Commit | http_status.js | wait.js |
|---|---|---|
| `bf38a55` | 154/157, completes | 13 pass / 4 fail of 17, completes |
| `16310e3` | not run | TIMEOUT |
| `0eb7d48` | 154/157 | TIMEOUT |
| `bae004d` | 154/157 | TIMEOUT |
| `f88f1ba` | **TIMEOUT** (first bad) | TIMEOUT |
| `eec76d6` (HEAD) | TIMEOUT (twice: `s14-r2-all1/`, `s14-r2-close/`) | TIMEOUT (twice) |

Evidence: `s14-r2-bisect-<commit>/`, `s14-r2-bisect-<commit>-wait/`, `s14-r2-close/`. http_status.js regresses with
`f88f1ba` (popups; `page.windowName` was added there). wait.js hangs at `# waitForExec() tests` from `16310e3` on.
At `bf38a55` that step failed fast with the `system.env.PATH.split` TypeError and the suite went on. A working-tree
run at 07:18 (`s14-r2-b83/`, before `16310e3` was committed) still completed 14/17. These are single runs on a VM
with about 880 MB available memory, so the wait.js attribution is weaker than the http_status one. Neither is
root-caused or fixed. No code was written in this phase, as the brief required.

### Per-group before / after

"Before" is the Round 1 final (`s14-final2/`, `s14-final3/`) or, for files Round 1 did not re-run, Session 11.
"After" is the best evidence on the code named; HEAD rows come from `s14-r2-all1/` (a 67-file run on HEAD,
cut off by a VM restart after 59 files) or `s14-r2-close/`.

**Group A (residuals)**

| File | Before | After | Evidence |
|---|---|---|---|
| http_status.js | 43 pass / 40 fail of 83 | 154/157 at `bf38a55`..`bae004d`; **TIMEOUT on HEAD** | `s14-r2-a3/`, bisect dirs |
| casper/navigation.js | 4 / 2 fail / 2 dubious | 8/8 on HEAD (`s14-r2-close/`); 7 pass / 1 fail in `s14-r2-all1/` ("response is consistent with the internal page", expected `.../form`) | both |
| casper/urls.js | 9 / 1 fail | 10/10 | `s14-r2b/`, `s14-r2-b83/`, `s14-r2-all1/` |
| casper/open.js | 31/31 | 31/31 | `s14-r2-b83/`, `s14-r2-all1/` |
| casper/wait.js | 14 / 3 fail | 14 / 3 fail in a working-tree run; **TIMEOUT on HEAD** | `s14-r2-b83/`, bisect dirs |
| casper/click.js | 49 / 2 fail | 53/53 | `s14-r2-b5/`, `s14-r2-all1/` |
| casper/pagerequest.js | 0 / 1 fail | 4/4 | `s14-r2-b5/`, `s14-r2-all1/` |

The 3 http_status.js fails left at 154/157: `resource.status` undefined for 101, and 310 (the previous value)
for 102 and 118. These are informational 1xx codes.

**Group B (dialogs)**

| File | Before (Session 11) | After |
|---|---|---|
| casper/confirm.js | 1 pass / 2 fail | 3/3 |
| casper/prompt.js | 0 / 1 fail | 1/1 |
| casper/alert.js (sibling) | 2/2 | 2/2 |

Evidence: `s14-r2-c4/`, `s14-r2-all1/`.

**Group C (popups)**

| File | Before (Session 11) | After |
|---|---|---|
| casper/popup.js | 0 / 1 fail | 30/30 |
| casper/headers.js | 4 / 1 fail | 5/5 |
| casper/multiplepopups.js | 1 / 1 fail | 20/20 (`s14-r2-e6/`; 20/21 in earlier runs before `a7fc07c`) |
| casper/viewport.js | 5 / 1 fail | 7/7 |
| casper/newpage.js, pagestack.js (siblings) | 5/5; 1 / 1 fail | 5/5; 14/14 |

Evidence: `s14-r2-e7/`, `s14-r2-e8/`, `s14-r2-all1/`.

**Group D (smaller surfaces)**

| File | Before (Session 11) | After | Note |
|---|---|---|---|
| casper/keys.js | 0 / 5 fail | 7/7 | `page.event.modifier` |
| utils.js | 153 / 2 fail of 155 | 162/162 | modifier + isWebPage (`s14-r2-d1b/`) |
| casper/content.js | 0 / 3 fail | 3/3 | already green before group D (`s14-r2-d0/`) |
| casper/getplaintext.js | 0 / 1 fail | 1/1 | same |
| casper/request.js | 2 / 1 fail | 3/3 | |
| casper/sendAjax.js | 2 / 1 fail of 3 | 8/8 | |
| require.js | 1 / 1 fail | 2/2 | |
| casper/evaluate.js | 14 / 1 fail | 15/15 | |
| casper/encode.js | 1 / 2 fail | 8/8 | |
| casper/resources.js | 5 pass, 1 dubious | 8/8 | |
| **casper/agent.js** | 0 / 1 fail | **0 / 1 fail** | not fixed, see blockers |
| **casper/onerror.js** | 0 / 1 fail | **0 / 1 fail** | not fixed, see blockers |

Evidence: `s14-r2-d0/` (before group D), `s14-r2-d1b/`, `s14-r2-d2/`, `s14-r2-d3/`, `s14-r2-all1/`,
`s14-r2-close/`. `resource-redirect.js` in the brief is not a file in the 1.1.4 package (`tests/suites/casper/`
has no such file), so it has no row.

**Partial 67-file run on HEAD** (`s14-r2-all1/`, 09:11-09:43, cut off by a VM restart): 59 of 67 files reached.
53 green, 3 with failures (agent, navigation, onerror), 3 timed out (formfill, wait, http_status). Across the 56
files with a summary: 686 assertions executed, 683 passed, 3 failed, 0 dubious. Not reached: the six `tester/`
files after `begin-config.js`, `utils.js`, `xunit.js`. This is not a verdict run. formfill.js timed out there
with `chromium disconnected unexpectedly` but went 130/130 on HEAD in `s14-r2-close/`. I count it as a
one-off, but it is the same symptom as the two regressions.

### Gate and regressions (on HEAD `eec76d6`, this docs phase)

- **Gate** `./.kiro/hooks/scripts/run-tests.sh`: ALL TESTS PASS, 57 `PASS:` lines, 0 FAIL, including "examples md5
  unchanged" (`s14-r2-gate-log.txt`). The gate does not run the casperjs selftest files, so it does not catch the
  two timeouts above.
- **phantom suite check** (`--per-file`): run a **62 / 1 / 12**, run b **62 / 1 / 12**, run c **63 / 0 / 12**
  (`s14-r2-regression-phantom-suite-check-a.txt`, `-b.txt`, `-c.txt`). In runs a and b the one failure is in
  `index.test.js` (6/7), not in `phantom.test.js` where the Round 1 flake was. `--per-file` keeps no failure
  messages, and I could not reproduce it: `index.test.js` passed 7/7 in eight separate runs, including two
  right after `command.test.js` as in per-file order. Run c used a scratch copy of the checker that prints
  failure messages, and it had no failure. The failing test is unidentified. I treat it as a flake. The
  evidence does not prove that.
- **html-pdf diagnostic** (`load external js` carved out by `proofs/html-pdf-skip-external-js.js`): **44 pass /
  2 fail**, the two known items ("rendered in response to callPhantom", "Renders a page 5 pages ..."). This matches
  Session 12b (`s14-r2-regression-html-pdf-diagnostic.txt`).
- **phantom-html-to-pdf verdict-style run with the eager-open preload:** **36 passing, exit 0**
  (`s14-r2-regression-phantom-html-to-pdf-verdict-style.txt`).
- **Examples md5:** loadspeed `dec3a8a0beb2f52a773c005af9cb4eb8`, rasterize `e28e65e99642d8fbc8e987c4bb59248f`,
  injectme `a73087039164958442a44716004121d4`. These were unchanged before and after this phase, and the gate
  check confirms them.

### Remaining blockers for the verdict round

1. **wait.js and http_status.js time out on HEAD** (regressions above; `chromium disconnected unexpectedly`).
   http_status first fails at `f88f1ba`, with `page.windowName: Execution context was destroyed` during a
   navigation. wait.js hangs at `waitForExec()` from `16310e3` on. These must be fixed before two identical full
   runs can be green.
2. **agent.js, default User-Agent.** CasperJS builds its default UA as
   `phantom.defaultPageSettings.userAgent.replace(/(PhantomJS|SlimerJS)/, "CasperJS/1.1.4+$&")`
   (`modules/casper.js:45-46`). The bridge reports Chromium's UA
   (`... HeadlessChrome/160.0.0.0 Safari/537.36`), which contains neither word. The replace does nothing, so
   `/CasperJS/` fails. A fix means deciding what default UA string the bridge reports. That is a design
   decision, open.
3. **onerror.js, engine message text.** The subject is `"ReferenceError: plop is not defined"` and the test expects
   `"ReferenceError: Can't find variable: plop"`. No mapping was implemented. Rewriting V8 error messages into
   JavaScriptCore phrasing would be message translation, not a bridge surface. Unless the orchestrator decides
   otherwise, this stays a documented engine difference.
4. **http_status.js 1xx residual:** 101, 102 and 118 do not report a status (3 asserts, at `bf38a55`).
5. **navigation.js** was 8/8 in one HEAD run and 7/8 in another. The verdict round will show whether it is stable.
6. **CLI chunk** (34 files) stays NOT RUN (Python 2 member tooling).
7. **Environment:** about 880 MB available memory on this VM during this phase (`free -m`). The "chromium
   disconnected" symptom may be load-sensitive, so the verdict runs should be the only Chromium work on the machine.

## Round 3 (casperjs: timeout regressions, default UA, residuals)

- Member 8, casperjs 1.1.4: **still NOT VERIFIED, no receipt this round** (as briefed). rcpt-0005 stays held.
- Code commits, local, not pushed: `927fec4` (items 1-2), `96bb274` (item 4, gate check 10i), `a25ba9a`
  (popup.js), `08ff759` (http_status.js follow-up), `cea3608` (viewport.js). `SESSION-*-PROMPT` files untracked.
- The round ran across two relaunches (a VM restart after ~60 min, then a relaunch at ~12:45 UTC). Items 1, 2 and 4
  were committed by the earlier attempts; this attempt reviewed them, ran the regression set, found three more
  timing failures in the popup/viewport files and fixed two of them.
- Package: 295 files md5-identical before and after (`s14-r3-package-md5-before.txt`, `-after.txt`).
- Evidence: `members/casperjs/evidence/s14-r3-*`. Pass rates over repeated runs: `s14-r3-flake-rates.txt`.

### Item 1: wait.js timeout (fixed, `927fec4`)

Mechanism (from the code comments of `927fec4`): CasperJS's next test calls `casper.start()`, which changes
page settings while the previous test's `document.location = ...` navigation is still loading from the selftest
webserver. The settings change (`pageConfig`) sends DevTools commands to the page. Chromium holds those until the
navigation commits, and the navigation waits for the webserver handler, which runs in the runtime that is blocked
on the `pageConfig` call. `pageConfig` now takes the same guarded blocking path as `evaluate` and page calls:
pending events are handed over, the call answers `retry`, and the setting is applied on the repeat.
`reload`/`back`/`forward` navigations use the same path (`entry.asyncNav`). Which of the `16310e3` sub-changes
first exposed this was not isolated in a saved artifact; the fix addresses the deadlock itself.

Result: wait.js completes. Final runs on `cea3608`: **16/17 and 15/17** (`s14-r3-reg-wait-a.txt`, `-b.txt`);
on `08ff759` 16/17 twice. The `waitForExec()` step now fails fast as at `bf38a55` (TypeError reading `split`,
`casper.js:2514` from `wait.js:217`) in every run. One more assertion fails in some runs and not others
("waitFor() can not run a last test function after timeout", or "waitForSelectorTextChange() can wait for text
on a selector to change"). That one is timing-dependent and not root-caused. The idle-machine condition from the
brief: these runs had no other Chromium work on the VM; the two consecutive final runs both completed.

### Item 2: http_status.js timeout (fixed, `927fec4` + `08ff759`)

`927fec4` adds `windowName` and `title` to the page calls that retry across a navigation ("Execution context was
destroyed" now means retry, not a handler error). A remaining stall showed up in this attempt, 1 run in 7: at code
102 the page was paused for `onInitialized` when CasperJS's `onLoadFinished` read `page.windowName`, and the
paused path threw `not available inside page.onInitialized`. The throw aborted CasperJS's handler and the run
stalled into the timeout. `08ff759` answers `windowName` (`window.name`) and `title` (`document.title`) from the
paused new document, which PhantomJS also allows at any time.

Result: **154/157** in every run since: 4/4 on `08ff759`, 2/2 on `cea3608` (`s14-r3-reg-http_status-a.txt`,
`-b.txt`). The selftest server's own handler prints `webserver handler error: Cannot read properties of null
(reading '1')` once per run (the member's `/^\/(\d+)$/` regex meets a non-matching URL); that was the case before too.

### Item 3: 1xx residuals (left, documented)

The 3 failing asserts are `resource.status` for 101 (undefined), 102 (310) and 118 (310). Chromium gives the
bridge no way to observe these statuses (`s14-r3-1xx-chromium-observation.txt`, scripts included):

- The selftest server (Node http) sends only a status line and headers for these codes, then closes, with no
  final response.
- With `Network.enable`, no `Network.responseReceived` carries 101, 102 or 118. Chromium treats 102/118 as
  interim responses and waits for a final one; 101 to a non-upgrade request fails the load. All three end in
  `Network.loadingFailed net::ERR_EMPTY_RESPONSE`.
- With `Fetch.enable` at `requestStage: 'Response'`, `Fetch.requestPaused` reports `responseStatusCode`
  undefined with `responseErrorReason: Failed` for all three.

The 310 for 102/118 is the previous document's status (the 310 test runs just before them); the error page keeps
it. Reporting 102/118 would mean inventing a status from the URL, so nothing was changed.

### Item 4: default User-Agent (implemented, `96bb274`)

Decision (orchestrator): the bridge is the PhantomJS stand-in, so a page's default UA is PhantomJS 2.1.1's own
string, not Chromium's HeadlessChrome string. The exact default:

`Mozilla/5.0 (Unknown; Linux x86_64) AppleWebKit/538.1 (KHTML, like Gecko) PhantomJS/2.1.1 Safari/538.1`

It is the value of `phantom.defaultPageSettings.userAgent` and of a new page's `page.settings.userAgent`; the
page's `navigator.userAgent` and the `User-Agent` header it sends match it. A script-set UA replaces it as before.
CasperJS rewrites the default into `...CasperJS/1.1.4+PhantomJS/2.1.1...` (`modules/casper.js:45-46`). Gate
check **10i** (`test/default-ua-check.js`) checks all four places and that a script-set UA wins. It fails on
`c854c43` (`phantomDefault = Mozilla/5.0 (X11; Linux x86_64) ... HeadlessChrome/160.0.0.0 Safari/537.36`).
Result: **agent.js 3/3, request.js 3/3, sendAjax.js 8/8** (final runs, `s14-r3-reg-agent.txt` etc.).

### Popup and viewport files: new findings this attempt

The brief required popup.js 30/30, multiplepopups.js 20/20, headers.js 5/5 and viewport.js 7/7 to stay green.
Repeated runs showed that three of them are timing-sensitive, and two of those were already failing intermittently
on `c854c43` (Round 2 had one run each). Rates are in `s14-r3-flake-rates.txt`.

- **popup.js, fixed (`a25ba9a`).** The failing assert is "resource.requested event works on popup".
  `popup.html` calls `window.open` 500 ms after it loads. The next CasperJS step must register its
  `resource.requested` listener before that happens. CasperJS's `onLoadFinished` (`injectClientUtils`) does a
  `require('fs')` that walks `node_modules` directories through about 160 sync fs calls, roughly 8 of them
  `fs.absolute` per directory. At about 3-5 ms per sync round trip, that handler took about 830 ms, where PhantomJS
  needs a few ms, so the popup's request came first. Pass rates before the fix: `c854c43` 4/8, `927fec4` 5/8,
  `96bb274` 1/9. The new default UA makes every page apply a UA override, and that shifted the timing. The fix:
  `fs.absolute` is a pure function of (working directory, path) in the host, so the runtime memoizes it until
  `changeWorkingDirectory`. After the fix: 19/19 runs 30/30.
- **viewport.js, fixed (`cea3608`).** About 1 run in 3 hung in `page.render` (`captureBase64`). Puppeteer's
  `Page.captureScreenshot` waits for a compositor frame, and Chromium had the target tab hidden: a diagnostic
  probe read `document.visibilityState` `hidden` twice, and after `bringToFront` the same capture finished in about
  30 ms. `c854c43` also hung (2 of 4). `render` now brings a hidden tab to the front before capturing. After
  the fix: 9/9 runs 7/7.
- **multiplepopups.js, NOT fixed.** "A popup has been added [close]" fails in most runs (expected 1 popup, got 2):
  `close.html` opens a second popup 200 ms after it loads, before CasperJS's `waitForPopup` step runs. The
  cause is the same sync-call cost: the popup's `onLoadFinished` still makes about 110 `fs.isFile`/`fs.exists`
  calls (about 400 ms). Those answers cannot be memoized safely because files can appear. Rates: `c854c43` 0/4,
  `96bb274` 2/5, `a25ba9a`..`cea3608` 5/17, final 1/6 plus 0/1. This is not a Round 3 regression, but the file
  is not green. Fixing it needs a decision on sync-channel latency (measured 4.96 and 5.36 ms per `fs.isFile` on
  this VM, `s14-r3-flake-rates.txt`), which is beyond this round's scope. Logged as an open question.
- **headers.js:** 5/5 in all three regression runs.

### Gate and regressions (final code `cea3608`)

- **Gate** `./.kiro/hooks/scripts/run-tests.sh`: ALL TESTS PASS, **58** `PASS:` lines (57 + 10i), 0 FAIL, including
  "examples md5 unchanged" (`s14-r3-gate-final.txt`). The gate was also green after `a25ba9a` and `08ff759`.
- **casper files** (final run, `s14-r3-reg-*.txt`, index `s14-r3-reg-index.txt`): wait.js 16/17, 15/17;
  http_status.js 154/157 twice; popup.js 30/30; multiplepopups.js **12 pass / 1 fail (13 executed of 20)**;
  headers.js 5/5; viewport.js 7/7; agent.js 3/3; request.js 3/3; sendAjax.js 8/8; frames.js 37/37.
- **phantom suite check** (`--per-file`): run a **62 / 1 / 12** (`index.test.js` 6/7, the same unidentified
  failure as Round 2 runs a/b; this run overlapped my latency measurement), run b **63 / 0 / 12** on an idle machine
  (`s14-r3-regression-phantom-suite-check-a.txt`, `-b.txt`).
- **html-pdf diagnostic:** **44 pass / 2 fail**, the two known items (`s14-r3-regression-html-pdf-diagnostic.txt`).
- **phantom-html-to-pdf verdict-style run with the eager-open preload:** **36 passing, exit 0**
  (`s14-r3-regression-phantom-html-to-pdf-verdict-style.txt`).
- **Examples md5:** loadspeed `dec3a8a0beb2f52a773c005af9cb4eb8`, rasterize `e28e65e99642d8fbc8e987c4bb59248f`,
  injectme `a73087039164958442a44716004121d4`. They are unchanged, and the gate check confirms them.
- Not re-run this round: the other 55 casper suite files, including navigation.js (8/8 once, 7/8 once in Round 2).

### Remaining blockers for the verdict round

1. **multiplepopups.js** timing race (above). It is not green in most runs, so two identical full runs cannot
   both pass while it stands. Open question: whether to reduce the sync-channel cost per call (the bridge's
   design) or to accept the file as a documented timing difference.
2. **wait.js**: the `waitForExec()` TypeError fails in every run (cause under the casperjs launcher not
   established, see Round 1). One timing-dependent wait assertion fails in some runs, which makes the run-to-run
   count unstable (16 or 15 of 17).
3. **http_status.js 1xx** (3 asserts): Chromium does not expose the statuses (item 3). This is a documented engine
   difference.
4. **onerror.js**: V8 error text, a documented engine difference (orchestrator decision, out of scope).
5. **navigation.js** stability, not re-run.
6. **CLI chunk** (34 files) NOT RUN (Python 2 member tooling).

## Round 4 (casperjs: multiplepopups.js and wait.js, final fix round)

- Member 8, casperjs 1.1.4: **still NOT VERIFIED, no receipt this round** (as briefed). rcpt-0005 stays held.
- Code commit, local, not pushed: `f473de1`. `SESSION-*-PROMPT` files untracked. Member code not modified.
- Relaunch: the attempt-1 leftover in `gb-host.js` was one uncommitted line that appended every fs call to a
  file named by `GB_FSLOG`. It was a diagnostic, not a fix, so it was discarded (I used a similar temporary line
  for the call counts below and removed it before committing).
- Package: 295 files, md5 identical to the Round 3 after-list (`s14-r3-package-md5-after.txt`) mid-round and at
  the end (`s14-r4-package-md5-after.txt`). Examples md5 unchanged (gate check 10).
- Evidence: `members/casperjs/evidence/s14-r4-*`. Repeated-run results: `s14-r4-flake-rates.txt`.

### Item 1: multiplepopups.js (fixed, `f473de1`)

Profile (`s14-r4-latency-profile.txt`). A sync fs call costs about 5 ms (`fs.isFile` 5.26 ms per call on
`1ee5faf`). The host is not where that time goes: a Node client gets the same handler shape answered in 0.21 ms.
From the runtime page, a sync XHR the host answers at once (a 404 or the favicon 204) still costs 4.3-4.6 ms. The
floor is Chromium's synchronous XHR path: the renderer blocks while the request goes through the network service
and back. Chromium flags did not remove it. `--single-process` brought it to about 4 ms, but it changes the
process model for every member and its run did not exit. So the fix cuts the number of sync calls, not the cost
of each one.

Change:
- `fs.absolute` and `fs.workingDirectory` are computed in the runtime, with no round trip. The host's answer is
  `path.resolve(base, String(p))`. `base` changes only through `changeWorkingDirectory`, which the runtime itself
  sends, and after which it re-reads the directory. This replaces Round 3's memo.
- `fs.isFile`, `fs.exists` and `fs.isDirectory` are answered from directory listings. One host call
  (`dirKinds`, `gb-fs.js`) lists the directory (or its nearest existing ancestor, when it is missing) and every
  directory above it. Each entry gets the kind `statSync` would report; symlinks are followed.
- Calls for one `multiplepopups.js` run: 1622 fs calls on `1ee5faf` (994 isFile, 150 exists, 379 absolute,
  88 workingDirectory, ...) against 32 `dirKinds` plus 5 reads now. `fs.isFile` in a loop drops to 0.09 ms per call.

Why a cached answer cannot be stale (the full argument is in the profile file). A listing is used only while all
of these hold:
- the current task has not ended (the listing is cleared at the next microtask checkpoint, the end of the
  handler turn);
- it is less than 50 ms old;
- no sync call has been made since that could change files or run other code. Every fs op except the read-only
  ones, and every non-fs op (page, evaluate, open, server, stream ...), drops it.

Inside one synchronous turn, nothing in the runtime can change the filesystem except the script's own calls, and
those drop the cache. Only another OS process can, and a direct `stat` made a few ms earlier would face the same
race. The 50 ms limit covers a script that busy-waits for a file an outside process creates. Directories that
cannot be listed (permission, not searchable, more than 1000 entries) are not cached.

Gate check **10j** (`test/stat-cache-check.js`) compares the answers with `path.resolve`/`statSync` for files,
directories, symlinks (to a file, to a directory, broken), paths below a file or below a missing directory, `/`,
and the names `__proto__` and `constructor`. It also checks that the script's own write, remove, makeTree,
removeTree, open and changeWorkingDirectory are seen within the same turn, and that a file created by another
process during a busy-wait is seen. With an unbounded TTL the check fails ("busy-wait sees external file: got
false"), so it does detect a stale cache.

Result on `f473de1`: "A popup has been added [close]" passed in all 20 runs. Consecutive sets of 5:
**4/5, 5/5, 4/5, 5/5** runs 20/20, which meets the target (at least 4 of 5) in every set. The two misses were not
assertion failures. In each, the runner's 60 s limit killed the run, which was inside a stall of about 30 s that
also occurs on `1ee5faf` (below). With a 150 s limit: 5/5 (`s14-r4-multiplepopups-run1..5.txt`). Round 3 had 1/7
on `cea3608`. popup.js: 12/13 runs 30/30, and the miss was also a 60 s kill, not an assertion. In the same
conditions, `1ee5faf` was 3/4 today and failed its Round 3 race assert once
(`s14-r4-popup-baseline-1ee5faf-fail.txt`). headers.js: 4/4 runs 5/5.

Open: some passing popup.js and multiplepopups.js runs take about 34 s instead of 2-8 s. The same happens on
`1ee5faf` (36.4 s, 36.6 s) and in Round 3 (33.8 s). It predates this round and was not investigated. A runner with
a 60 s per-file limit will sometimes kill these files; the full-run harness uses 180 s.

### Item 2: wait.js

**(a) waitForExec() (not a bridge fault, left; new open question).** The member line is `casper.js:2504/2512`:
`command = (system.env.SHELL || system.env.ComSpec); command.split(' ')`. The variable is SHELL, not PATH (PATH is
defined in every run). Trace (`s14-r4-env-trace.txt`):
- `bin/casperjs` calls `os.execvp` with the inherited environment.
- `bin/phantomjs` spawns `gb-host.js` with the inherited environment.
- `init.env = process.env` becomes `system.env`.

The bridge neither filters nor adds variables. The plain probe sees 62 variables and the launcher 63 (CasperJS's
launcher adds one). Both have SHELL undefined because this harness does not export SHELL (`env | grep -c ^SHELL=`
gives 0). Exporting `SHELL=/bin/bash` makes `system.env.SHELL` `/bin/bash` under the launcher, and the TypeError
goes away. The step then fails one line later with **"Can't find module child_process"** (4/4 runs). The runtime
does not implement PhantomJS's `child_process` module (`gb-runtime.js` require throws for `child_process` and
`stream`). That is a missing module, beyond this brief ("fix the environment"), and building it is a design
decision. Logged as an open question; nothing changed.

**(b) Timing assertion (fixed by item 1).** The flipping asserts depend on how long CasperJS's `onLoadFinished`
takes:
- `waitForSelectorTextChange` reads the initial text after load. `waitFor.html` changes it at 500 ms.
- "last test function after timeout" has a 30 ms window (1.5 x `retryTimeout`).

Both lose when the load handler's sync calls hold the runtime. Measured on `1ee5faf` today: 5 runs, 15/17, 15/17,
14/17, 14/17, 15/17. The text-change assert failed in 4 runs and the last-test-function assert in 3 (about 20 s per
run). On `f473de1`: **16/17 in 10 of 10 runs** with no timing assert failing (about 8.5 s per run). The one
remaining failure in each run is waitForExec().

### Item 3: navigation.js (spot-check, `f473de1`)

3 runs: **7/8, 7/8, 8/8** (`s14-r4-navigation-run1..3.txt`). The failing assert is the same one as in Round 2:
"response is consistent with the internal page" (subject `http://localhost:8092/`, expected `.../form`). Each run
takes about 61.5 s. Under a 60 s runner limit, three runs on `f473de1` and two on `1ee5faf` were killed at "Catch
resourceTimeout on No response" (host message `chromium disconnected unexpectedly`, which is how the host reports
SIGTERM). Those were not crashes. Not investigated further this round: unstable, about 2 failures in 3 runs.

### Gate and regressions (final code `f473de1`)

- **Gate** `./.kiro/hooks/scripts/run-tests.sh`: ALL TESTS PASS, **59** `PASS:` lines (58 + 10j), 0 FAIL, including
  "examples md5 unchanged" (`s14-r4-gate-final.txt`).
- **phantom suite check** (`--per-file`): **63 / 0 / 12** (`s14-r4-regression-phantom-suite-check.txt`).
- **html-pdf diagnostic:** **44 pass / 2 fail**, the two known items (`s14-r4-regression-html-pdf-diagnostic.txt`).
- **phantom-html-to-pdf verdict-style run with the eager-open preload:** **36 passing, exit 0**
  (`s14-r4-regression-phantom-html-to-pdf-verdict-style.txt`).
- **casper files:** frames.js 37/37, http_status.js **154/157** (the three 1xx asserts), popup.js 30/30,
  headers.js 5/5 (`s14-r4-reg-*.txt`). multiplepopups.js, wait.js and navigation.js are as above.

### Remaining blockers for the verdict round

1. **wait.js** `waitForExec()`: needs SHELL in the environment (a harness fact) and a `child_process` module that
   the bridge does not have (open design question). 16/17 is stable.
2. **navigation.js**: "response is consistent with the internal page" fails in about 2 of 3 runs. Not root-caused.
3. **http_status.js 1xx** (3 asserts) and **onerror.js** (V8 text): documented engine differences.
4. **~30 s stall** in some popup/multiplepopups runs (pre-existing). Harmless at the full-run harness's 180 s
   limit, but it makes run times uneven.
5. **CLI chunk** (34 files) NOT RUN (Python 2 member tooling).


## Verdict round (casperjs, final run pair): NO RECEIPT

Bridge: `4171c4b` (code) plus gate-script commit; HEAD before this round `9d0edf8`. Runs: `run-chunks.sh`,
67 selftest files, one per chunk, 180 s limit, `SHELL=/bin/bash` exported (the harness does not export it; stated in
`evidence/s14-v2/ENV-NOTE.txt`, `s14-v3/ENV-NOTE.txt`). Per-file results: `evidence/s14-v1/`, `s14-v2/`, `s14-v3/`
(`summary.tsv` each; raw `s14-v*.out`).

### Fix round (reviewed, kept)
The uncommitted fix-round code was reviewed and kept: new `gb-child.js` plus runtime/host/page wiring give
`require('child_process').spawn` (stdout/stderr `data`, `exit`, `kill`, pid 0 after exit, signal-killed exit code =
signal number). Page-requested main-frame navigations are announced before the evaluate reply returns (navigation.js
"response is consistent with the internal page"). Gate gained: syntax `gb-child.js`, check 10k
(`test/child-process-check.js`, new) and 10l (`test/child-nav-check.js`, from the fix round).
Gate: ALL TESTS PASS, **62** `PASS:` lines (`evidence/s14-v-gate-final.txt`; 61 on the code commit,
`s14-v-gate-after-fix.txt`, plus 10l).

### Runs
| Run | Bridge | Files | Executed | Passed | Failed | Dubious | Timeouts | Total |
|---|---|---|---|---|---|---|---|---|
| 1 (pre-fix, not counted) | `9d0edf8` | 67 | 1219 | 1213 | 6 | 0 | 0 | 476 s |
| 2 | `4171c4b` | 67 | 1242 | 1236 | 6 | 0 | 0 | 488 s |
| 3 | `4171c4b` | 67 | 1242 | 1236 | 6 | 0 | 0 | 471 s |

Runs 2 and 3 are identical in outcome: 64 files fully green; the same four files fail with the same counts.
(Run labels in the evidence are `s14-v1`, `s14-v2`, `s14-v3`.)

| File | Run 2 | Run 3 |
|---|---|---|
| casper/onerror.js | 0/1 (engine wording, carved out) | 0/1 |
| http_status.js | 154/157 (1xx, carved out) | 154/157 |
| casper/wait.js | 38/40: 2 failed | 38/40: 2 failed |
| casper/navigation.js | 8/8 | 8/8 |
| casper/multiplepopups.js | green | green |

wait.js failures (same two in both runs, not carved out):
1. `waitFor() can not run a last test function after timeout` (a 75 ms window, polled every 50 ms).
2. `shell script to trap TERM signal run and killed in more than 1500ms and in less than or equal to 1800ms`: got
   1820 ms (run 2) and 1856 ms (run 3). Alone, 3 further runs: 1802 ms (fail), 1925 ms (fail), pass.
waitForExec() itself now works (spawn, stdout, exit codes, kill, TERM-trap exit code 9 all pass). The two failures
are timing margins (the test allows 300 ms over the 1500 ms the script waits; the run ends 300-420 ms over). A
standalone script on the bridge (TERM at 500 ms, KILL 1000 ms later) sees the exit 7-12 ms after the KILL, so the
bridge's own delivery is not the overhead; the remainder is CasperJS's 50 ms poll steps and load on this machine
(load average about 3). I did not find a small obvious bridge fix, and the one fix attempt for this target was spent.

### Receipt decision
**No receipt.** Carved-out failures (onerror.js 1, http_status.js 3) stand. wait.js is not 17/17 (not all its
assertions pass) in both runs, and the brief excludes wait.js from the carve-out. rcpt-0007 not written; chain
unchanged.

### Invariants
Member package: 295 files md5-identical before and after (`s14-v-package-md5-before.txt`, `-after.txt`). Examples
md5 identical before and after (`s14-v-examples-md5-before.txt`; loadspeed `dec3a8a0...`, rasterize `e28e65e9...`,
injectme `a7308704...`; also gate check 10). CLI chunk (34 files): NOT RUN, `tests/clitests/runtests.py` is Python 2
member tooling that dies on Python 3.12; member files are not modified.

### Regressions (final code)
- phantom suite check `--per-file`: **63 / 0 / 12** (`s14-v-regression-phantom-suite-check.txt`).
- phantom-html-to-pdf verdict-style run with the eager-open preload: **36 passing**, exit 0
  (`s14-v-regression-phantom-html-to-pdf-verdict-style.txt`).
