#!/usr/bin/env bash
# From AssetTally. Supply a blog checkout and an unused folder outside it.
set -eu
: "${CHROME:?Set CHROME to a local Chrome executable}"
blog=$(cd "$1" && pwd)
mkdir "$2"
work=$(cd "$2" && pwd)
Z="$work/result"
unset MOBILE_ONLY DESKTOP_ONLY SCAN_TRANSFER ROUTES MAP_TITLE MAP_CAPTURE ONLY_CACHE SKIP_CACHE MAP_PATHS CSS_PATHS INJECT_SCRIPT_POLICY GROUPS_TO_RUN ENGINES MODES REPLAY_CSS CSS_NO_STORE FUSE_NAV FUSE_UPGRADE
python3 benchmarks/snapshot.py "$blog" "$work/source"
git clone --local --no-checkout --no-hardlinks "$blog" "$work/history"
NO_PROBE=1 node benchmarks/css-map-baseline.mjs "$Z" "$work/source" "$work/history"
# The later 44-page snapshot has an additional independent regression run.
if [ "${SUPPLEMENT:-0}" = 1 ]; then
  node benchmarks/css-fuse-build.mjs "$Z" vne
else
  node benchmarks/css-fuse-build.mjs "$Z" dbklqtrunve
  # Check a second V build without a baseline AssetTally report or baseline source.
  mkdir -p "$Z/public/a"
  cp -R "$Z/base" "$Z/history" "$Z/public/"
  cp -R "$Z/a/dist" "$Z/a/package.json" "$Z/a/package-lock.json" "$Z/public/a/"
  cp "$Z"/assettally-*.tgz "$Z/public/"
  node benchmarks/css-fuse-build.mjs "$Z/public" v
fi
export TLS_DIR="$Z/tls" HTTP2=1 ACTIVITY_FIXTURE=1 FUSE_CSS=1
mkdir "$TLS_DIR"
(cd "$TLS_DIR" && umask 077 && openssl req -newkey rsa:2048 -nodes -keyout local.key -x509 -days 2 -out local.crt -subj /CN=localhost)
if [ "${SUPPLEMENT:-0}" = 1 ]; then
  MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1 RESULT=paths.json GROUPS_TO_RUN=av node benchmarks/navigation.mjs "$Z"
  ROUTES=$(node -e "console.log(Object.keys(require(process.argv[1]).pages).join(' '))" "$Z/a/dist/sidepages.json") DESKTOP_ONLY=1 SCAN_TRANSFER=1 GROUPS_TO_RUN=anev RUNS=1 RESULT=site.json node benchmarks/navigation.mjs "$Z"
  node benchmarks/css-fuse-report.mjs "$Z" "$work/output" --supplement
  exit
fi
TMPDIR="$work" GROUPS_TO_RUN=ad MODES=normal,elements,missing,vary,cached-error,corrupt REPLAY_CHECK=pilot.json node benchmarks/css-replay-check.mjs "$Z"
TMPDIR="$work" GROUPS_TO_RUN=at MODES=normal,elements,strict,missing,media,no-store,vary,vary-mode,revalidate,cached-error,corrupt,replay-fail,replay-corrupt REPLAY_CHECK=matrix.json node benchmarks/css-replay-check.mjs "$Z"
TMPDIR="$work" GROUPS_TO_RUN=av MODES=normal,elements,strict,missing,media,no-store,vary,vary-mode,revalidate,cached-error,corrupt,replay-fail,replay-corrupt REPLAY_CHECK=gate.json node benchmarks/css-replay-check.mjs "$Z"
TMPDIR="$work" GROUPS_TO_RUN=auv MODES=early,early-media,early-fail REPLAY_CHECK=early.json node benchmarks/css-replay-check.mjs "$Z"
ROUTES="/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/" RUNS=4 ROTATE=1 GROUPS_TO_RUN=akt RESULT=cold.json node benchmarks/navigation.mjs "$Z"
ROUTES="/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/" RUNS=1 GROUPS_TO_RUN=abdlqr RESULT=transfer.json node benchmarks/navigation.mjs "$Z"
ROUTES=$(node -e "console.log(Object.keys(require(process.argv[1]).pages).join(' '))" "$Z/a/dist/sidepages.json") DESKTOP_ONLY=1 SCAN_TRANSFER=1 GROUPS_TO_RUN=akt RUNS=1 RESULT=site.json node benchmarks/navigation.mjs "$Z"
MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1 RESULT=paths.json GROUPS_TO_RUN=aktbrdlq node benchmarks/navigation.mjs "$Z"
ROUTES=$(node -e "console.log(Object.keys(require(process.argv[1]).pages).join(' '))" "$Z/a/dist/sidepages.json") DESKTOP_ONLY=1 SCAN_TRANSFER=1 GROUPS_TO_RUN=anu RUNS=1 RESULT=update-site.json node benchmarks/navigation.mjs "$Z"
MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1 RESULT=update-paths.json GROUPS_TO_RUN=anu node benchmarks/navigation.mjs "$Z"
ROUTES=$(node -e "console.log(Object.keys(require(process.argv[1]).pages).join(' '))" "$Z/a/dist/sidepages.json") DESKTOP_ONLY=1 SCAN_TRANSFER=1 GROUPS_TO_RUN=aev RUNS=1 RESULT=gated-site.json node benchmarks/navigation.mjs "$Z"
MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1 RESULT=gated-paths.json GROUPS_TO_RUN=aev node benchmarks/navigation.mjs "$Z"
CSS_NO_STORE=1 MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=4 RESULT=bypass.json GROUPS_TO_RUN=auv FUSE_NAV=1 node benchmarks/navigation.mjs "$Z"
MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=4 RESULT=latency.json GROUPS_TO_RUN=auv FUSE_NAV=1 node benchmarks/navigation.mjs "$Z"
FUSE_UPGRADE=1 DESKTOP_ONLY=1 GROUPS_TO_RUN=anev RESULT=upgrade.json node benchmarks/navigation.mjs "$Z"
ROUTES="/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/" RUNS=4 ROTATE=1 GROUPS_TO_RUN=anuv RESULT=update.json node benchmarks/navigation.mjs "$Z"
MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=4 RESULT=clean.json GROUPS_TO_RUN=anev FUSE_NAV=1 node benchmarks/navigation.mjs "$Z"
CSS_NO_STORE=1 MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=4 RESULT=clean-no.json GROUPS_TO_RUN=anev FUSE_NAV=1 node benchmarks/navigation.mjs "$Z"
node benchmarks/css-fuse-report.mjs "$Z" "$work/output"
