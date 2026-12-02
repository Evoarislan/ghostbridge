#!/bin/bash
# usage: run-subset.sh LABEL file...   (same invocation as members/casperjs/evidence/run-chunks.sh, subset)
L=$1; shift
PKG=/home/hatch/gbtmp/s11/cj/pkg/package
OUT=/home/hatch/gbtmp/s14/ev/$L; mkdir -p $OUT
export PATH=/home/hatch/gbtmp/s11/pathnone:/usr/bin:/bin
unset PHANTOMJS_EXECUTABLE ENGINE_EXECUTABLE
export PHANTOMJS_EXECUTABLE=/home/hatch/workspace/ghostbridge/bin/phantomjs
cd $PKG
: > $OUT/summary.tsv
T0=$(date +%s)
for rel in "$@"; do
  name=$(echo "$rel" | tr '/' '_'); s=$(date +%s)
  timeout -k 10 180 ./bin/casperjs selftest "$rel" > "$OUT/$name.log" 2>&1; rc=$?
  d=$(( $(date +%s)-s ))
  line=$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/$name.log" | grep -E "tests? executed in" | tail -1)
  if [ -n "$line" ]; then
    g(){ echo "$line" | grep -oE "[0-9]+ $1" | grep -oE "^[0-9]+"; }
    ex=$(g 'tests? executed'); p=$(g passed); fl=$(g failed); du=$(g dubious); sk=$(g skipped); st=completed
  else ex=-;p=-;fl=-;du=-;sk=-; st=$([ $rc -eq 124 ] || [ $rc -eq 137 ] && echo timeout || echo no-summary); fi
  printf "%s\t%s\trc=%s\t%ss\texecuted=%s\tpassed=%s\tfailed=%s\tdubious=%s\tskipped=%s\n" "$rel" "$st" "$rc" "$d" "$ex" "$p" "$fl" "$du" "${sk:-}" | tee -a $OUT/summary.tsv
done
echo "TOTAL $(( $(date +%s)-T0 ))s" | tee -a $OUT/summary.tsv
