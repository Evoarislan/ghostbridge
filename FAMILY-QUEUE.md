# GhostBridge Family Work Queue

The locked family (GHOSTBRIDGE-LOCK.md), in work order. Facts are
from the pre-build autopsy (autopsies/ghostbridge.md, verified Nov 11,
2026, npm registry + GitHub API). Every member's gate is the same:
its own test suite passing under GhostBridge in a clean environment,
receipt written (BRIEF Section 8). Member code is never modified;
all surgery is in GhostBridge, and the "surgery class" below names
the GhostBridge surface each member exercises.

Family demand at autopsy: ~668k npm downloads/week across the eight,
~2.74M/month. Two demand engines carry the story (phantomjs-prebuilt,
html-pdf, karma-phantomjs-launcher); the rest are structural.

## Queue at a glance

| # | Member | Downloads/wk | Suite | Surgery class |
|---|--------|-------------|-------|---------------|
| 1 | phantomjs-prebuilt | 384,062 | 3 smoke files | Distribution / CLI compat |
| 2 | phantom | 22,412 | Jest, 9 files | Spawn-target / bridge protocol |
| 3 | karma-phantomjs-launcher | 110,861 | 1 spec + integration | Capture contract |
| 4 | html-pdf | 146,257 | tap, 6 files | Render pipeline (PDF) |
| 5 | phantom-html-to-pdf | 1,266 | 2 files | Legacy-installer + worker pool |
| 6 | node-webshot | 64 | 17 test paths | Screenshot render |
| 7 | spooky | 90 | tests/ tree, mocha + cucumber | Process contract (spawns CasperJS) |
| 8 | casperjs | 3,342 | 163 test files | In-runtime framework hosting |

