#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
unset ELECTRON_RUN_AS_NODE

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Error: Node.js and npm are required to launch Cropfactor Studio."
  echo "Install Node.js LTS from https://nodejs.org/ and try again."
  read -r -p "Press Return to close..." _
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -f "dist/index.html" ]; then
  echo "Building Cropfactor Studio..."
  npm run build
fi

if [ ! -x "node_modules/.bin/electron" ]; then
  echo "Error: Electron runtime not found at node_modules/.bin/electron"
  read -r -p "Press Return to close..." _
  exit 1
fi

echo "Launching Cropfactor Studio for macOS..."
exec ./node_modules/.bin/electron .
