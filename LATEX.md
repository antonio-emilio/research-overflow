# LaTeX Studio

## Architecture and security decisions

Use a lazy React tab inside the existing Tauri window. Keep LaTeX edits in CodeMirror 6, use KaTeX for local equation previews and reuse the PDF.js reader for the compiled document. Builders produce standard source for explicit insertion. The workspace revision API protects external edits. Project files live in `publications/<uuid>/manuscript/`, with descriptive metadata and review notes in a sibling `manuscript.json`. Normal Git, graph, full-text search and historical views share these paths.

A dedicated Rust service owns project import, file boundaries, compilation and exports. Use the zip crate with deflate support for typical Overleaf archives. Stage imports before publishing, reject traversal, symbolic links and duplicate names, and bound expansion. Keep transient builds outside Git. Preserve submission artifacts only by explicit action.

Use a fixed multipass TeX engine and bibliography sequence with argument arrays. Never run project build recipes, latexmk configuration, shell commands or network installers. Require Linux Bubblewrap with new namespaces and an isolated working copy for compilation. Expose system runtime resources and a selected TeX installation, clear the parent environment, disable shell escape and cap subprocess resources. Refuse to build when isolation fails. Offline editing and source export remain available.
## First use

Choose **LaTeX Studio** in the activity bar. On Ubuntu 24.04 the system tools are under /usr. If you have a standalone trusted TeX folder with bin/pdflatex, choose **Select TeX folder** and confirm its location. The setting is local to this user. The runtime is separate from the AppImage and the workspace. Opening a project cannot select executable paths. **System** restores /usr.

For the local installation prepared alongside this workspace choose the TeX-Live-local folder containing bin, lib and texmf-dist. It supplies pdfLaTeX, BibTeX, MakeIndex, SyncTeX, IEEEtran, booktabs, PGFPlots, algorithms and a subset of TeX Live 2023. It was assembled from hash-checked Ubuntu packages in user space. It uses English hyphenation and a limited font map. It is intended for this Linux installation and has no automatic update mechanism.

For a system-managed installation on Ubuntu or Debian, review the suggested package set in the environment card. You may also need texlive-xetex, texlive-luatex, biber, language packs or publisher files. On Fedora use DNF to find the TeX Live packages providing the selected engine, BibTeX and SyncTeX. On Arch use pacman to locate the TeX Live collections for the packages in your preamble. These distributions have not been tested here. Linux requires /usr/bin/bwrap and /usr/bin/prlimit with permission to create isolated namespaces. Other operating systems are unsupported.

## Writing and reviewing

1. Create a manuscript, select **Import ZIP / TeX**, or import a directory. To import an existing Git checkout select the folder. This copies the working files and excludes Git internals. Use the workspace Git controls for versioning. Review the root selection when a project has multiple documents. Nested projects compile in the root document's directory.
2. Use the explorer to create files with relative names such as sections/method.tex. Include them with the regular LaTeX input command. Each open buffer has a tab. **Save** writes all changed buffers after checking revisions. **Reload from disk** asks about unsaved source changes. Refresh after adding files externally. The inspector supports document structure, cross-file search, citation usage and links.
3. Place the cursor in the document body. Use the toolbar or Ctrl+Shift+M/T/I/C/R for equations, tables, figures, citations and references. Ctrl+Alt+P opens the snippet library. Ctrl+B/I wraps selected text, Ctrl+Space suggests commands, Ctrl+F searches the current source and Ctrl+Shift+F searches project text. Ctrl+S saves and Ctrl+Enter builds.
4. Builders let you edit the generated source. The raw preview takes priority until you resume generation. Review proposed package lines and bibliography changes before confirming. Verify class compatibility yourself, especially subcaption with publisher templates. Cancelling a builder leaves the source untouched. Select a complete supported booktabs table to reopen it. Complex tables remain editable in source mode.
5. Use CSV, TSV or a copied spreadsheet range for tables and numeric plots. Imported experiment values are embedded in the source with a provenance comment. Check the data before insertion. Use **Copy research asset** for experiment figures or **Import asset** for local files. Pick several images in Figure for a multi-panel layout. Figures must be in supported engine formats. The grid, plot and KaTeX previews are approximate. The compiled PDF is authoritative.
6. **Cite** searches the literature library. Add a quotation from a selected paper when available. The application regenerates studio-references.bib from selected paper IDs and records its checksum. **Linked research → Sync references** updates it. Maintain hand-written entries separately. Duplicate keys and hand edits in the managed file block regeneration. Resolve conflicts explicitly. Type a citation directly for manual entries.
7. **Research** links tasks, milestones and experiments. The graph indexes the manuscript, source files, citations and labeled objects. Use **Review** to anchor a comment to a line, suggest a replacement, apply it in the editor, create a task or resolve a thread. Task and review status are independent. **Settings** saves single-file root templates under templates/latex. Saved snippets live in project metadata and are available from other manuscripts.
8. Choose manual builds, on save or after idle. Automatic compilation starts disabled for every new session. Each build saves changes, starts clean, then runs the selected engine, BibTeX or Biber and MakeIndex when detected, and two more TeX passes. Draft uses a single pass. Stop cancels the active job. Check Problems and Log. Click file-line errors, use the PDF arrow for forward SyncTeX and double-click the PDF to return to source.
9. Run a final compile after all edits. **Submission → Preserve PDF and build record** writes archived-outputs/<build-id>/submission.pdf and build.json. Review the Git changes, commit and use **Snapshot** for a historical tag. Historical tabs display committed files and PDFs without executing the compiler. Neither saving nor compiling commits, pushes or shares research.