## 1. phantomjs-prebuilt (distribution root)
- STATUS: VERIFIED (scoped), 2026-11-17. Receipt rcpt-0001 in
  receipts/bridge-core.jsonl; details in
  members/phantomjs-prebuilt/RESURRECTED.md and its evidence/ folder.
  Evidence: with the GhostBridge shim substituted for the package's
  `path` export (installed with --ignore-scripts, package files
  untouched), the package's exec() helper ran loadspeed, rasterize PNG
  and injectme (all exit 0), plus the package's exit.js (exit 123) and
  loadspeed.js. The package's own nodeunit suite: 4/12 pass before, 7/12
  after. NOT green: --version, CLI options (--webdriver, --bogus), an
  external-internet test, an installer-artifact test. Scope matches the
  Proof of Life defined below ("launches and the bundled example scripts
  run"); it is not a full-suite pass.
- Repo: github.com/Medium/phantomjs (archived). npm 2.1.16, Nov 2017;
  last master commit Jul 2019. License: Apache-2.0 (npm metadata);
  the PhantomJS 2.1.1 binary it ships is BSD-3-Clause.
- Role: it IS the distribution: it downloads and exposes the binary
  path every other member spawns. Resurrecting it means GhostBridge
  provides a drop-in `phantomjs` executable at that path.
- Suite and how it runs: thin smoke level, 3 files under `test/`
  (tests.js, exit.js, loadspeed.js), executed with the binary.
  Survivable for an installer: its Proof of Life is "the drop-in
  launches and the bundled example scripts run," recorded as such.
- Surgery class: distribution / CLI compat. CLI contract, exit codes,
  stdout/stderr behavior of the dead binary, minus its crashes.
- Death evidence (spike): stock binary fails out of the box on a
  modern system (OpenSSL libproviders crash), and with the known
  workaround silently produces nothing against modern sites.

## 2. phantom (Node bridge API)
- STATUS: VERIFIED (Session 6, 2026-11-17). Own Jest suite under
  the GhostBridge shim: 63 pass, 0 fail, 12 skipped of 75 (7 files, none
  aborted). Before (no binary): 4 pass, 50 fail, 8 skipped, and
  phantom.test.js aborted. Oracle (real PhantomJS 2.1.1): 63 pass, 0
  fail, 12 skipped. The two Session 5 failures were fixed in
  d8c209a: browser-generated favicon fetches are filtered from
  resource events, and setProxy works (proxy-URL path fix plus the
  HttpsUpgrades launch flag). Muse re-ran the AFTER suite
  independently and reproduced 63/0/12 exactly. Receipt rcpt-0002.
  Details: members/phantom/RESURRECTED.md (supersedes
  NOT-VERIFIED.md, kept in git history).
- Repo: github.com/amir20/phantomjs-node (archived). npm 6.3.0,
  Aug 2019; last commit Dec 2019. License: ISC. npm deprecation:
  "This package is no longer maintained."
- Relationship: direct npm dependency on phantomjs-prebuilt. It
  spawns the binary running its own bridge script and talks to it;
  GhostBridge must answer that handshake from the host side.
- Suite and how it runs: real suite, Jest under `src/__tests__/`
  (9 files, incl. command.test.js, index.test.js), `npm test`.
- Surgery class: spawn-target / bridge-protocol compat. Point the
  spawn at GhostBridge via phantom's own configuration only.

## 3. karma-phantomjs-launcher (capture contract)
- STATUS: VERIFIED (Session 6, 2026-11-17). Real Karma v6.4.4
  integration run: the launcher captured the GhostBridge shim as its
  PhantomJS browser and 4 of 4 specs executed SUCCESS, exit 0.
  Before (no binary): the launcher crashed (TypeError, path null).
  The captured browser self-reports as "Chrome Headless" (the shim
  is Chromium underneath); the oracle is the Karma run, not the
  browser label. Receipt rcpt-0003. Details:
  members/karma-phantomjs-launcher/RESURRECTED.md.
- Repo: github.com/karma-runner/karma-phantomjs-launcher (archived).
  npm 1.0.4, Mar 2017; last commit Jun 2017. License: MIT.
- Relationship: direct npm dependency on phantomjs-prebuilt, peer
  dependency on karma. It launches the binary with a capture script
  that runs inside PhantomJS and connects back to the Karma server.
- Suite and how it runs: exactly ONE spec file (test/add.spec.js).
  HONESTY CAVEAT (lock file): a launcher's real oracle is the
  integration run, and always was: Karma boots, the launcher
  captures GhostBridge's Chromium, a spec executes and reports.
  Proof of Life is that integration run plus the one spec.
- Surgery class: capture contract: binary resolution (prebuilt path,
  PHANTOMJS_BIN) plus the in-runtime capture script surface
  (webpage, system.args, phantom globals).

## 4. html-pdf (HTML to PDF)
- STATUS: NOT VERIFIED (Session 12b, 2026-12-03). No receipt (rcpt-0005 not
  written). Scoped run with only `load external js` carved out by
  proofs/html-pdf-skip-external-js.js, 2 identical runs: 44 pass, 2 fail
  (callPhantom warm conversion exceeds the 2000 ms window even at idle;
  localUrlAccess 5-page count needs PhantomJS frame flattening, which Chromium
  print lacks). Gate ALL TESTS PASS. Details: members/html-pdf/NOT-VERIFIED.md,
  SESSION-12B-RESULT.md.
  Earlier, Session 12 (2026-12-02). No receipt. `npm test`, 2
  identical after runs: 35 pass, 2 fail, 12 not run, crash at
  test/index.js:194 (`load external js`: the sandbox proxy denies Chromium's
  CONNECT to code.jquery.com, 403 policy_denied; environment, not bridge).
  Before (bridge at 6149e19): the same 35/2/12. A diagnostic run with that
  test skipped in memory: 44 pass, 2 fail. Fixed: cookies on the iframe
  request (test passes 3/3) and file: iframes in a localUrlAccess setContent
  page (they load). Still failing: callPhantom timing (warm conversions
  2177-2444 ms today; the warm scope is already shared, so the cost is
  per-spawn process startup under memory pressure) and the 5-page
  localUrlAccess assertion (needs PhantomJS frame flattening, a new design
  call). Details: members/html-pdf/NOT-VERIFIED.md, SESSION-12-RESULT.md.
  Session 8 (2026-11-21; Session 7 record below). Session 8
  `npm test`, 2 identical runs: 39 pass, 1 fail, 9 not run, crash in test 11
  (`load with cookies js`: SameSite cookie dropped on the iframe request).
  Remaining: callPhantom timing (still outside 1-2 s on the cold first
  conversion), the cookie crash, and the localUrlAccess file:// iframe test
  never reached. The per-page header test now passes. No receipt.
  Session 7: own `npm test` (tape,
  49 planned assertions in 17 tests): before (no binary) 6 pass, 0 fail,
  crash in test 3; after (shim) 29 pass, 2 fail, crash in test 11
  (identical in 2 runs), so 18 assertions never ran. Failing:
  callPhantom timing (conversion 4.2-5.9 s against a 1-2 s window; shim
  startup about 3 s) and the per-page first/3rd/last header (Chromium
  prints one header template for all pages). A diagnostic run that
  skipped those tests found two more: a cookie dropped by Chromium's
  default SameSite=Lax, and a file:// iframe blocked in a setContent
  page. No receipt. Details: members/html-pdf/NOT-VERIFIED.md. Bridge
  commit: see SESSION-7-RESULT.md.
- Repo: github.com/marcbachmann/node-html-pdf (archived). npm 3.0.1
  and last default-branch commit both May 2021 (the repo's 2024
  pushed_at is side-branch/renovate pushes only). License: MIT.
- Relationship: direct npm dependency on phantomjs-prebuilt. It
  spawns the binary with its own bridge script (webpage + paperSize
  + render to PDF).
- Suite and how it runs: tap suite, 6 files under `test/`, `npm test`.
- Surgery class: render pipeline. Chromium print-to-PDF must honor
  the page settings html-pdf passes (paperSize, borders, header/
  footer templates where its suite exercises them).
- HONESTY NOTE: this package's own npm deprecation message says
  "migrate your projects to a newer library like puppeteer." A
  migration pointer is not a drop-in (html-pdf's API died with the
  pointer), and the write-up says exactly that, never "nobody was
  ever pointed anywhere."

## 5. phantom-html-to-pdf (youngest corpse)
- STATUS: VERIFIED with a stated harness condition (Session 13, 2026-12-02). Receipt
  rcpt-0006. Own `npm test` (mocha, 36 tests, package files byte-identical
  before and after): before (bridge at 0e89c1f) 8 pass / 10 fail, 18 of 36
  reported, twice; after, with proofs/phantom-html-to-pdf-eager-open.js
  preloaded, 36 pass / 0 fail, 36 of 36 reported, identical in two runs (30
  non-external pass 30 of 30; the 6 external https tests also pass, but only
  assert a page count while Chromium is refused by the sandbox proxy, so they
  prove nothing about the external hosts). Without the preload the suite is
  unstable on Node 24 (6/11 and 16/4 with the new bridge): the member's tests
  race `fs.createReadStream` (lazy open since Node 15) against the next
  test's rmDir, reproduced in pure Node. The one bridge fix: domain-less
  cookies reach `file:` documents. Open: the bridge prints "chromium
  disconnected unexpectedly" on an intentional SIGTERM; an intermittent
  one-test failure in the phantom suite check (also at the Session 12 bridge).
  Details: members/phantom-html-to-pdf/RESURRECTED.md, SESSION-13-RESULT.md.
  Earlier: NOT VERIFIED (Session 8, 2026-11-21; Session 7 record below). Session 8
  `npm test`, 2 runs: 12 pass / 7 fail (19 of 36 reported), then 28 pass /
  6 fail (34 of 36 reported). Unstable, with repeated "chromium disconnected
  unexpectedly". The 6 external-https tests are reported separately (run 2:
  4 pass, 2 fail). `webserver` and `onInitialized` now exist. No receipt.
  Session 7: own `npm test` (mocha,
  36 tests): before (no binary) 0 passing, 36 failing; final after
  (shim) 3 passing, 26 failing, and mocha ended after 29 tests (earlier
  after runs: 1/37 and 4/28). Blockers: the `webserver` module (all
  phantom-server tests), `page.onInitialized` (injectJs, waitForJS),
  `networkRequest.abort/changeUrl` in onResourceRequested, 6 tests
  needing external https hosts, and conversion speed against the 10 s
  timeout. Legacy path coverage works: the resolved package is
  `phantomjs` 1.9.20 (not 2.1.7 as written below), substituted in
  memory along with phantomjs-prebuilt. No receipt. Details:
  members/phantom-html-to-pdf/NOT-VERIFIED.md.
