# Testing

Run `npm run ui:build` for the frontend production build and `npm test` for backend tests. The integration suite uses temporary directories and the installed Git CLI.

Coverage includes workspace initialization and reopening, stale and duplicate write rejection, path validation, PDF byte preservation, duplicate imports, metadata updates, stable BibTeX output, nested repository checks, task status transitions with CRLF preservation, a local commit/clone/reindex workflow, and a reviewed push, fetch and pull against a local bare repository. The storage PDF fixture tests bytes and checksums. It is separate from GUI rendering validation.

Remaining release checks include system-wide installation on additional Linux distributions, LFS recovery, crash recovery, and large-PDF and multi-repository workloads. See [implementation checklist](ROADMAP.md).

## Synthetic workspace benchmark

Run `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --test scale -- --ignored --nocapture`. One Ubuntu 24.04 development run loaded 5,000 paper metadata records in 249 ms and rebuilt the FTS index for 20,002 paths in 409 ms. A phrase query returning 200 matches took 14 ms. The workspace contained 10,000 short Markdown notes, 5,000 paper records and 5,000 short annotation files. Large PDF rendering, Git repository size and interactive latency require separate benchmarks.

## Native smoke checks

An isolated Ubuntu 24.04 Xvfb session opened a copied demonstration workspace and imported a generated two-page PDF using the GTK dialogs. Crossref filled metadata for a public DOI, and the reader displayed the PDF with its original checksum verified. The annotation workflow saved a quotation and a highlight with normalized rectangles, then exported a separate flattened PDF. The original SHA-256 was unchanged.

The binary extracted from the final Debian package also launched under Xvfb, opened a workspace, created a Markdown note, saved an edit through CodeMirror and returned that edit in search. The Debian archive contains a desktop entry and icons. This check extracts into a temporary directory and requires no system-wide installation.

The final AppImage opened its welcome window under Xvfb using `APPIMAGE_EXTRACT_AND_RUN=1`. Both release bundles were built for Linux x86-64. Compatibility with older distributions and the standard AppImage FUSE path remains to be verified.

In 0.1.1, six backend integration tests passed. In the AppImage, opening a plain folder prompted for confirmation before writing the manifest and preserved an existing file. Cloning a plain local Git repository with workspace setup enabled preserved the original commit and README and left the source unchanged.

In 0.1.2, eight backend integration tests passed. The packaged desktop tests confirmed a project folder appeared, a source file added externally could be opened in the explorer, and an imported PDF started at 100% zoom. In the final AppImage, a local Git checkout selected through the folder picker displayed its source in the read-only editor.

In 0.1.3, nine backend integration tests passed, including diagram persistence, stale-write rejection, connection validation, search, and PNG export. In the packaged desktop session a mind-map branch was added and dragged, the editable diagram was saved, and the exported PNG rendered in a saved Markdown note. The 0.1.3 AppImage opened under Xvfb using extraction mode.

In 0.1.4, a PDF.js regression test reproduced incorrect first-pass text measurements when text was rendered at the 30-point cache boundary. The patched build produced identical measurements before and after navigation. A WebKitWebDriver check on the final AppImage opened a two-page PDF at 100%, saved a quotation from the first page, visited a differently sized page, and returned. The first-page canvas was 560 px wide and the text range was 283.44 px wide on both visits.

The 0.1.5 reader regression used the final 11-page edition of CRYPHTOR (DOI 10.1109/ACCESS.2024.3367109) from a temporary copy. Under WebKitGTK at device scale 2, the 0.1.4 AppImage rendered an incomplete, displaced first page and a complete page after navigation. The new rendering path published matching 1152 × 1566 canvases on first open and after navigating away and back. The reading preferences integration test verifies custom labels, nested folders, invalid traversal names, and revision conflicts.

In 0.1.7, the PDF.js regression and all 11 backend integration tests passed. A WebKitWebDriver check on the AppImage in extraction mode saved a query, imported two BibTeX exports dated December 11 and 20, and verified that the second import added one article and skipped two duplicates. The chart displayed both dates. Attaching a PDF to a metadata-only article opened it in the reader and preserved the article count.

In 0.1.8, a WebKitWebDriver check on the AppImage in extraction mode opened a workspace with 250 generated notes and scrolled the Dashboard sidebar to the bottom, middle, and top without a JavaScript error. The PDF.js regression and all 11 backend integration tests passed.

In 0.1.9, the PDF.js regression and all 13 backend integration tests passed. Testing on the AppImage in extraction mode verified creation of a meeting, a task, and a deadline from the calendar, opening a linked Markdown record, and viewing the same entries from Journal. The Dashboard included an incomplete task due in 14 days and excluded a completed task and a task due in 15 days. Exporting two selected references after filtering by tag produced a BibTeX file containing exactly those references.

## Knowledge Graph 0.1.10

