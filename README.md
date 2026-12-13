# Research Studio

Research Studio is a desktop app for Linux and Windows for managing research, from your first reading list to a submitted manuscript. Keep papers, notes, code, experiments and deadlines together in one project folder.

**Work offline, without an account.** Your files stay on your computer. Open your PDFs, Markdown notes, BibTeX files and LaTeX sources in other tools whenever you like.

![Research Studio showing a paper with a possible reference in yellow, a question in purple and notes alongside the original PDF](docs/screenshots/reading.png)

## From a paper to a manuscript

- **Build a reading list.** Import PDFs or BibTeX search results. When you repeat a database search, import the new results under the same query to spot duplicates. Attach PDFs later.
- **Connect your findings.** Give highlight colors your own meanings. Link a passage to a note, an experiment or a result and explore those connections in the Knowledge Graph.
- **Plan the work.** Keep meeting notes in the journal and put deadlines on the calendar. Track milestones on the roadmap and see what’s due in the next two weeks.
- **Write and revisit.** Cite papers from your library, turn experimental data into tables and plots, and move the PDF preview to a second monitor. Use Git snapshots to revisit an earlier submission without disturbing your current draft.

| [Dashboard](docs/screenshots/dashboard.png) | [Knowledge Graph](docs/screenshots/graph.png) |
| --- | --- |
| ![Upcoming deadlines and reading progress](docs/screenshots/dashboard.png) | ![Papers and experiments linked to canopy cover](docs/screenshots/graph.png) |
| **[Research Roadmap](docs/screenshots/roadmap.png)** | **[LaTeX Studio](docs/screenshots/latex.png)** |
| ![Fieldwork and writing milestones on a timeline](docs/screenshots/roadmap.png) | ![Manuscript source alongside its compiled PDF](docs/screenshots/latex.png) |

*Screenshots use a fictional study of street trees and summer temperatures.*

## Evidence & Reviews · development build

Trace a claim to its PDF passage, compare findings in a matrix and track screening decisions through a systematic review. Search Crossref or arXiv by choice, then work offline with saved records. These additions are available in the development builds.

[Follow the fictional shade study from discovery to a manuscript](docs/evidence.md)

![Evidence linked to a PDF passage](docs/screenshots/provenance.png)

## Get started on Linux or Windows

Open [Desktop builds](https://github.com/antonio-emilio/researchstudio/actions/workflows/desktop.yml), select a successful run for your commit and download the Linux or Windows artifact. GitHub requires sign-in for these development downloads. Extract the ZIP first. Each package has a SHA-256 checksum. Stable downloads are on [Releases](https://github.com/antonio-emilio/researchstudio/releases). Version 1.0.0 is Linux only.

- **Windows 10/11 x64** — run the setup EXE or install the MSI. Windows may warn about an unsigned installer. Check the source and hash before running it.
- **Linux x86_64** — make the AppImage executable or install the Debian package.



1. Start Research Studio.
2. Choose **Create workspace** and select an empty folder. To try a sample note, copy [the demo workspace](examples/demo-workspace) elsewhere and open the copy.
3. Select **Import paper**, open a PDF and highlight a passage. Change the color labels in **Settings** to fit your reading habits.

Install Git if you want version history and snapshots. Open **LaTeX Studio** to check your setup. Linux compilation uses Bubblewrap and prlimit. On Windows, select a trusted TeX Live installation or TinyTeX folder containing `bin/windows`. Prefer a dedicated location such as `C:\TinyTeX`. TeX may need to read the names of parent directories, so avoid placing it under private folders. Install packages before compiling. MiKTeX detection is experimental.

Windows runs each compiler in a fresh AppContainer with no network capabilities and a memory-limited Job Object. The build works on a temporary copy. If Windows denies access to the compiler, use a dedicated installation with read and execute access for AppContainers. Never change permissions on your workspace or user profile. Compilation fails closed. Editing and exporting sources remain available without TeX.

When moving a workspace between systems, keep hidden folders, use portable filenames and reconnect external project folders. Install Git for Windows for source control.

<details>
<summary>Build from source and contribute</summary>

Install Node.js 22.18 or newer, npm, stable Rust and the [Tauri platform prerequisites](https://tauri.app/start/prerequisites/). From the repository root, run these commands to start the desktop app.

```sh
npm ci
npm run dev
```

Run `npm test` before submitting changes. To build a Linux AppImage and SHA-256 checksum, run `bash scripts/release-linux.sh`. The output is in `src-tauri/target/release/bundle/appimage/`.

On Windows, run `npm run build` from a Visual Studio developer shell with the C++ build tools, Windows SDK and WebView2 installed. Find installers under `src-tauri/target/release/bundle/`.

Pushes to main build each new first-parent commit on both platforms. Artifacts expire after 30 days. Manual runs build the selected revision. Pushing a version tag matching the Tauri version (for example `v1.2.0`) builds both platforms and publishes a release only after both jobs succeed. Tags with a prerelease suffix produce prereleases.

Bug reports and pull requests are welcome. Include your Linux distribution, app version and steps to reproduce the issue. Use sample data to keep private research out of public reports.

</details>

## Your data

Back up the entire workspace, including hidden folders. Enable Git only for repositories you trust, and check what you’re sharing before pushing. DOI lookups send the requested DOI to Crossref.

[Security and private reporting](SECURITY.md) · [MIT License](LICENSE) © 2026 Antonio Pereira