- Repo: github.com/pofider/phantom-html-to-pdf (archived). npm 0.8.3
  and last commit both Jul 2023: 3.3 years dead, the least margin
  over the 2+ year gate of any member. If a rules reading ever
  challenges a slot, this is the first swap candidate (bench:
  svg2png). License: MIT.
- Relationship: direct npm dependencies on `phantomjs` (the LEGACY
  binary-installer package, 2.1.7, 2016, not phantomjs-prebuilt)
  and on `phantom-workers`, which itself depends on `phantomjs`.
  The drop-in binary must cover the legacy package path too.
- Suite and how it runs: thin but present, `test/test.js` plus an
  injectJs fixture (2 files), via `npm test`.
- Surgery class: legacy-installer compat + worker pool: repeated
  spawn/convert cycles through phantom-workers, conversion recipes
  (webpage, system, injectJs) served by the runtime.

## 6. node-webshot (screenshots; weakest member)
- STATUS: VERIFIED (scoped), Session 9, 2026-11-22. Receipt rcpt-0004.
  Own `npm test` (mocha, 28 tests, member files byte-identical before and
  after): before (no binary) 2 pass / 26 fail; after (shim) 18 pass / 10
  fail, identical in two runs. All 10 failures render google.com or
  example.com and need internet (none from local fixtures); they are
  reported separately, not as bridge failures. Four more tests pass without
  saying anything about rendering (an unreachable host looks like the
  expected error). Supplementary local-server run of the same calls: 10
  pass, 1 known gap. Known gaps, not fixed: `page.customHeaders` is
  ignored by the bridge, `zoomFactor` is not applied. One bridge fix:
  `phantom.exit` after `page.close` could stall 3 s (gate check 9k). The
  suite needs ImageMagick `identify` (and Ghostscript for the PDF test).
  Muse's independent verification is still pending. Details:
  members/node-webshot/RESURRECTED.md, SESSION-9-RESULT.md.
