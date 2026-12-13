#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.moon/bin:$PATH"
moon fmt --check
moon check --deny-warn --target native
slimfit check
docfit check
truefit check
