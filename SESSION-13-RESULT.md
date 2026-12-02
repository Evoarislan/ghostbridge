# GhostBridge: Session 13 Result

- Member 5, phantom-html-to-pdf 0.8.3: **receipt rcpt-0006 written, status alive, with a harness condition.**
  The verdict is 36 of 36 in two identical runs only with
  `proofs/phantom-html-to-pdf-eager-open.js` preloaded in the mocha process.
  Without it the suite is not stable on Node v24.22.1 (see "The cause").
- Receipt chain: 5 records, head `590c11c3...fa5e`
  (`node proofs/receipt.js verify receipts/bridge-core.jsonl`: chain OK).
  rcpt-0005 (html-pdf) is still held and unwritten.
- Code commit: `e188d4ecdcf9434075a379d193cf1d3d896b1ef4` "Session 13 (code): ...". Docs commit follows it.
- Push: not attempted from the sandbox (no GitHub credentials, as in Session 12). Both commits are local only; the orchestrator pushes.
- SESSION-*-PROMPT files and `.gate-probe.out` left untracked.

## Method

Package from `npm pack` tarball (`phantom-html-to-pdf-0.8.3.tgz`), extracted to
`/home/hatch/gbtmp/s13/package`, `npm install --ignore-scripts`, run with
`GB_PHANTOM_BINARY=<repo>/bin/phantomjs` and
`NODE_OPTIONS="-r <repo>/proofs/phantom-html-to-pdf-substitute.js"` (verdict
runs add `-r <repo>/proofs/phantom-html-to-pdf-eager-open.js`). Package files:
18 of 18 byte-identical before and after (`s13-package-sha256-*`);
`test/temp/` is the only thing the suite writes. Exact commands per output file:
`s13-run-commands.txt`. For tracing, a scratch preload logged process start and
exit, `kill` calls, and the host's `acquire`/`lease`/`connect` timing in the
shim, host, warm daemon and mocha, plus a mocha reporter that logs test begin
and end (`s13-tool-*`; the preload is not part of the repo's bridge).

## Numbers

| Run | Pass | Fail | Reported |
| --- | --- | --- | --- |
| Session 8 record | 12 / 28 | 7 / 6 | 19 / 34 of 36 |
| BEFORE run 1 (bridge 0e89c1f) | 8 | 10 | 18 of 36 |
| BEFORE run 2 | 8 | 10 | 18 of 36 |
| After, bridge only, run 1 | 6 | 11 | 17 of 36 |
| After, bridge only, run 2 | 16 | 4 | 20 of 36 |
| Verdict run 1 (with preload) | 36 | 0 | 36 of 36 |
| Verdict run 2 (with preload) | 36 | 0 | 36 of 36 |

Verdict runs: identical per-test results, exit 0. 30 of 30 non-external tests
pass. The 6 external `https proxy` tests pass 6 of 6, which proves nothing
about the external hosts (below).

## Item by item

**1. Stability under the pool (traced).**
- What disconnects from what: nothing. Every "chromium disconnected
  unexpectedly" line is `gb-host.js:254`, the host's SIGTERM/SIGHUP handler,
  after phantom-workers killed a worker. In the passing traced run: 22 kills
  from `PhantomWorker.kill` (the suite's `conversion.kill()` calls), 2
  recycles, 1 dedicated-process timeout kill, 12 host exits with code 1 from
  that handler. No Chromium process died; the daemon's Chromium exited 0 after
  the mocha process ended; no `acquire`, `lease` or `connect` failed
  (`s13-trace-passing-run.log`).
- Candidate causes: daemon idle timeout, ruled out. A worker's lease keeps the
  daemon attached (it lived 66 s in the suite, against the 30 s idle limit).
  With `GB_WARM_IDLE_MS=500` a worker idle for 4 s kept its browser and served
  a conversion, and the daemon and every Chromium were gone about 1.5 s after
  the worker was killed (`s13-lifetime-worker-browser.txt`). So the lifetime
  already matches the worker's own. Lease closing under a worker: ruled out;
  contexts are per lease and a lease disposes only what it handed out. The
  suite mixes pool workers and dedicated spawns in one warm scope and works.
  Puppeteer timeouts: none appear in any traced or verdict output. Memory: low
  point 518 MB MemAvailable, swap 0 (`s13-trace-passing-run-machine.log`).
- The actual cause of the short summaries and the cascade of Timeouts, in order
  (failing traces `s13-trace-failing-run-{a,b}.log`):
  1. `conversion.js` and `serverStrategy.js` return `fs.createReadStream(pdf)`.
  2. The test calls `done()`; the next test's `beforeEach` runs `rmDir` and
     deletes the pdf. Node 15+ opens a ReadStream on `process.nextTick`, after
     `done()` returned into mocha, so `rmDir` often wins and the stream emits
     an unhandled `ENOENT`.
  3. Mocha 2.5 blames whichever test is running (the failures that last 2 ms),
     or, between tests, treats it as an error "outside the suite" and ends the
     run (the 18-of-36 summaries).
  4. The test that mocha blamed moves on at once. The conversion it started is
     still running when the next `rmDir` deletes its input html, so the
     worker never finishes and the pool reports `Timeout` after 10 s; a
     failed assertion inside the pool's callback is swallowed by
     phantom-workers' `try/catch`, which also shows as a 15 s mocha timeout.
  5. Pool recycles overlap and a restarted worker can miss the pool's start
     budget ("could not start all workers", seen once).
- The same race reproduces with no GhostBridge in a pure Node script: 317 of
  400 `ENOENT` on an idle machine, 271 of 400 with four busy cores, 0 of 400
  when the open is done first (`s13-race-repro.txt`).
- Fix: none in the bridge; the bridge is not what opens the stream. Added
  `proofs/phantom-html-to-pdf-eager-open.js`, an optional preload for the
  mocha process only that makes `fs.createReadStream` open the file
  synchronously first (the pre-Node-15 timing). If the file does not exist,
  the real call runs unchanged. This changes the test environment, not the
  member's files and not the bridge, and it is what the verdict depends on.
  It is named in the receipt's oracle and scope.

**2. Timeouts.**
- Dedicated-process spawn, suite run, medians: shim to host spawn 0.22 s, host
  Node start 0.14 s, host requires through warm `acquire` 0.61 s, lease 0.003
  s, connect 0.04 s, script, render and exit 1.0 s, total 2.2 s
  (`s13-timing-dedicated-spawn-phases.txt`; its first five rows are the long-
  lived pool workers and their totals are their lifetimes).
- Same conversion by itself (`s13-timing-idle-vs-loaded.txt`): idle,
  dedicated 1.6 s warm and 2.9 s cold; pool 0.24 s warm per conversion and
  3.9 s for the first (two workers starting). With four busy-loop processes on
  the four cores: dedicated 5.6 s warm and a 10 s Timeout for the first; pool
  5.5 s first, one "could not start all workers" and one ECONNREFUSED.
- Warm single worker start 0.62-0.69 s; two at once 1.5-2.2 s each; four at
  once 4-5 s each (`s13-timing-worker-start.txt`). So a
  concurrent pool start costs more than the sum of its parts on this 4-core
  VM, mostly CPU. The pool's start budget is 50 polls of 100 ms.
- Conclusion: the Session 8 dedicated-process timeouts and pool timeout were
  the race cascade above plus machine load, not a bridge defect. The warm
  scope shares one daemon (1 daemon for the whole suite), so the pool does not
  multiply Chromium startup. I changed nothing for timing. The pre-started
  host per scope (Session 12's design question) is still open.

**3. Cookies test.** Still failed after Session 12's cookie fix, for a different
reason: the package calls `page.addCookie({name, value, path})` with no domain,
then opens a `file:` URL and reads `document.cookie`. The bridge returned false
for a cookie without a domain, and Chromium keeps no `file:` cookies (CDP
refuses a `file:` URL; `--enable-file-cookies` does nothing in this build,
tested). Both strategies failed on assertion content (the pool showed it as a
15 s timeout because phantom-workers swallows the assertion). Fix in
`gb-page.js` (`cookieOp` holds domain-less cookies; `installFileCookies`
serves them to `file:` documents as `document.cookie`) and one call in
`gb-host.js` `open`. Gate check `test/file-cookie-check.js`, step 10f: before
`FILE COOKIE FAIL`, after `FILE COOKIE OK`
(`s13-gate-check-file-cookie-before-after.txt`). Decision stated plainly:
PhantomJS gives a domain-less cookie to whatever page opens next; I limited the
bridge's version to `file:` documents, because that is the only case the suite
and the spec cover. A domain-less cookie on an http page is still not stored.

**4. `trim logs for long base64 encoded images`.** It passed in both BEFORE runs.
The ENOENT on the output pdf recurred in both bridge-only after runs: run 2
(`Uncaught Error: ENOENT ... test/temp/<id>.pdf`, attributed to this test) and
run 1 (a pool `Timeout` after earlier ENOENTs), and it never appears with the
preload. Same cause as item 1: the ReadStream/rmDir race, not a bridge
defect. Its conversion takes 0.3-0.4 s in the verdict runs. No separate fix.

## External tests

The 6 tests load `https://jsreport.net/img/home.jpg` or
`https://wrongwrongXXX.net/...`. Chromium through the shim still gets
`net::ERR_TUNNEL_CONNECTION_FAILED`; curl gets 200
(`s13-external-hosts.txt`). Session 12's finding stands: the sandbox proxy
denies Chromium. Nothing was built to get around it. The tests pass 6 of 6
anyway because they assert only `numberOfPages == 1`; that is not evidence the
hosts were reached, and the receipt says so.

## Gate and regression checks

- Gate `./.kiro/hooks/scripts/run-tests.sh`: exit 0, ALL TESTS PASS, 55
  `PASS:` lines (54 + 10f) (`s13-gate-log.txt`).
- Examples md5 before and after: loadspeed `dec3a8a0beb2f52a773c005af9cb4eb8`,
  rasterize `e28e65e99642d8fbc8e987c4bb59248f`, injectme
  `a73087039164958442a44716004121d4`, unchanged.
- phantom suite check (`--per-file`): 63/0/12 expected. Session 13 code: 62/1,
  63/0, 62/1. Session 12 bridge (stash): 62/1, 63/0, 63/0. Same one-test
  failure in `phantom.test.js` at both; the failing test's name was not
  captured and the cause is open. Single-file `phantom.test.js` runs pass 9 of 9
  three times. Treated as an existing flake, not shown to be mine, not
  explained.
- node-webshot suite check (ImageMagick wrappers on PATH): 18 pass, 10 fail,
  the same 10 external-host failures as Session 12.
- html-pdf diagnostic (`load external js` skipped in memory): 44 pass, 2 fail
  (callPhantom timing, frame flattening). No worse than Session 12.

## Open items

- The bridge prints "chromium disconnected unexpectedly" when it receives an
  intentional SIGTERM. Left as is (warm and cold paths print the same text by
  design); owner decision.
- The one-test flake in the phantom suite check.
- The verdict needs the eager-open preload. A machine on Node < 15 would not.
  Whether a receipt that depends on a harness preload should stand is the
  project owner's call; the receipt text says it plainly.
- Pre-started host per warm scope (startup cost).

## Independent check

A fresh-context validation pass (no file edits) found two issues, both
addressed: the verdict evidence did not record its command line (added
`s13-run-commands.txt`), and the receipt scope had to name the preload and the
unstable bridge-only numbers (it does). It also noted that the bridge change
did not cause the 36/36; that is stated above.

## Evidence (members/phantom-html-to-pdf/evidence/, all s13-*)

`npm-test-before-run{1,2}`, `npm-test-after-bridge-only-run{1,2}`,
`npm-test-verdict-run{1,2}`, `run-commands`, `race-repro`,
`trace-failing-run-{a,b}{,-mocha}`, `trace-passing-run{,-mocha,-machine}`,
`timing-dedicated-spawn-phases`, `timing-idle-vs-loaded`, `timing-worker-start`,
`lifetime-worker-browser`, `external-hosts`,
`gate-check-file-cookie-before-after`, `gate-log`, `examples-md5-{before,after}`,
`package-sha256-{before,after}`, `regression-phantom-suite-check-{run1,run2,run3,head-bridge}`,
`regression-node-webshot-suite-check`, `regression-html-pdf-diagnostic`,
`receipt-payload.json`, and `tool-*` (trace preload, mocha reporter, race
repro, lifetime, timing, worker-start and phase scripts).
