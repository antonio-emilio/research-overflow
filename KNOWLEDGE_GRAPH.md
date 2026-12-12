# Knowledge Graph

Open **Knowledge Graph** in the activity bar. Drag the background to pan, use the wheel to zoom, drag a marker to reposition it and select **Pin** to fix it during the session. Select a marker to inspect its links, double-click to open its record, or use **Search graph** and tab through the results. When a result is hidden, **Reveal** opens its neighborhood. The graph stays in an editor tab. From a document's **Knowledge Graph** menu choose **Graph beside document** for a split view.

## Research workflow

1. Open a paper and choose **Create concept**, or select a PDF passage and use **Concept from selection**. Give the concept a title, aliases and a definition. The new Markdown file references the selected entity.
2. In a Markdown editor type `[[` and select a completion. Autocomplete and **Copy link** use `[[stable-id|display title]]`. Plain `[[title]]`, aliases, filenames, workspace paths, relative Markdown links and `[@citation_key]` are also recognized. For ambiguous references use the actual ID. A renamed ID-bearing document retains ID-based links. An old title or path can be registered under **Metadata → Add reference alias**.
3. Select a project, choose **+ Link**, select the concept on the canvas or via **Find target**, choose `implements`, and save. Set the direction, description, evidence text and confidence as needed. Choose **New relationship type** to define an additional style, inverse label and direction. Click an edge or the relationship name to edit or remove a manual relationship. Edit derived relationships at their source.
4. For an experiment, use the following fields in its existing Markdown header. Replace the examples with real IDs, repository-relative path and commit hash.

```yaml
project: project-identifier
commit: 0123456789abcdef0123456789abcdef01234567
code_file: src/transform.py
lines: 20-55
relationships:
  - target: result-identifier
    type: produces
    description: Timing measurements
```

5. Select **Local**, adjust the depth, or use **Find connection** to search paths in either direction. Selecting a path highlights it in the global graph. Under **Filters**, enable **Evidence mode** to focus on support, contradiction, validation, limitations, research gaps and produced results. Paths and connectivity counts describe recorded associations. Scientific interpretation belongs to the researcher.
6. For a commit node use **Verify commit** or **Read source at commit**. For a linked repository, reconnect the folder on each machine. Source previews use the local Git object and are limited to 1 MiB. Line ranges are recorded as metadata. The full source preview is shown.
7. Choose **Filters → Saved views** to save the current layout, filters, depth and center. **Export** writes a snapshot through a native file dialog. Local and global views use the same export controls. JSON retains full visible entity metadata and edges. PNG reflects the canvas, SVG is a simplified vector drawing, GraphML and GEXF carry topology and labels, CSV lists nodes or edges, and Markdown reports contain internal links.

## Data model and implementation

The Rust scanner uses the existing workspace file API and approved project roots. On workspace notifications it compares modification timestamps and lengths and sends changed records and removed paths. The indexing worker caches parsed records and recomputes name resolution, adjacency and diagnostics from them. **Maintenance → Rebuild index** invalidates that cache. No generated database or simulation coordinates are committed.

The primary node ID is the existing entity ID. Paths identify files lacking IDs. Project manifests and their matching README share one node. Annotations retain their existing IDs and point to the owning paper. Commit nodes are scoped by project and hash. Other types can be defined with `type` in Markdown frontmatter. Examples include `concept`, `gap`, `claim`, `hypothesis`, `result`, `topic`, `decision` and `chapter`. The graph reads explicit fields such as `project`, `meeting`, `experiment`, `results`, `citations`, semantic relationship keys and `relationships` lists. Unknown and ambiguous targets appear in Maintenance. Missing citation keys also get external placeholders hidden by default.

The versioned file `knowledge/graph.json` stores manual edges, custom relation definitions, aliases, merge redirects, colors, rejected suggestion pairs and named views. Each manual edge has a UUID, source, target, semantic type, origin, direction, timestamps and optional label, evidence, confidence and description. Inverse labels use that same edge. Writes use the workspace revision check and atomic file replacement. Concept merges redirect references and retain both Markdown files. Use Git history to undo a merge. Deleted targets remain diagnosable. Deleting a PDF annotation offers undo while its reader remains open. The graph itself has no destructive entity deletion command.

**Source Control** shows graph files with other workspace changes. Use the normal Commit All workflow. A clone reconstructs the graph from committed files and project checkouts. External linked folders remain machine-local. Rebuild after changes outside the watched workspace.

Cytoscape.js 3.35.1 (MIT) supplies Canvas rendering, network interaction, hit testing, styles, selection and non-force layouts. Its built-in network model and Canvas renderer integrate directly with the Tauri WebKit view without a WebGL requirement or a DOM element per marker. Sigma/Graphology would require a separate WebGL rendering and layout integration. React Flow targets editable diagrams, and React Force Graph would require more custom styling and interaction code for this inspector. D3 Force 3.0.1 (ISC) runs a finite number of simulation ticks in a separate worker. Dependencies are bundled for offline use. The browser's network is not used to construct the graph.

## Scope and limits

- Global defaults hide source files, individual commits, external references and PDF marks. Enable them in Filters. Local depth is capped at ten. Path search is bounded to twelve hops, twenty returned paths and a queue of 20,000 candidates. High-degree graphs can exhaust those bounds. Search displays up to forty matches at a time.
- Stable IDs protect ID-based references. Path-only files, free-text names and changed citation keys can require alias repair. Markdown extraction covers common inline forms and does not parse every Markdown extension. External citations depend on recorded metadata. Provider lookup and one-click placeholder import are outside this release.
- Suggestions use shared tags and remain outside traversal and confirmed relationships. Analytics use fixed missing-link rules. Type, project and chronological layouts are sorted grids. Automatic community detection, topic clustering, configurable insight rules and dense-group aggregation are not implemented.
- The scanner enumerates files on updates. External project roots are not watched separately. Timestamp-preserving same-length edits can require a rebuild. Extremely large views can still block during Canvas updates. The benchmark in TESTING.md measures the data layer only.
- Saved views exclude camera coordinates and pins. Some binary resources only have metadata or a file path. The inspector does not provide a system file-manager action. Evidence is recorded as text or a relationship to an evidence entity. No automatic scientific verdict is computed.
