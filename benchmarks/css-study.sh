#!/usr/bin/env bash
# From the AssetTally checkout, after build-blog.mjs. The second argument must not exist.
set -eu
: "${CHROME:?Set CHROME to the Chrome executable}"
source_build=$(cd "$1" && pwd)
mkdir "$2"
root=$(cd "$2" && pwd)
cp -R "$source_build/b" "$root/site"
cp "$source_build"/assettally-*.tgz "$root/"
site="$root/site"
mkdir "$root/tls"
(cd "$root/tls" && umask 077 && openssl req -newkey rsa:2048 -nodes -keyout local.key -x509 -days 2 -out local.crt -subj /CN=localhost)
unset MOBILE_ONLY HTTP2 TLS_DIR ROUTES SKIP_CACHE ONLY_CACHE RESULT ROTATE PARTIAL FOLD GUARDED FAIL_CONTROLLER INJECT_SCRIPT_POLICY
three="/posts/js_core/ /posts/frontend/react-for-vue/ /posts/ai/llm-sse-streaming-chat/"
two="/posts/js_core/ /posts/algorithm/array/"
five="/ $three /projects/"
eight="$five /posts/algorithm/array/ /posts/algorithm/hash/ /posts/frontend/click-to-screen/"
screen() {
  ROUTES="$3" GROUPS_TO_RUN="$2" ROTATE=1 RUNS=3 node benchmarks/navigation.mjs "$root/$1"
}
paths() {
  GROUPS_TO_RUN="$2" CSS_PATHS=1 ONLY_CACHE=1 CACHE_RUNS="${3:-1}" RESULT="${4:-cache-fixed.json}" node benchmarks/navigation.mjs "$root/$1"
}
export MOBILE_ONLY=1
node benchmarks/css-variants.mjs "$site" "$root/trial" apsmglhbin
screen trial apmsglhbi "$three"
paths trial apmsglb
node benchmarks/css-variants.mjs "$site" "$root/second" auvwty
screen second auvwty "$two"
node benchmarks/css-window-experiment.mjs "$site" "$root/third"
screen third aekjzf "$two"
paths third ae
export TLS_DIR="$root/tls"
for protocol in h2 h1; do
  if [ "$protocol" = h2 ]; then export HTTP2=1; else unset HTTP2; fi
  RUNS=5 GROUPS_TO_RUN=ae RESULT="$protocol.json" ROUTES="$two /posts/design_patterns/ /posts/algorithm/tree/" node benchmarks/navigation.mjs "$root/third"
done
export HTTP2=1
node benchmarks/css-coverage.mjs "$site" "$root/fourth"
screen fourth aqdjpr "/posts/js_core/ /posts/frontend/react-for-vue/ /projects/ /"
paths fourth aqd
unset MOBILE_ONLY
FOLD=1 node benchmarks/css-coverage.mjs "$site" "$root/fold"
GUARDED=1 node benchmarks/css-coverage.mjs "$site" "$root/guarded"
node benchmarks/css-visual.mjs "$root/fold"
for variant in fourth guarded; do
  VISUAL=review GROUPS_TO_RUN=aq node benchmarks/css-visual.mjs "$root/$variant"
done
node benchmarks/css-pilot.mjs "$root" "$root/pilot"
RUNS=6 GROUPS_TO_RUN=ab ROUTES="$eight" node benchmarks/navigation.mjs "$root/pilot"
paths pilot ab 3 cache.json
WIDTHS="375 1280" GROUPS_TO_RUN=ab VISUAL=confirm node benchmarks/css-visual.mjs "$root/pilot"
PARTIAL=1 WIDTHS="412 1440" GROUPS_TO_RUN=ab VISUAL=partial node benchmarks/css-visual.mjs "$root/pilot"
node benchmarks/css-refine.mjs "$root"
screen refine abgumsft "$three"
node benchmarks/css-atomic.mjs "$root"
screen atomic acgm "$five"
paths atomic acgm
PARTIAL=1 WIDTHS="375 1440" GROUPS_TO_RUN=acg VISUAL=partial node benchmarks/css-visual.mjs "$root/atomic"
FAIL_CONTROLLER=1 WIDTHS="375 1440" GROUPS_TO_RUN=ag VISUAL=fault node benchmarks/css-visual.mjs "$root/atomic"
node benchmarks/css-observe.mjs "$root"
GROUPS_TO_RUN=ao RUNS=3 ROUTES="$five" node benchmarks/navigation.mjs "$root/observe"
paths observe ao
INJECT_SCRIPT_POLICY=1 GROUPS_TO_RUN=ao RESULT=policy.json RUNS=1 ROUTES="/posts/js_core/ /projects/" node benchmarks/navigation.mjs "$root/observe"
python3 benchmarks/css-report.py "$root" "$root/raw"
