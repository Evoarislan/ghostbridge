# phantom-html-to-pdf: RESURRECTED, with a stated harness condition (Session 13, 2026-12-02)

Package: `phantom-html-to-pdf` 0.8.3 (github.com/pofider/phantom-html-to-pdf,
archived, MIT). It converts HTML to PDF through `phantom-workers` 0.6.0, a
pool of long-lived PhantomJS web-server workers, or through one PhantomJS
process per conversion. The suite is `npm test` (mocha, 36 tests: 14
phantom-server, 14 dedicated-process, 8 extra options), run from the extracted
npm tarball after `npm install --ignore-scripts`. The package resolves the
legacy `phantomjs` 1.9.20 installer; the shim is substituted for its `path`
and for `phantomjs-prebuilt`'s in memory
(`proofs/phantom-html-to-pdf-substitute.js`). No package file is edited: the
18 files are byte-identical before and after
(`evidence/s13-package-sha256-{before,after}.txt`).

This file supersedes `NOT-VERIFIED.md` (Sessions 7-8), which stays in git
history.

## Read this first: the result depends on a test-harness preload

The 36-of-36 result below was obtained with
`proofs/phantom-html-to-pdf-eager-open.js` preloaded in the mocha process.
Without it, the suite does not give a stable result on this machine (Node
v24.22.1), and the cause is in the member's tests, not in the bridge:

- The package returns `fs.createReadStream(output.pdf)` from its conversion
  callback and the test calls `done()` at once. The next test's `beforeEach`
  (`rmDir`) deletes `test/temp/*`. Since Node 15 a ReadStream opens its file
  on `process.nextTick`, after `done()` has returned into mocha, so `rmDir`
  often wins. The stream then emits an unhandled `ENOENT`. Mocha 2.5 blames
  the next test, or ends the run early ("Uncaught error outside test suite",
  which is the short summary seen in Sessions 7-8). The conversion that the
  next test has already started loses its input files to `rmDir`, and the pool
  reports `Timeout`.
- The same race reproduces in a 25-line Node script with no GhostBridge and no
  PhantomJS: 317 of 400 iterations hit `ENOENT` on an idle machine, 271 of 400
  with the four cores busy (`evidence/s13-race-repro.txt`).
- The preload makes `fs.createReadStream` open the file first (as Node before
  15 did) and only in the mocha process. It touches neither the package nor
  the bridge.

Without the preload, with the Session 13 bridge: 6 pass / 11 fail (17 of 36
reported) and 16 pass / 4 fail (20 of 36 reported). The record before
Session 13 was the same kind of result. So "the suite as shipped passes on
current Node" is not what this receipt says.

## Counts (mocha's own summary, outputs in `evidence/`)

| Run | Pass | Fail | Reported | Notes |
| --- | --- | --- | --- | --- |
| Before, run 1 (bridge at 0e89c1f) | 8 | 10 | 18 of 36 | `s13-npm-test-before-run1.txt` |
| Before, run 2 | 8 | 10 | 18 of 36 | `s13-npm-test-before-run2.txt` |
| Bridge-only after, run 1 (no preload) | 6 | 11 | 17 of 36 | `s13-npm-test-after-bridge-only-run1.txt` |
| Bridge-only after, run 2 (no preload) | 16 | 4 | 20 of 36 | `s13-npm-test-after-bridge-only-run2.txt` |
| Verdict run 1 (with preload) | 36 | 0 | 36 of 36 | `s13-npm-test-verdict-run1.txt` |
| Verdict run 2 (with preload) | 36 | 0 | 36 of 36 | `s13-npm-test-verdict-run2.txt` |

The two verdict runs have identical per-test results. Exact commands:
`evidence/s13-run-commands.txt`.

External tests: the 6 `https proxy` tests load `https://jsreport.net/...` and
`https://wrongwrongXXX.net/...`. They pass in both verdict runs (6 of 6), but
they only assert a page count, and Chromium in this sandbox is refused by the
egress proxy (`net::ERR_TUNNEL_CONNECTION_FAILED`, a 403 policy answer; curl
gets 200, `evidence/s13-external-hosts.txt`). The passes therefore do not show
that the external hosts were reached, and they are not counted as evidence.
No relay, forward proxy or credential injection was built. The 30 non-external
tests pass 30 of 30.

## What was broken and what changed

1. **Domain-less cookies (`include user defined cookies in http requests`,
   both strategies).** The package calls `page.addCookie({ name, value,
   path })` with no domain, then opens a `file:` page and checks
   `document.cookie`. The bridge refused a cookie without a domain, and
   Chromium keeps no cookies for `file:` URLs at all (`Network.setCookie`
   rejects them, and `--enable-file-cookies` has no effect in this build).
   Fix (`gb-page.js`, one call in `gb-host.js`): domain-less cookies are held
   in the run's jar, listed by `phantom.cookies`, and served as
   `document.cookie` to `file:` documents by a document-start script that is
   installed before each `page.open`. The Session 12 cookie path for cookies
   with a domain is unchanged. Gate check `test/file-cookie-check.js` (step
   10f): fails at 0e89c1f, passes now
   (`evidence/s13-gate-check-file-cookie-before-after.txt`). This is an
   emulation of PhantomJS behavior that Chromium has no native form of; it
   is limited to `file:` documents.