Run `npm test` with the local build environment active. The PDF regression, graph parsing and path tests and all 14 Rust workflow tests passed. The Git workflow created a project and PDF-backed paper, read source at a committed hash, saved research records, checked Source Control output, ran Commit All, cloned, compared the scanner inputs and manual store, and switched branches in the clone.

Under Xvfb, WebKitWebDriver opened the packaged AppImage in extraction mode with a disposable workspace. The test used the desktop commands for a BibTeX import, project creation, Git commit and Markdown records for a concept, note, experiment, result, publication and follow-up task. In the interface it linked the project to the concept with `implements`, found a path from the experiment to the imported paper, created a second relationship and concept, opened a local graph, saved a view, detected an external note with a citation, opened the note and displayed the graph beside it. Commit All and a local clone preserved the graph file.

Run `GRAPH_BENCH=1 node tests/graph.test.mjs` for the synthetic workload. One run on this development machine parsed 11,400 synthetic Markdown records in 543 ms and built the 34,200-edge index in 141 ms. The mix was 1,000 papers, 5,000 notes, 2,000 concepts, 3,000 annotations, 300 experiments and 100 projects. This measures in-memory parsing and traversal structures. It excludes filesystem I/O, the worker transfer, WebKit rendering, force layout and actual PDF data.

The final AppImage test also pinned and unpinned a paper node and exported its local view through the GTK save dialog. The resulting file had a valid PNG signature.

## Roadmap and snapshots

From the project root with the build environment loaded, run the following commands.

```sh
npm test
PLAN_BENCH=1 node tests/planning.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features snapshot_scale -- --ignored --nocapture
xvfb-run -a -s '-screen 0 1440x960x24' python3 tests/planning-desktop.py 'src-tauri/target/release/bundle/appimage/Research Studio_0.1.13_amd64.AppImage' src-tauri/target/local-build/sysroot/usr/bin/WebKitWebDriver
```

The desktop harness requires a matching WebKitWebDriver. It uses disposable application state, local test data and automatic confirmation of test dialogs. Run it only on a trusted test build. It exercises pointer drag and resize, conflict cancellation, historical PDF rendering and highlights after working files change, task links, baselines, milestone acceptance, two tagged states, historical views, comparison and cloning. The Rust workflow test additionally checks branch, staging, modified and untracked files, missing LFS content, tag collisions, restoration guards, TAR verification and a round trip through a local bare remote. No network account or real research workspace is used.

A sample synthetic run of the planning model with three plans, 3,000 items and 5,000 tasks took about 30 ms. The separate Rust debug benchmark created 2,000 commits and 200 annotated snapshots. Reading the catalog took 8 ms, loading a 4,001-file tree including 2,000 paper metadata files took 32 ms, and materializing and checking a 64 MiB local LFS object took 590 ms. These are single local measurements of individual operations. They exclude desktop rendering and do not predict remote performance.
## LaTeX Studio

Load the local build environment from the project root. Use a TeX distribution with IEEEtran, algorithms, PGFPlots, BibTeX and SyncTeX. The real compiler tests require Bubblewrap and namespaces, and run separately from npm test. The independent export check runs a fixed, trusted synthetic test source directly through the local TeX binaries.

```sh
source src-tauri/target/local-build/env.sh
export RS_TEX="$(realpath ../TeX-Live-local)"
npm test
TEX_BENCH=1 node tests/latex.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --test latex -- --include-ignored --test-threads=1 --nocapture
RS_TEST_LATEX=1 xvfb-run -a -s '-screen 0 1440x960x24' python3 tests/planning-desktop.py 'src-tauri/target/release/bundle/appimage/Research Studio_0.1.13_amd64.AppImage' src-tauri/target/local-build/sysroot/usr/bin/WebKitWebDriver
```

The UI test runs on a disposable workspace and sets the test installation explicitly in a temporary profile. It exercises the real AppImage using WebKit automation. Automatic dialog confirmation is confined to the test window. It builds an IEEE paper using a saved quotation, a library citation, a CSV experiment, a plot, a matrix, an algorithm, a cross-reference and a two-panel figure, creates a review task, preserves the output, triggers idle compilation, links the paper to a roadmap milestone and compares historical states through a clone. The Rust tests also exercise stale writes, path rejection, ZIP symlinks, independent recompilation of exported files, cancellation, timeout, blocked external input, preservation of the last good PDF, and both SyncTeX directions on a child source file.

In one local run the synthetic 300-section document with 300 TikZ drawings and 4,200 citations produced 451 pages including references in 4.48 seconds. A separate JavaScript scan of 200 chapters and 4,000 citations took about 36 ms. These are single-run timings with a local TeX Live 2023 subset and warm caches. Large scanned images, custom fonts, Biber, XeLaTeX, LuaLaTeX, and other Linux distributions remain unverified.

The LaTeX desktop scenario also opens a second native window under Xvfb, verifies that newly compiled text appears there, checks zoom after docking and exercises the X11 title-bar close protocol. It requires xwininfo and libX11. Physical monitor placement is a manual check.
