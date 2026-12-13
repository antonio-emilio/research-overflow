#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$PWD=. --remap-path-prefix=$HOME=/build"
npm run build -- --bundles appimage
version=$(node -p 'require("./package.json").version')
cd src-tauri/target/release/bundle/appimage
for file in "Research Studio_${version}_"*.AppImage; do
  asset=${file// /.}
  mv -- "$file" "$asset"
  sha256sum "$asset" > "$asset.sha256"
done
