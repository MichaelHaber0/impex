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
  # 2) Otherwise the official tarball from nodejs.org, into ~/.local/node24. The version and its sums are kept here (E-04):
  #    a checksum fetched from the same host would vouch for whatever that host serves. Taken on 2026-12-23 from
  #    https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.asc, good signature by the Node.js release key
  #    5BE8A3F6C8A5C01D106C0AD820B1A390B168D356. For a newer Node run `gpg --verify` on its list and change all three.
  if [ "$(node_major)" -lt "$REQUIRED_MAJOR" ]; then
    version=24.24.0
    case "$(uname -m)" in
      x86_64) arch=x64; sum=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
      aarch64|arm64) arch=arm64; sum=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
      *) echo "codex-setup: no checked Node for $(uname -m); install Node ${REQUIRED_MAJOR} yourself and run this again" >&2; exit 1 ;;
    esac
    file="node-v${version}-linux-${arch}.tar.xz"
    tmp="$(mktemp -d)"
    curl -fsSL "https://nodejs.org/dist/v${version}/$file" -o "$tmp/$file"
    (cd "$tmp" && echo "$sum  $file" | sha256sum -c -)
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