- Version correction: 1.0.4, published 2020-05-30 (npm `time`); repo
  master `e3a5cbf`, 2020-05-30.
- Repo: github.com/Grace951/node-webshot. npm 1.0.4, May 2020; last
  commit May 2020. The registry lineage is entirely the Grace951
  fork (1.0.0 Dec 2017 to 1.0.4); the original brandonwamboldt repo
  now 404s. (The concept file's "0.18.0, 2018" was wrong; the
  autopsy figures here are the ones to quote.)
- Relationship: direct npm dependency on phantomjs-prebuilt; spawns
  the binary with a render script and streams the capture out.
- Suite and how it runs: 17 paths under `test/` (core.js + fixtures),
  via `npm test`.
- Surgery class: screenshot render. Capture options (window size,
  shot size, quality, stream vs file) honored by Chromium capture.
- Proof of Life oracle: structural only (output exists, format,
  dimensions as requested, non-blank). Pixel equality is never a
  pass criterion, here or anywhere in this project.
- HONESTY CAVEAT (lock file): license is MIT as declared in npm
  metadata, but the fork repo has no LICENSE file GitHub can
  detect: the weakest license evidence in the family. Demand is
  negligible (64/wk); this is a structural member. Do not over-claim
  either point in public copy.

## 7. spooky (CasperJS from Node)
- STATUS: NOT VERIFIED (Session 10, 2026-11-22; updated Session 11,
  2026-11-25). Own mocha suite (79 tests) with the shim as CasperJS's
  PhantomJS. Session 11 re-run on the current tree: `1 of 79 failed`, the
  `bootstrap/emit "before each" hook` (4000ms timeout). Mocha 1.3.2 ends
  the run on a failed hook, so the real figure is 2 pass, 1 hook failure,
  76 not run (Session 10's "78 pass" was wrong on that point). The hook
  cause is traced (V8 `Function.prototype.toString` keeps the space in
  `function create (options)`, which tiny-jsonrpc cannot parse; the child
  also needs 17.5 to 20.6 s to start against a 4 s budget); one real
  bridge gap (timers after `phantom.exit()`) was fixed on the way. No
  receipt; casperjs (#8) is not verified either. See
  members/spooky/NOT-VERIFIED.md, members/spooky/evidence/hook-diagnostic/,
  SESSION-11-RESULT.md.
- Repo: github.com/WaterfallEngineering/SpookyJS. npm 0.2.5,
  Nov 2014 (11+ years); last commit May 2016. License: MIT. README
  carries an explicit "No Maintenance Intended" badge.
- Relationship, stated exactly (HONESTY CAVEAT, lock file): spooky
  has NO npm dependency edge to this family. Its README lists
  PhantomJS >= 1.9 and CasperJS >= 1.0 as install prerequisites; it
  drives CasperJS by spawning it as a child process. Path:
  spooky -> (process spawn) CasperJS -> (runs on) PhantomJS.
  The Living Graph draws this edge as a process contract.
- Suite and how it runs: `tests/` tree plus mocha and cucumber dev
  dependencies; `npm test` runs `make test` (30 test/feature paths).
- Surgery class: process contract: the spawn, the stdio bridge to
  the CasperJS child, and error propagation.
- Ordering note: spooky sits at #7 per the lock, but its Proof of
  Life receipt is written only after #8 verifies the CasperJS layer
  it spawns. If CasperJS fails, spooky stays dead with that reason.

## 8. casperjs (the finale)
- STATUS: NOT VERIFIED (Session 14 verdict round: two identical full 67-file runs on `4171c4b`, 1242 executed,
  1236 passed, 6 failed, 0 dubious, 0 timeouts; the failures are the carved-out onerror.js 1 and http_status.js 1xx 3,
  plus wait.js 2 (timing assertions, not carved out), so no receipt, rcpt-0007 not written. child_process.spawn and
  the navigation announcement landed; gate 62 PASS; regressions phantom 63/0/12, phantom-html-to-pdf 36/36. CLI chunk
  (34 files) NOT RUN: Python 2 member tooling. See SESSION-14-RESULT.md "Verdict round".) Earlier: Rounds 1-4 of the
  finale, Session 14, no receipt. Round 4 (local `f473de1`): multiplepopups.js fixed. CasperJS's fs lookups now take
  37 sync calls per run instead of 1622 (`fs.absolute` is computed in the runtime; isFile/exists/isDirectory use
  per-turn directory listings, gate check 10j). No assertion failed in 20 runs; 18 of them completed under a 60 s
  limit. wait.js is a stable 16/17 (10/10 runs). waitForExec() is not a bridge environment fault: the harness does
  not export SHELL, and with SHELL set the step needs a `child_process` module the bridge lacks (open question).
  navigation.js 7/8, 7/8, 8/8. Gate 59 PASS. Regressions: phantom 63/0/12, html-pdf 44/2,
  phantom-html-to-pdf 36/36, frames 37/37, http_status 154/157, popup 30/30. Round 3 (local `cea3608`): the wait.js and http_status.js timeouts are fixed (16/17 and
  15/17; 154/157, with the 3 1xx asserts left because Chromium exposes no 1xx status). agent.js passes with the
  PhantomJS 2.1.1 default UA (orchestrator decision). Intermittent popup.js and viewport.js failures, present
  since before Round 3, are fixed. multiplepopups.js still fails in most runs (timing race from the sync-call cost,
  open question). Gate 58 PASS. Regressions: phantom 63/0/12 (62/1/12 in one of two runs), html-pdf 44/2,
  phantom-html-to-pdf 36/36. Round 2 (HEAD `eec76d6`): dialogs, popups, key modifiers, isWebPage, headers/UA
  plumbing, .json require, evaluate function args, binary fs, document status and page.url landed. A 67-file run
  on HEAD was cut off by a VM restart after 59 files: 53 green, 3 failing (agent: default UA has no PhantomJS
  token; onerror: V8 error text; navigation: 7/8), 3 timed out. Two of the timeouts are Round 2 regressions:
  wait.js (from 16310e3) and http_status.js (from f88f1ba), both `chromium disconnected unexpectedly`. Fixing
  them comes before the verdict round (two identical full 67-file runs). Gate 57 PASS. Regressions
  unchanged: phantom 63/0/12 (62/1/12 in 2 of 3 runs, unidentified index.test.js failure), html-pdf 44/2,
  phantom-html-to-pdf 36/36. Session 11 record: own selftest, one file per
  chunk, 67 suite files, two full after runs with identical per-file
  results: 36 files green, 19 with failures, 1 dubious (`resources.js`),
  11 timed out at 180 s; across the 56 files that printed a summary, 695
  assertions executed, 651 passed, 44 failed, 1 dubious. The 34-file CLI
  chunk (42 methods) did not run: `tests/clitests/runtests.py` is Python 2
  code and dies with a TypeError on Python 3.12 (member tooling, not the
  bridge). Blockers: page-initiated navigation hang
  (`page.switchToMainFrame` not allowed inside `page.onInitialized`) and
  missing bridge surfaces behind 19 failing files (dialogs, popups, frames, key
  modifiers, custom headers, and others). Receipts rcpt-0005 and
  rcpt-0006 held; chain unchanged at 4 records. 162 files under `tests/`,
  not 163. Details: members/casperjs/NOT-VERIFIED.md,
  SESSION-11-RESULT.md.
- Repo: github.com/casperjs/casperjs (archived). npm 1.1.4,
  May 2017; last commit Apr 2020. License: MIT per the repo LICENSE
  (the npm license field is blank; cite the repo). 7,153 stars.
- Relationship: runtime-host, not an npm dependency (the npm package
  has zero dependencies because CasperJS is not a Node library: it
  executes INSIDE PhantomJS). README, first paragraph: "CasperJS is
  a navigation scripting & testing utility for PhantomJS and
  SlimerJS." No PhantomJS, no CasperJS.
- Suite and how it runs: the strongest oracle in the family, 163
  files under `tests/` (unit suites + CLI tests), run through
  CasperJS's own test runner hosted in gb-runtime.
- Surgery class: in-runtime framework hosting. Its bootstrap, the
  `casper` module (navigation steps, evaluate-heavy), and the
  `tester` module all execute inside gb-runtime; this member is why
  the in-page directive is load-bearing. Pass rate is published
  whatever it is.
- Narrative check (autopsy): neither CasperJS nor PhantomJS ever
  named a successor; SlimerJS is a dead co-host, not a successor.
  PhantomJS's archiving announcement (issue #15344, Mar 2018) names
  none and tells improvers to fork. Headless Chrome was an obituary
  rationale, not a designation, and no modern tool runs these
  scripts unmodified. That gap is the claim.

## Bench (verified substitutes, autopsy)
- svg2png: direct phantomjs-prebuilt dependency, dead since Dec 2016,
  20,834/wk, WTFPL. Test suite presence UNVERIFIED: check before
  slotting in.
- karma-phantomjs-shim: MIT, 2017, 6,115/wk; runtime pairing with
  the launcher, no dependency edge.
- node-horseman: MIT, 2017, one hop via node-phantom-simple, 410/wk.
