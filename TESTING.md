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
