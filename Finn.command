#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if [[ ! -d node_modules ]]; then
  echo "node_modules missing: run: npm install"
  exit 1
fi

if [[ ! -f .next/standalone/server.js ]]; then
  echo "No production build found; running npm run build..."
  npm run build
fi

# Standalone server.js chdirs into .next/standalone, so mirror static assets
# (matching Dockerfile) and pin config/data paths to the project root.
mkdir -p .next/standalone/.next
rm -rf .next/standalone/.next/static .next/standalone/public
cp -R .next/static .next/standalone/.next/static
if [[ -d public ]]; then
  cp -R public .next/standalone/public
fi

# Next standalone binds to HOSTNAME. macOS already sets HOSTNAME to the
# computer name (for example Endeavor-Studio.local), so keep a dedicated bind.
export PORT="${FINN_PORT:-1688}"
export HOSTNAME="${FINN_HOSTNAME:-0.0.0.0}"
export FINN_DATA_DIR="${FINN_DATA_DIR:-$ROOT/data}"
export FINN_BOOTSTRAP="${FINN_BOOTSTRAP:-$ROOT/config/finn-bootstrap.json}"
export FINN_SIMPLEFIN_CONFIG="${FINN_SIMPLEFIN_CONFIG:-$ROOT/config/simplefin.json}"
export FINN_AI_CONFIG="${FINN_AI_CONFIG:-$ROOT/config/ai-config.json}"

echo "Finn → http://127.0.0.1:${PORT}"
echo "Finn listens on all hosts at port ${PORT} (localhost, this Mac's name, LAN)."
exec node .next/standalone/server.js
