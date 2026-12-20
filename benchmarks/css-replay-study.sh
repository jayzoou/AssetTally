#!/usr/bin/env bash
# From AssetTally. Supply a blog checkout and an unused folder outside the blog.
set -eu
: "${CHROME:?Set CHROME to a local Chrome executable}"
blog=$(cd "$1" && pwd)
mkdir "$2"
work=$(cd "$2" && pwd)
root="$work/result"
unset MOBILE_ONLY ROUTES MAP_TITLE MAP_CAPTURE ONLY_CACHE SKIP_CACHE MAP_PATHS CSS_PATHS INJECT_SCRIPT_POLICY GROUPS_TO_RUN ENGINES MODES
python3 benchmarks/snapshot.py "$blog" "$work/source"
git clone --local --no-checkout --no-hardlinks "$blog" "$work/history"
NO_PROBE=1 node benchmarks/css-map-baseline.mjs "$root" "$work/source" "$work/history"
node benchmarks/css-replay-build.mjs "$root" fipwjc
node benchmarks/css-replay-native.mjs "$root"
export TLS_DIR="$root/tls" HTTP2=1 ACTIVITY_FIXTURE=1 REPLAY_CSS=1
mkdir "$TLS_DIR"
(cd "$TLS_DIR" && umask 077 && openssl req -newkey rsa:2048 -nodes -keyout local.key -x509 -days 2 -out local.crt -subj /CN=localhost)
paths() {
  MAP_PATHS=benchmarks/css-map-paths.json ONLY_CACHE=1 CACHE_RUNS=1 RESULT="$2.json" GROUPS_TO_RUN="$1" node benchmarks/navigation.mjs "$root"
}
paths afipwj final-paths
paths ac checked-cors
TMPDIR="$work" REPLAY_CHECK=matrix.json node benchmarks/css-replay-check.mjs "$root"
TMPDIR="$work" REPLAY_CHECK=extended.json GROUPS_TO_RUN=acwj MODES=normal,elements,revalidate,no-store,corrupt,sri-corrupt,cached-error node benchmarks/css-replay-check.mjs "$root"
ROUTES="/ /posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/ /projects/" RUNS=3 ROTATE=1 GROUPS_TO_RUN=afcipwj RESULT=cold.json node benchmarks/navigation.mjs "$root"
node benchmarks/css-replay-report.mjs "$root" "$work/output"