2. **Instability, short summaries, "chromium disconnected unexpectedly",
   `trim logs...` ENOENT, worker-pool timeouts.** Traced, and caused by the
   test race above, not by the bridge; see "What the trace showed" below. No
   bridge change was needed or made for them.

## What the trace showed

Captured with a scratch preload that logs every process's start and exit,
every `kill`, and the host's warm `acquire`, `lease` and `connect` calls
(`evidence/s13-tool-*`, `s13-trace-*`).

- Every "chromium disconnected unexpectedly" line in the passing run is the
  host's SIGTERM handler (`gb-host.js:254`) after phantom-workers killed a
  worker (22 kills by `PhantomWorker.kill` from the suite's `conversion.kill()`
  calls, 2 recycles, 1 dedicated-process timeout kill). No Chromium process
  exited during any run; the one daemon's Chromium exited 0 after the mocha
  process ended. No `acquire`, `lease` or `connect` failed. The message is
  misleading text for an intentional SIGTERM. It was left as it is, because
  the warm and cold paths were made to print the same text on purpose;
  changing it is a decision for the project owner.
- One warm daemon served the whole suite (1 daemon started). It stayed up for
  its 66 s lifetime because a worker's lease keeps it attached, and it exited
  when the mocha process (its scope) ended.
- Worker lifetime rule, tested with `GB_WARM_IDLE_MS=500` (default 30000): a
  phantom-server worker idle for 4 s (8 times the limit) kept its browser and
  served another conversion; after the worker was killed, the daemon and all
  Chromium processes were gone about 1.5 s later while the parent was still
  alive (`evidence/s13-lifetime-worker-browser.txt`). Leases are per run, so a
  short spawn ending in the same warm scope disposes only its own contexts.
- Memory: lowest MemAvailable during the traced passing run was 518 MB, swap
  used 0 MB (`s13-trace-passing-run-machine.log`). The verdict runs' output
  holds no puppeteer protocol timeout and no "handler error" line.
- Timeouts: an idle dedicated-process conversion takes a median 1.6 s; with
  four busy-loop processes on the four cores the same conversion takes 5.6 s
  and the cold first one hit the 10 s package timeout. The first pool start
  takes 3.9 s idle and one pool worker failed to start under that load
  (`evidence/s13-timing-idle-vs-loaded.txt`). Phase breakdown of the suite's
  dedicated spawns: shim 0.22 s, host Node start 0.14 s, host requires through
  warm `acquire` 0.61 s, lease 0.003 s, connect 0.04 s, script, render and
  exit about 1.0 s, median total 2.2 s
  (`evidence/s13-timing-dedicated-spawn-phases.txt`). In the verdict runs no
  conversion came near the limits. The pool's own start budget (50 polls of
  100 ms) is close to the cold start on a loaded machine; that is machine
  load, not a bridge defect, and it was not changed.

## Regression checks

- Gate `run-tests.sh`: 55 PASS, 0 FAIL, `ALL TESTS PASS` (54 before plus 10f)
  (`evidence/s13-gate-log.txt`).
- Examples md5 unchanged (loadspeed `dec3a8a0...`, rasterize `e28e65e9...`,
  injectme `a7308703...`).
- node-webshot suite check: 18 pass, 10 fail, the same 10 external-host
  failures as Session 12.
- html-pdf diagnostic (tape, `load external js` skipped in memory): 44 pass,
  2 fail (callPhantom timing, frame flattening), the same two open items.
- phantom suite check (`--per-file`): the target is 63 pass / 0 fail / 12
  skipped (rcpt-0002). Three runs with the Session 13 code gave 62/1, 63/0,
  62/1; three runs with the Session 12 bridge gave 62/1, 63/0, 63/0. The one
  failing test is in `phantom.test.js`; its name was not captured, and the same
  one-test failure occurs without the Session 13 change. It is open, not
  explained.

## Open items

- The bridge's SIGTERM message (above).
- The phantom suite's intermittent one-test failure (above).
- A pre-started host per warm scope would cut the 0.9-1.4 s of Node startup
  per spawn (Session 12 design question); not attempted.

## Receipt

rcpt-0006 in `receipts/bridge-core.jsonl` (payload in
`evidence/s13-receipt-payload.json`). Chain verified after append. Code commit
`e188d4ecdcf9434075a379d193cf1d3d896b1ef4`.

## Maintainer note (not sent; upstream is archived, so no PR will be opened)

This fork's change is in a separate project (GhostBridge, a PhantomJS-
compatible runtime on Chromium). AI agents did the work under human direction.
Nothing here is addressed to the upstream maintainers, and ignoring it costs
nothing.
