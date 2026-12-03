#!/bin/sh
# Build: Electron app (no wine needed) -> native NSIS installer.
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p 'require("./package.json").version')
rm -rf dist
npx electron-builder --win dir --x64 --publish never
SIZE_KB=$(du -sk dist/win-unpacked | cut -f1)
CACHE="$HOME/.cache/electron-builder/nsis"
PLUGINS="$CACHE/nsis-resources-3.4.1/plugins/x86-unicode"
# NSIS: system makensis if installed, otherwise the Linux build bundled with electron-builder's NSIS package
if command -v makensis >/dev/null 2>&1; then MAKENSIS=makensis
else
  export NSISDIR="$CACHE/nsis-3.0.4.1"
  MAKENSIS="$NSISDIR/linux/makensis"
  chmod +x "$MAKENSIS"
fi
cd build && "$MAKENSIS" -V2 -DVERSION="$VERSION" -DSIZE_KB="$SIZE_KB" -DPLUGINS="$PLUGINS" installer.nsi
ls -la ../dist/*.exe
