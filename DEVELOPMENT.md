# Development

Run `npm ci` and `npm run dev` after installing the build prerequisites. The native desktop window loads the Vite server during development. Production embeds the built assets.

`src/` contains the view, editor and PDF reader. `src-tauri/src/` contains typed commands, filesystem operations, Git and the FTS index. Use `npm run ui:build` to check TypeScript and bundle the UI. Use `npm test` for the headless Rust workflow tests.

Direct dependencies use permissive licensing. The installed manifests list MIT for React, CodeMirror, pdf-lib, Vite and the Markdown libraries, ISC for Lucide, and Apache-2.0 for PDF.js. Tauri and ureq offer MIT or Apache-2.0, rusqlite uses MIT, Notify uses CC0-1.0, and SQLite is public domain. The JavaScript dependency audit returned zero findings after updating KaTeX and pinning its resolution across the Markdown math libraries. Consult dependency lockfiles and package license notices when preparing a redistributable release.

The frontend build copies PDF.js standard fonts and CMaps into the packaged assets, so PDF fallback rendering works offline. The Vite PDF.js font-measurement workaround applies to the installed 4.10.38 display module in development and production. When updating PDF.js, run `node --test tests/pdf-text-layer.test.mjs` and review whether the workaround can be removed. [PDF.js discussion of the first-render text measurement issue](https://github.com/mozilla/pdf.js/issues/21578)
