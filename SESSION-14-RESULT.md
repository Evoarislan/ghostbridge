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
