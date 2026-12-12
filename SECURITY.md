# Security

Workspace roots and PDF sources come from native file pickers. Rust validates workspace-relative paths, rejects symlinks it encounters and uses revision hashes and atomic file replacement. Cooperative writers are serialized with an advisory lock. An external process can still race the final revision check or exchange a path component during a filesystem operation. Review those cases before using this build with hostile local writers.

The WebView uses a restrictive content security policy. Markdown HTML is escaped, remote links render as text, and image previews load raster files from the workspace assets directory. The PDF.js reader disables its dynamic evaluation option.

Git runs as the current user. Enable it for repositories you trust. Git repository configuration, filters and credential helpers can run local programs. The app disables repository hooks, filesystem monitor commands, external diffs and text conversion for its Git operations.

Review files before committing. A configurable repository upstream supplies the push destination. The push preview flags common sensitive filenames in outgoing commits and tracked files of at least 50 MiB in the current tree. It does not scan credential contents or measure historical blob sizes. Confidential workspaces may contain unpublished results, copyrighted PDFs or credentials. Institutional policy still applies to uploads to private repositories. Keep independent backups.

Crossref lookup sends the supplied DOI to the Crossref API when the user requests it. Retrieved data stays in the editable form until the user saves it.
