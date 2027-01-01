#!/usr/bin/env bash
# Tests, lint and build at the same time. Each process gets its own store, because two BLOOD
# processes cannot share one. ENGINE=native uses compiled tests where a Windows SDK exists.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
cd "$ROOT"
mkdir -p build/logs
pids=()
names=()
start() { local name=$1; shift; "$@" >"build/logs/$name.log" 2>&1 & pids+=($!); names+=("$name"); }
# The endurance suite replays long runs for seeds 0-7, so its seeds are spread over four processes.
for first in 0 2 4 6; do
  start "endurance_seeds_$first" blood --db "build/store-endurance-$first" test drive/endurance_tests.blood \
    --engine "${ENGINE:-vm}" --seeds "$first:2"
done
for file in drive/*_tests.blood; do
  name=$(basename "$file" .blood)
  [ "$name" = endurance_tests ] && continue
  start "$name" blood --db "build/store-$name" test "$file" --engine "${ENGINE:-vm}"
done
# Lint and build take well under a second each once checked, so they share the default store.
start build bash -c 'blood lint && bash tools/build.sh'
status=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then
    echo "ok   ${names[$i]}: $(tail -1 "build/logs/${names[$i]}.log")"
  else
    status=1
    echo "FAIL ${names[$i]}"
    grep -vE 'unprepared|^ +(local|w|idx)' "build/logs/${names[$i]}.log" | cut -c1-400 | head -40
  fi
done
exit $status
