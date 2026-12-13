#!/bin/sh
# Installs the Node packages the conformance suite loads, as package-lock.json pins them.
# The gate and the idle work (factorium.toml) both run it, each in a fresh tree.
set -eu
cd "$(dirname "$0")/.."
npm ci --ignore-scripts --prefer-offline --no-audit --no-fund --loglevel=error
