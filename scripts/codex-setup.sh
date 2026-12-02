#!/usr/bin/env bash
# Setup for a Linux cloud coding container (OpenAI Codex cloud, Claude Code on the web, CI, a fresh VM).
# Paste `bash scripts/codex-setup.sh` as the environment's setup script (and as its maintenance script).
# It installs Node.js 24 when the container has an older one, installs dependencies without the Electron
# binary (the desktop shell is never run in a container), and checks the result. It needs no secrets,
# writes no .env, starts nothing and calls no paid service. Safe to run again.
set -euo pipefail

REQUIRED_MAJOR=24
cd "$(dirname "$0")/.."

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

if [ "$(node_major)" -lt "$REQUIRED_MAJOR" ]; then
  echo "codex-setup: node $(node -v 2>/dev/null || echo none) found; IMPEX needs ${REQUIRED_MAJOR}+"
  # 1) nvm, which the codex-universal image ships.
  if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "${NVM_DIR:-$HOME/.nvm}/nvm.sh"
    nvm install "$REQUIRED_MAJOR" >/dev/null
    nvm alias default "$REQUIRED_MAJOR" >/dev/null
    nvm use default >/dev/null
  fi
  # 2) Otherwise the official tarball from nodejs.org, into ~/.local/node24.
  if [ "$(node_major)" -lt "$REQUIRED_MAJOR" ]; then
    arch="$(uname -m)"; case "$arch" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; esac
    base="https://nodejs.org/dist/latest-v${REQUIRED_MAJOR}.x"
    file="$(curl -fsSL "$base/SHASUMS256.txt" | awk '{print $2}' | grep -E "^node-v[0-9.]+-linux-${arch}\.tar\.xz$" | head -1)"
    tmp="$(mktemp -d)"
    curl -fsSL "$base/$file" -o "$tmp/$file"
    (cd "$tmp" && curl -fsSL "$base/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -)
    mkdir -p "$HOME/.local/node$REQUIRED_MAJOR"
    tar -xJf "$tmp/$file" -C "$HOME/.local/node$REQUIRED_MAJOR" --strip-components=1
    rm -rf "$tmp"
    export PATH="$HOME/.local/node$REQUIRED_MAJOR/bin:$PATH"
  fi
  # Each Codex phase is its own shell: put the new Node first on PATH for the agent phase too.
  node_bin="$(dirname "$(command -v node)")"
  line="export PATH=\"$node_bin:\$PATH\" # impex: node ${REQUIRED_MAJOR}"
  grep -qsF "# impex: node ${REQUIRED_MAJOR}" "$HOME/.bashrc" || echo "$line" >> "$HOME/.bashrc"
fi

echo "codex-setup: node $(node -v), npm $(npm -v)"

# Electron is a devDependency for `npm run app` on Windows only; skip its ~100 MB download.
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
npm ci --no-audit --no-fund

# Fail early when the toolchain is broken, not halfway through the agent's first task.
npx tsc --version >/dev/null
echo "codex-setup: done. Check with: npm run check"
