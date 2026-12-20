#!/usr/bin/env bash
# From AssetTally. Provide a blog checkout and an unused work directory outside it.
set -eu
: "${CHROME:?Set CHROME to a local Chrome executable}"
blog=$(cd "$1" && pwd)
mkdir "$2"
work=$(cd "$2" && pwd)
root="$work/result"
unset MOBILE_ONLY MAP_TITLE ROUTES SKIP_CACHE ONLY_CACHE MAP_CAPTURE MAP_PATHS CSS_PATHS ROTATE NO_PROBE INJECT_SCRIPT_POLICY
python3 benchmarks/snapshot.py "$blog" "$work/source"
# recent-articles uses Git dates. No checkout, remote connection or shared objects.
git clone --local --no-checkout --no-hardlinks "$blog" "$work/history"
node benchmarks/css-map-baseline.mjs "$root" "$work/source" "$work/history"
NO_PROBE=1 node benchmarks/css-map-baseline.mjs "$root/verified" "$work/source" "$work/history"
node benchmarks/css-map-trial.mjs "$root" dbm
node benchmarks/css-map-build.mjs "$root" righwfvs
export TLS_DIR="$root/tls" HTTP2=1 ACTIVITY_FIXTURE=1
mkdir "$TLS_DIR"
(cd "$TLS_DIR" && umask 077 && openssl req -newkey rsa:2048 -nodes -keyout local.key -x509 -days 2 -out local.crt -subj /CN=localhost)
routes="/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/ /posts/algorithm/array/"
measure() {
  GROUPS_TO_RUN="$1" RUNS="$2" ROUTES="$routes" RESULT="$3.json" node benchmarks/navigation.mjs "$root"
}
ROTATE=1 measure air 6 cold
measure agw 1 transfer
measure as 1 split
ROTATE=1 measure afv 6 guarded
export MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1
navigate() {
  GROUPS_TO_RUN="$1" RESULT="$2.json" node benchmarks/navigation.mjs "$root"
}
MAP_CAPTURE=shots navigate air cache
MAP_CAPTURE=others navigate agw others
MOBILE_ONLY=1 navigate adbm retry
MAP_CAPTURE=guards navigate afv guards
MAP_CAPTURE=separate navigate as separate
node -e "require('node:fs').writeFileSync(process.argv[1], JSON.stringify([require('./benchmarks/css-map-paths.json')[0]]))" "$root/title-path.json"
for round in 1 2 3 4; do
  if [ "$((round % 2))" = 0 ]; then order=fa; else order=af; fi
  MAP_PATHS="$root/title-path.json" MOBILE_ONLY=1 MAP_TITLE=1 MAP_CAPTURE="title$round" navigate "$order" "title$round"
done
TMPDIR="$work" node benchmarks/css-map-resilience.mjs "$root"
node benchmarks/css-map-compare.mjs "$root" "$work/output"
