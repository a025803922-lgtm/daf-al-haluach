#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
unset ELECTRON_RUN_AS_NODE

is_smoke=0
for arg in "$@"; do
  if [[ "$arg" == "--smoke-test" ]]; then
    is_smoke=1
    break
  fi
done

if [[ -t 1 || "$is_smoke" -eq 1 ]]; then
  exec "./node_modules/.bin/electron" . --no-sandbox "$@"
else
  log_dir="${XDG_CONFIG_HOME:-$HOME/.config}/classroom-projector-studio"
  mkdir -p "$log_dir"
  exec "./node_modules/.bin/electron" . --no-sandbox "$@" </dev/null >"$log_dir/electron.log" 2>&1
fi
