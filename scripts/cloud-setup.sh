#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

mode="${1:-install}"
case "$mode" in
  install|verify) ;;
  *) printf 'Usage: %s [install|verify]\n' "$0" >&2; exit 2 ;;
esac

if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]]; then
  printf 'IMPEX cloud development uses Node 24. Install the version in .nvmrc and rerun.\n' >&2
  exit 1
fi

export ELECTRON_SKIP_BINARY_DOWNLOAD=1
node --version
npm --version
npm ci --include=dev --no-audit --no-fund

if [[ "$mode" == verify ]]; then
  git diff --check
  npm run typecheck
  npm test
  npm run eval:reliability
  npm run eval:engineering
  npm run eval:business
  npm run eval:sales
fi
