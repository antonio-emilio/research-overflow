# Workspace data

`.researchstudio/workspace.yaml` contains a UUID, name, description and integer format version. Version 1 is supported. Research records use UTF-8 Markdown with YAML frontmatter. New records receive UUIDs. Custom templates under `templates/` may substitute `{{title}}`, `{{date}}` and `{{id}}`.

`literature/papers/<uuid>/` contains `paper.yaml`, `original.pdf` and optional `annotations.json`. The metadata records the original checksum and stable citation key. Each annotation has its own UUID, paper UUID, original checksum, one-based page, type, timestamp, source text, comment and normalized viewport rectangles. PDF exports are separate files. Exported marks are flattened into page content.

Search is an in-memory SQLite FTS5 index of workspace paths and readable file contents up to 1 MiB. The workspace lock resides in the ignored `.researchstudio-cache/` directory.

For a manual backup, save documents and close applications writing into the workspace. Copy the entire directory, including hidden folders and Git metadata if you want history, to another device. Restore into an empty directory, open it in Research Studio and rebuild search. Workspaces that use LFS externally need a separate copy of any LFS objects that a remote cannot supply.

## Code and project files

New projects have their own `projects/<name>-<id>/` directory. The project description is `README.md` and the registry entry is `project.yaml`. Ordinary project files go under `files/` and are tracked by the workspace Git repository, subject to its ignore rules.

A cloned Git project has its own history in `files/`. The parent workspace records the project reference and ignores the checkout. Use **Restore Git checkout** if the checkout is missing after opening the workspace on another machine. Push or back up changes in the independent checkout separately.

Linked folders are opened in place. Their paths are stored as local application data for the selected workspace location. Use **Change linked folder** after moving a linked folder or opening the workspace on a different machine. Existing Markdown records under `projects/` are available under **Existing project records**, and the existing `code/` directory remains accessible under **Workspace code**.

## Diagrams and mind maps

`diagrams/*.diagram.json` stores editable diagrams. Format version 1 records a title, diagram type, shapes with stable UUIDs and positions, and connections between shape UUIDs. **Save** writes the editable diagram; exports are separate versioned PNG files in `assets/diagrams/`.

Open **Diagrams → New diagram** to create a flowchart or start a mind map. Place shapes and connect them with **Connect**. A mind map can add a connected node from the selected idea with **Add branch**. Use **Export PNG** to create an image, then choose **Insert diagram image** in a Markdown note. The note stores a portable relative link to the exported image.

## Literature folders, highlight colors and article notes

The library displays the article's existing `collections` field as virtual folders. Use paths such as `Hardware/Accelerators` to nest categories. A PDF can appear in multiple folders while its original stays in the article directory. Empty folders and workspace-wide highlight labels edited under **Settings → Highlight categories** are stored in `.researchstudio/reading.yaml`. The reader uses `paper.yaml` for general article notes and `annotations.json` for individual passages and their colors. Legacy highlights without a color display as yellow. Annotated PDF exports use the selected colors and remain separate from the original.

## BibTeX search executions

In **Literature → Import BibTeX**, register a query with its database and search expression, choose the execution date and select the database export. Review the entries marked new, duplicate or skipped before confirming. BibTeX citation keys identify rows in an export. The application matches records by normalized DOI or, where the DOI is absent, by an unambiguous normalized title, year and first-author surname. Existing records are left intact.

Saved queries and execution receipts are under `literature/queries/`. Receipts record the date, source filename, SHA-256, counts and the outcome of each entry. Importing the same contents for the same query and date reuses the receipt. An interrupted execution can resume from the same file and date. Metadata-only articles use the same article IDs as PDF-backed records. Open **Metadata → Attach PDF** to add the original PDF later. The execution history includes a chart for comparing new, duplicate and skipped records over time.

## Citations and calendar

**Citations** can filter articles by tag and select individual rows or all visible rows. **Export selected BibTeX** saves a separate `.bib` file at a chosen destination. **Export all** regenerates the workspace's `references.bib`.

**Journal** and **Tasks** share a calendar. Meeting notes in `journal/meetings/` use `date` and fall back to `created` for existing notes. Tasks in `tasks/` use `due`, and standalone deadlines use the same task format with `kind: deadline`. The Dashboard shows incomplete tasks and deadlines due from today through the next 14 days. Calendar entries open their backing Markdown document.
