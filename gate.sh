#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.moon/bin:$PATH"
moon fmt --check
moon check --deny-warn --target native
node tools/generate.mjs --check
slimfit check
swift test --quiet
tools/deps.sh
node conformance/run.mjs
docfit check
truefit check
