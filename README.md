# Research Studio

Research Studio is a Linux desktop app for managing research, from your first reading list to a submitted manuscript. Keep papers, notes, code, experiments and deadlines together in one project folder.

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

Trace a claim to its PDF passage, compare findings in a matrix and track screening decisions through a systematic review. Search Crossref or arXiv by choice, then work offline with saved records. These additions require building from source until the next release.

[Follow the fictional shade study from discovery to a manuscript](docs/evidence.md)

![Evidence linked to a PDF passage](docs/screenshots/provenance.png)

## Get started on Linux

1. Download the Linux x86_64 AppImage from the [latest release](https://github.com/antonio-emilio/researchstudio/releases/latest). Allow it to run as a program in your file manager and open it.
2. Choose **Create workspace** and select an empty folder. To try a sample note, copy [the demo workspace](examples/demo-workspace) elsewhere and open the copy.
3. Select **Import paper**, open a PDF and highlight a passage. Change the color labels in **Settings** to fit your reading habits.

Install Git if you want version history and snapshots. Local LaTeX compilation requires a TeX installation and Bubblewrap. Open **LaTeX Studio** to check your setup.

<details>
<summary>Build from source and contribute</summary>

Install Node.js 22.18 or newer, npm, stable Rust and the [Tauri Linux prerequisites](https://tauri.app/start/prerequisites/). From the repository root, run these commands to start the desktop app.

```sh
npm ci
npm run dev
```

Run `npm test` before submitting changes. To build a Linux AppImage and SHA-256 checksum, run `bash scripts/release-linux.sh`. The output is in `src-tauri/target/release/bundle/appimage/`.

Bug reports and pull requests are welcome. Include your Linux distribution, app version and steps to reproduce the issue. Use sample data to keep private research out of public reports.

</details>

## Your data

Back up the entire workspace, including hidden folders. Enable Git only for repositories you trust, and check what you’re sharing before pushing. DOI lookups send the requested DOI to Crossref.

[Security and private reporting](SECURITY.md) · [MIT License](LICENSE) © 2026 Antonio Pereira
