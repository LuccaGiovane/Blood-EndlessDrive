#!/usr/bin/env bash
# Checks both packages and builds web/game.wasm.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
cd "$ROOT"
blood check
blood build app.open --emit cdylib --target wasm32-unknown-unknown -o web/game.wasm
