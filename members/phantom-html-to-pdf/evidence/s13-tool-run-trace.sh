#!/usr/bin/env bash
# usage: run-trace.sh <out> [mocha args...] ; same as npm test but via mocha directly, with trace preloads
REPO=/home/hatch/workspace/ghostbridge
OUT=$1; shift
cd /home/hatch/gbtmp/s13/package
node lib/prepareScripts.js >/dev/null
GB_PHANTOM_BINARY=$REPO/bin/phantomjs NODE_OPTIONS="-r $REPO/proofs/phantom-html-to-pdf-substitute.js -r /home/hatch/workspace/ghostbridge/proofs/phantom-html-to-pdf-eager-open.js -r /home/hatch/gbtmp/s13/trace.js" node_modules/.bin/mocha --check-leaks test/test.js --timeout 15000 --reporter /home/hatch/gbtmp/s13/mochatrace.js "$@" > $OUT 2>&1
echo "exit=$?" >> $OUT