## Using a second monitor

After a successful build, select **Detach PDF** beside the compilation mode. Drag the new window to your second display and resize or maximize it independently. The manuscript editor uses the space freed by the preview. Each manuscript has its own preview window.

The detached PDF follows successful manual and automatic builds. A failed build leaves the last successful PDF visible. Use the source toolbar’s PDF arrow or double-click the PDF for SyncTeX after a successful build. Select **Dock PDF** in either window or close the preview to restore the previous layout, page and zoom. Closing the manuscript also closes its preview.

## Portability

Export **Overleaf ZIP** for a filtered source tree or **Full source ZIP** for all project files. Inspect full exports before use because they can include imported scripts. **Submission ZIP** includes the filtered source, submission.pdf, build.json and generated bibliography output when available. Source hashes are checked before packaging. Export to a new path outside the source folder. The manifest records SHA-256 hashes, engine version, pass sequence, root document and build time. It does not freeze system fonts or every TeX package.

For an independent build, unzip the archive, enter the main file's directory and use your normal trusted TeX environment. The example below assumes a trusted pdfLaTeX manuscript with a BibTeX bibliography. Omit the BibTeX step for a document without a bibliography. For the prepared local installation, source its activate.sh in Bash first. Terminal compilation is outside Studio's sandbox.

```sh
pdflatex -no-shell-escape -interaction=nonstopmode main.tex
bibtex main.aux
pdflatex -no-shell-escape -interaction=nonstopmode main.tex
pdflatex -no-shell-escape -interaction=nonstopmode main.tex
```

## Boundaries and incomplete work

- Installed package licenses checked locally include CodeMirror legacy modes and UIW (MIT), KaTeX (MIT), PDF.js (Apache-2.0) and zip (MIT). Native React controls keep table data and generated text local. Direct engine invocation keeps the accepted commands small and auditable. latexmk, ChkTeX, Tectonic and TexLab are listed for discovery only. General latexmk recipes, shell escape, minted and external converters are unavailable.
- The Linux profile exposes /usr and selected TeX and font configuration read-only, a private temporary filesystem and the copied manuscript. It uses a new network and PID namespace, drops capabilities and disables shell escape. This is a reduced filesystem view with system executables available. It is not a VM or a formal security guarantee. Keep TeX, Bubblewrap and the host system updated. There is no fallback to non-isolated compilation.
- One build runs at a time. Time limits are 5–300 seconds and the address-space setting is 512–4096 MiB per process. A file is capped at 128 MiB. The import and working tree limits are 10,000 files and 384 MiB. Build tree limits are polled, so short spikes can exceed them. Logs are capped at 8 MiB per pass. The app retains up to four recent project builds until exit. Preserve important output explicitly.
- The editor accepts UTF-8 text. Outline, reference and graph extraction use patterns with a 16 MiB indexing budget. Macro expansion and arbitrary LaTeX round trips are unsupported. Existing manual bibliography conflicts, changed keys and broken anchors need human review. Visual table editing covers a strict booktabs subset. Merged cells, multi-page tables and complex headers require hand editing. Spreadsheet import uses pasted cells or delimited text. There is no native XLSX parser, SVG conversion, full WYSIWYG mode, LSP or online Overleaf synchronization.
- Templates are starters. Anonymous submission checks, package availability, bibliography consistency, PDF compliance and source completeness require manual review. Compiler configuration is global with a per-project engine. Custom shortcuts, comprehensive publisher workflows, external historical recompilation, special archive profiles and hard aggregate disk and memory quotas remain future work. Only pdfLaTeX and BibTeX were exercised with real manuscripts here.

