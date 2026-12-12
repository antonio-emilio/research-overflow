# Architecture

React owns transient view state. Native Tauri commands own workspace selection, filesystem writes and Git. Research files are portable and the search index is disposable.

```mermaid
flowchart LR
  Desktop[React desktop] --> IPC[Tauri commands]
  IPC --> FS[Workspace files]
  IPC --> Git[Git CLI]
  FS --> FTS[SQLite FTS5]
  IPC --> FTS
```

Implement in vertical slices. First establish workspace selection and conflict detection, then connect literature and Markdown workflows, then add provenance, Git and search. Finish with workflow tests and native packaging. See ROADMAP.md for the remaining release gates.

Workspace selection grants the native process one canonical root. Files eligible for the UI are enumerated in Rust and the virtualized lists render the visible portion. A filesystem watch advances a generation counter. The UI refreshes when that counter changes, and the search service rebuilds on the next request for the new generation. Research records remain independent of this cache.

```mermaid
sequenceDiagram
  participant Reader as PDF reader
  participant Native as Tauri backend
  participant Disk as Workspace
  Reader->>Native: Read original file
  Native-->>Reader: PDF bytes
  Reader->>Reader: Verify SHA-256 and render requested page
  Reader->>Native: Save sidecar with expected revision
  Native->>Disk: Check revision and atomically replace sidecar
  Reader->>Native: Explicitly export flattened PDF
  Native->>Disk: Create separate PDF
```

Git uses the system CLI under the selected workspace root. Upstream synchronization uses the current branch configuration. Workspace-relative paths and arguments are passed separately from executable names. An explicit push request checks the current commit against the reviewed summary before invoking Git.
