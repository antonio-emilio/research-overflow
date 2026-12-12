# Linux build

Use a recent stable Rust toolchain, Node.js 22 or newer, npm and the Tauri v2 Linux prerequisites. On Ubuntu or Debian, install `build-essential`, `cmake`, `pkg-config`, `libwebkit2gtk-4.1-dev`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `curl`, `wget` and `file`. Consult the platform-specific instructions for other distributions. [Tauri prerequisites](https://tauri.app/start/prerequisites/)

Run `npm ci` and `npm run build`. The Tauri bundler is configured for Debian and AppImage. It writes bundles under `src-tauri/target/release/bundle/`.

For just one format, run `npm run build -- --bundles deb` or `npm run build -- --bundles appimage`. Build on the oldest Linux distribution you intend to support and test both bundles in clean desktop environments.
