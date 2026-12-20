#!/usr/bin/env bash
# Run after build-blog.mjs. Use the same installed Chrome for every step.
set -eu
ROOT=$(cd "$1" && pwd)
REPORTS="$ROOT/reports"
: "${CHROME:?Set CHROME to the local browser executable}"
mkdir -p "$REPORTS"
for group in a b c; do
  baseline=()
  if [ "$group" != a ]; then baseline=(--baseline "$REPORTS/a/verify.json"); fi
  (cd "$ROOT/$group" && npm run verify:assets -- --path /projects/ --browser "$CHROME" ${baseline[@]+"${baseline[@]}"} --report "$REPORTS/$group") > "$REPORTS/$group.log" 2>&1
  tail -1 "$REPORTS/$group.log"
done
node benchmarks/navigation.mjs "$ROOT"
