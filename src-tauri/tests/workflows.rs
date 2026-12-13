use research_studio::{git, index::Index, workspace as ws};
use std::{fs, path::Path, process::Command};

fn git_cli(root: &Path, args: &[&str]) {
    let status = Command::new("git")
        .current_dir(root)
        .args(args)
        .status()
        .unwrap();
    assert!(status.success());
}

#[test]
fn workspace_commit_clone_and_rebuild() {
    let sandbox = tempfile::tempdir().unwrap();
    let root = sandbox.path().join("workspace");
    fs::create_dir(&root).unwrap();
    let created = ws::create(&root, "Research", "Portability test").unwrap();
    assert_eq!(ws::open(&root).unwrap().id, created.id);
    assert!(ws::create(&root, "New title", "").is_err());

    let note = "knowledge/findings.md";
    let revision = ws::write(&root, note, b"# Diffraction\n", None).unwrap();
    assert!(ws::write(&root, note, b"replacement", None).is_err());
    fs::write(root.join(note), b"# Updated diffraction findings\n").unwrap();
    assert!(ws::write(&root, note, b"stale draft", Some(&revision)).is_err());

    let source = sandbox.path().join("paper.pdf");
    let pdf = b"%PDF-1.7\n% storage fixture\n";
    fs::write(&source, pdf).unwrap();
    let paper = ws::import_pdf(
        &root,
        &source,
        "Materials and diffraction".into(),
        vec!["Example, Alex".into()],
        String::new(),
    )
    .unwrap();
    assert!(ws::import_pdf(&root, &source, "Duplicate".into(), vec![], String::new()).is_err());
    let original = format!("literature/papers/{}/original.pdf", paper.id);
    let metadata = format!("literature/papers/{}/paper.yaml", paper.id);
    let revision = ws::read(&root, &metadata).unwrap().revision;
    let mut updated = paper.clone();
    updated.page = 4;
    updated.year = Some(2024);
    ws::save_paper(&root, updated, &revision).unwrap();
    assert_eq!(ws::papers(&root).unwrap()[0].page, 4);
    assert_eq!(fs::read(root.join(&original)).unwrap(), pdf);
    let bib = ws::bibliography(&root).unwrap();
    assert!(bib.contains(&paper.citation_key));
    assert!(bib.contains("year = {2024}"));
    ws::write(&root, "references.bib", bib.as_bytes(), None).unwrap();

    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "Research Studio Test"]);
    git_cli(&root, &["config", "user.email", "test@example.invalid"]);
    assert!(git::run(&root, "status", "").unwrap().contains(note));
    assert!(git::run(&root, "commit-all", " ").is_err());
    let commit = git::run(&root, "commit-all", "Preserve research").unwrap();
    assert!(commit.trim().bytes().all(|byte| byte.is_ascii_hexdigit()));

    let clone =
        git::clone_workspace(sandbox.path(), "clone", root.to_str().unwrap(), false).unwrap();
    assert!(git::clone_workspace(sandbox.path(), "clone", root.to_str().unwrap(), false).is_err());
    assert_eq!(ws::open(&clone).unwrap().id, created.id);
    assert_eq!(fs::read(clone.join(original)).unwrap(), pdf);
    assert_eq!(ws::bibliography(&clone).unwrap(), bib);
    assert!(!clone.join(".researchstudio-cache").exists());
    let mut index = Index::new().unwrap();
    assert!(index.rebuild(&clone).unwrap() >= 4);
    assert!(index
        .search("updated diffraction")
        .unwrap()
        .iter()
        .any(|hit| hit.path == note));
}

#[test]
fn path_validation_rejects_parent_reserved_symlink_and_absolute_paths() {
    let sandbox = tempfile::tempdir().unwrap();
    let root = sandbox.path();
    #[cfg(unix)]
    std::os::unix::fs::symlink("/tmp", root.join("linked")).unwrap();
    for path in [
        "",
        "../outside",
        "/etc/passwd",
        ".git/config",
        ".researchstudio-cache/index",
        #[cfg(unix)]
        "linked/file",
        #[cfg(windows)]
        ".Git/config",
        #[cfg(windows)]
        "knowledge/file.md:stream",
        #[cfg(windows)]
        "con.txt",
        "knowledge/../../file",
    ] {
        assert!(ws::resolve(root, path).is_err(), "{path}");
    }
    assert!(ws::resolve(root, "knowledge/safe.md").is_ok());
}

#[test]
fn nested_repository_blocks_commit_all() {
    let sandbox = tempfile::tempdir().unwrap();
    let root = sandbox.path().canonicalize().unwrap();
    ws::create(&root, "Parent", "").unwrap();
    git::run(&root, "init", "").unwrap();
    let child = root.join("code/child");
    fs::create_dir_all(&child).unwrap();
    git_cli(&child, &["init", "-q"]);
    assert!(git::run(&root, "commit-all", "Parent")
        .unwrap_err()
        .contains("nested repository"));
}

#[test]
fn task_transition_preserves_markdown_and_rejects_stale_updates() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let path = "tasks/check-results.md";
    let text = "---\r\ntitle: Check results\r\nstatus: Todo\r\npriority: High\r\ndue: 2027-01-05\r\n---\r\n\r\n- [ ] Read output\r\n";
    let revision = ws::write(root, path, text.as_bytes(), None).unwrap();
    research_studio::tasks::set_status(root, path, "Doing", &revision).unwrap();
    assert_eq!(
        ws::read(root, path).unwrap().text,
        text.replace("status: Todo", "status: Doing")
    );
    assert!(research_studio::tasks::set_status(root, path, "Done", &revision).is_err());
    let tasks = research_studio::tasks::list(root).unwrap();
    assert_eq!(tasks[0].status, "Doing");
    assert_eq!(tasks[0].due.as_deref(), Some("2027-01-05"));
}

#[test]
fn fetch_pull_and_reviewed_push_use_the_configured_upstream() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let remote = temp.path().join("remote.git");
    fs::create_dir(&root).unwrap();
    git_cli(
        temp.path(),
        &[
            "init",
            "--bare",
            "--initial-branch=main",
            remote.to_str().unwrap(),
        ],
    );
    ws::create(&root, "Remote workflow", "").unwrap();
    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "Research Studio Test"]);
    git_cli(&root, &["config", "user.email", "test@example.invalid"]);
    git::run(&root, "commit-all", "Initial research workspace").unwrap();
    git_cli(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );
    git_cli(&root, &["push", "--set-upstream", "origin", "main"]);
    ws::write(&root, "knowledge/finding.md", b"# A finding", None).unwrap();
    ws::write(&root, "assets/example.env", b"SYNTHETIC=true", None).unwrap();
    ws::write(&root, "assets/.env.example", b"SYNTHETIC=true", None).unwrap();
    git::run(&root, "commit-all", "Share synthetic finding").unwrap();
    let preview = git::run(&root, "push-preview", "").unwrap();
    assert!(preview.contains("origin"));
    assert!(
        preview.contains("sensitive path: assets/.env.example"),
        "{preview}"
    );
    assert!(git::run(&root, "push", "unreviewed").is_err());
    git::run(&root, "push", &preview).unwrap();
    git::run(&root, "fetch", "").unwrap();
    git::run(&root, "pull", "").unwrap();
    assert!(!git::run(&root, "status", "").unwrap().contains("ahead"));
}

#[test]
fn regular_repositories_can_be_initialized_during_clone_with_opt_in() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("ordinary-repository");
    fs::create_dir(&root).unwrap();
    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "Research Studio Test"]);
    git_cli(&root, &["config", "user.email", "test@example.invalid"]);
    let original = b"# Existing project\n";
    fs::write(root.join("README.md"), original).unwrap();
    fs::write(root.join(".gitignore"), b"/build/\n").unwrap();
    git_cli(&root, &["add", "--", "README.md", ".gitignore"]);
    git_cli(&root, &["commit", "-m", "Existing repository"]);
    assert!(ws::open(&root).err().unwrap().contains(ws::MANIFEST));

    let remote = root.to_str().unwrap();
    let err = git::clone_workspace(temp.path(), "clone", remote, false).unwrap_err();
    assert!(err.contains("Set up as a workspace"));
    assert!(!temp.path().join("clone").exists());
    let clone = git::clone_workspace(temp.path(), "clone", remote, true).unwrap();
    assert_eq!(ws::open(&clone).unwrap().name, "clone");
    assert_eq!(fs::read(clone.join("README.md")).unwrap(), original);
    assert_eq!(
        fs::read(clone.join(".gitignore")).unwrap(),
        b"/build/\n/.researchstudio-cache/\n"
    );
    assert!(!ws::manifest_exists(&root).unwrap());
    assert!(clone.join(".git").is_dir());
}

#[test]
fn projects_have_separate_folders_and_show_external_additions() {
    use research_studio::projects::{self, Mode};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let local = temp.path().join("app-data");
    fs::create_dir(&root).unwrap();
    ws::create(&root, "Projects", "").unwrap();
    let first = projects::create(
        &root,
        &local,
        "Simulation",
        Mode::Files,
        None,
        None,
        "2026-12-11",
    )
    .unwrap();
    let second = projects::create(
        &root,
        &local,
        "Simulation",
        Mode::Files,
        None,
        None,
        "2026-12-11",
    )
    .unwrap();
    assert_ne!(first.folder, second.folder);
    let files = projects::source_root(&root, &local, &first.folder).unwrap();
    assert!(files.is_dir());
    assert!(projects::children(&files, "").unwrap().is_empty());
    fs::create_dir(files.join("src")).unwrap();
    fs::write(files.join("src/main.rs"), b"fn main() {}").unwrap();
    assert_eq!(projects::children(&files, "").unwrap()[0].name, "src");
    assert_eq!(
        projects::children(&files, "src").unwrap()[0].name,
        "main.rs"
    );
    assert_eq!(
        ws::read(&files, "src/main.rs").unwrap().text,
        "fn main() {}"
    );
    assert!(projects::children(&files, "../").is_err());
    assert!(root
        .join(format!("projects/{}/README.md", first.folder))
        .is_file());
    assert_eq!(projects::list(&root).unwrap().len(), 2);
}

#[test]
fn linked_checkout_and_git_clone_preserve_the_source_repository() {
    use research_studio::projects::{self, Mode};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let local = temp.path().join("app-data");
    let source = temp.path().join("external");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&source).unwrap();
    ws::create(&root, "Projects", "").unwrap();
    git::run(&source, "init", "").unwrap();
    git_cli(&source, &["config", "user.name", "Research Studio Test"]);
    git_cli(&source, &["config", "user.email", "test@example.invalid"]);
    fs::write(source.join("analysis.py"), b"print('result')\n").unwrap();
    git_cli(&source, &["add", "analysis.py"]);
    git_cli(&source, &["commit", "-m", "Original analysis"]);

    let linked = projects::create(
        &root,
        &local,
        "External",
        Mode::Linked,
        None,
        Some(&source),
        "2026-12-11",
    )
    .unwrap();
    let linked_root = projects::source_root(&root, &local, &linked.folder).unwrap();
    assert_eq!(linked_root, source.canonicalize().unwrap());
    assert_eq!(
        projects::children(&linked_root, "").unwrap()[0].name,
        "analysis.py"
    );
    assert!(
        !ws::read(&root, &format!("projects/{}/project.yaml", linked.folder))
            .unwrap()
            .text
            .contains(source.to_str().unwrap())
    );
    assert!(ws::read(&linked_root, ".git/config").is_err());

    let clone = projects::create(
        &root,
        &local,
        "Clone",
        Mode::Git,
        Some(source.to_string_lossy().into()),
        None,
        "2026-12-11",
    )
    .unwrap();
    let checkout = projects::source_root(&root, &local, &clone.folder).unwrap();
    assert!(checkout.join(".git").is_dir());
    assert_eq!(
        fs::read(checkout.join("analysis.py")).unwrap(),
        b"print('result')\n"
    );
    assert!(git::run(&source, "status", "").unwrap().lines().count() == 1);
    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "Research Studio Test"]);
    git_cli(&root, &["config", "user.email", "test@example.invalid"]);
    git::run(&root, "commit-all", "Projects and references").unwrap();
    assert!(git::run(&root, "status", "").unwrap().lines().count() == 1);
}

#[test]
fn diagram_round_trip_and_png_export_preserve_editable_data() {
    use research_studio::diagrams::{self, Diagram, Kind};
    use serde_json::json;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    ws::create(root, "Research", "").unwrap();
    let path = diagrams::create(root, "Analysis map".into(), Kind::Mindmap).unwrap();
    let document = diagrams::read(root, &path).unwrap();
    let mut graph: serde_json::Value = serde_json::from_str(&document.text).unwrap();
    assert_eq!(graph["nodes"].as_array().unwrap().len(), 1);
    let first = graph["nodes"][0]["id"].clone();
    let second = uuid::Uuid::new_v4().to_string();
    graph["nodes"].as_array_mut().unwrap().push(json!({
        "id": second, "shape": "box", "label": "Evidence", "color": 3, "x": 620, "y": 240
    }));
    graph["edges"] = json!([{ "from": first, "to": second }]);
    let valid: Diagram = serde_json::from_value(graph.clone()).unwrap();
    let revision = diagrams::save(root, &path, &valid, Some(&document.revision)).unwrap();
    assert!(diagrams::save(root, &path, &valid, Some(&document.revision)).is_err());
    graph["edges"][0]["to"] = json!(uuid::Uuid::new_v4().to_string());
    let invalid: Diagram = serde_json::from_value(graph).unwrap();
    assert!(diagrams::save(root, &path, &invalid, Some(&revision)).is_err());
    assert!(diagrams::read(root, "diagrams/../outside.diagram.json").is_err());

    let png = include_bytes!("../icons/32x32.png");
    let exported = diagrams::export_png(root, &path, png).unwrap();
    assert!(exported.starts_with("assets/diagrams/"));
    assert_eq!(fs::read(root.join(exported)).unwrap(), png);
    assert!(diagrams::export_png(root, &path, b"not a png").is_err());
    assert_eq!(diagrams::read(root, &path).unwrap().revision, revision);
    assert_eq!(diagrams::list(root).unwrap().len(), 1);
    let mut index = Index::new().unwrap();
    index.rebuild(root).unwrap();
    assert!(index
        .search("Evidence")
        .unwrap()
        .iter()
        .any(|item| item.path == path));
}

#[test]
fn reading_preferences_persist_labels_and_nested_folders() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let (mut preferences, missing) = research_studio::reading::read(root).unwrap();
    assert!(missing.is_none());
    preferences
        .colors
        .insert("purple".into(), "Dúvida para revisar".into());
    preferences.folders.push("Hardware/Aceleradores".into());
    let revision = research_studio::reading::save(root, &preferences, None).unwrap();
    let (mut saved, actual) = research_studio::reading::read(root).unwrap();
    assert_eq!(actual.as_deref(), Some(revision.as_str()));
    assert_eq!(saved.colors["purple"], "Dúvida para revisar");
    assert_eq!(saved.folders, ["Hardware/Aceleradores"]);
    assert!(research_studio::reading::save(root, &saved, None).is_err());
    saved.folders.push("../outside".into());
    assert!(research_studio::reading::save(root, &saved, Some(&revision)).is_err());
}

#[test]
fn repeated_bibtex_search_imports_only_new_metadata_and_attaches_pdf_later() {
    use research_studio::bibliography_import::{self as bib, Batch};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    ws::create(root, "Review", "").unwrap();
    let query = bib::create_query(
        root,
        "Accelerators".into(),
        "Scopus".into(),
        "TITLE-ABS-KEY(accelerator)".into(),
    )
    .unwrap();
    let first = Batch {
        date: "2026-12-11".into(), filename: "scopus-11.bib".into(),
        contents: r#"@string{venue = "Example Proceedings"}
@inproceedings{one, title = {{FPGA} acceleration for research}, author = {Silva, Anna and Rocha, Ruth}, year = {2024}, booktitle = venue, doi = {https://doi.org/10.1000/Test}}
@article{two, title = {Another architecture without DOI}, author = {Jones, Alex}, year = {2023}, journal = {Example}}
@article{one, title = {{FPGA} acceleration for research}, author = {Silva, Anna}, year = {2024}, doi = {10.1000/test}}"#.into(),
    };
    let review = bib::preview(root, &query.id, &first).unwrap();
    assert_eq!(
        (
            review.counts.new,
            review.counts.duplicate,
            review.counts.skipped
        ),
        (2, 1, 0)
    );
    assert!(ws::papers(root).unwrap().is_empty());
    let recorded = bib::commit(root, &query.id, &first, &review.signature).unwrap();
    let annotated = recorded.rows[0].matched_id.as_deref().unwrap();
    assert_eq!(recorded.rows[2].matched_id.as_deref(), Some(annotated));
    assert!(
        bib::preview(root, &query.id, &first)
            .unwrap()
            .already_imported
    );
    let second = Batch {
        date: "2026-12-20".into(), filename: "scopus-20.bib".into(),
        contents: r#"@article{differentKey, title={Updated title in database}, doi={DOI:10.1000/TEST}}
@article{missingDoi, title={Another Architecture Without DOI}, author={Alex Jones}, year=2023}
@article{newItem, title={Completely new architecture}, author={Chen, Ada}, year=2026, doi={10.1000/new}}
@article{withoutTitle, year=2021}"#.into(),
    };
    let review = bib::preview(root, &query.id, &second).unwrap();
    assert_eq!(
        (
            review.counts.new,
            review.counts.duplicate,
            review.counts.skipped
        ),
        (1, 2, 1)
    );
    assert_eq!(
        review.rows[1].reason,
        "Matching title, year and first author"
    );
    assert!(bib::commit(root, &query.id, &second, "unreviewed").is_err());
    bib::commit(root, &query.id, &second, &review.signature).unwrap();
    let runs = bib::runs(root, &query.id).unwrap();
    assert_eq!(
        runs.iter().map(|run| run.counts.new).collect::<Vec<_>>(),
        [2, 1]
    );
    assert!(runs.iter().all(|run| run.complete));
    let paper = ws::papers(root)
        .unwrap()
        .into_iter()
        .find(|paper| paper.id == annotated)
        .unwrap();
    assert_eq!(paper.bibliographic.venue, "Example Proceedings");
    assert_eq!(paper.doi, "10.1000/test");
    assert!(paper.checksum.is_empty());
    let pdf = root.join("test.pdf");
    fs::write(&pdf, b"%PDF-1.7\n% fixture").unwrap();
    let attached = ws::attach_pdf(root, &paper.id, &pdf).unwrap();
    assert_eq!(attached.title, paper.title);
    assert_eq!(attached.citation_key, paper.citation_key);
    assert_eq!(attached.checksum, ws::digest(&fs::read(&pdf).unwrap()));
    assert!(ws::attach_pdf(root, &paper.id, &pdf).is_err());
    assert_eq!(ws::papers(root).unwrap().len(), 3);
}

#[test]
fn selected_bibliography_serializes_only_requested_papers() {
    let sandbox = tempfile::tempdir().unwrap();
    let root = sandbox.path();
    ws::create(root, "Research", "").unwrap();
    let mut papers = Vec::new();
    for title in ["Selected article", "Other article"] {
        let source = root.join("fixture.pdf");
        fs::write(&source, format!("%PDF-1.7\n% {title}\n")).unwrap();
        papers.push(ws::import_pdf(root, &source, title.into(), vec![], String::new()).unwrap());
    }
    let selection = ws::bibliography_for_papers(root, &[papers[0].id.clone()]).unwrap();
    assert!(selection.contains("Selected article"));
    assert!(!selection.contains("Other article"));
    assert!(ws::bibliography_for_papers(root, &[]).is_err());
    assert!(ws::bibliography_for_papers(root, &["removed".into()]).is_err());
    assert!(ws::bibliography(root).unwrap().contains("Other article"));
}

#[test]
fn calendar_uses_existing_dates_and_preserves_scheduled_templates() {
    use research_studio::tasks;
    let sandbox = tempfile::tempdir().unwrap();
    let root = sandbox.path();
    ws::create(root, "Research", "").unwrap();
    ws::write(
        root,
        "journal/meetings/legacy.md",
        b"---\ntitle: Legacy meeting\ncreated: 2026-12-11\n---\n# Notes\n",
        None,
    )
    .unwrap();
    let meeting = tasks::schedule(
        "---\ntitle: New meeting\ncreated: 2026-12-12\ndate: 2026-12-13\n---\n\n# Agenda\n",
        "2026-12-20",
        "meeting",
    )
    .unwrap();
    assert!(meeting.ends_with("\n\n# Agenda\n"));
    ws::write(root, "journal/meetings/new.md", meeting.as_bytes(), None).unwrap();
    let meetings = tasks::list_meetings(root).unwrap();
    assert_eq!(meetings[0].date.as_deref(), Some("2026-12-11"));
    assert_eq!(meetings[1].date.as_deref(), Some("2026-12-20"));

    let task = tasks::schedule(
        "---\r\ntitle: Submit article\r\ndue: null\r\npriority: High\r\n---\r\n# Checklist\r\n",
        "2026-12-21",
        "deadline",
    )
    .unwrap();
    assert!(task.ends_with("---\r\n# Checklist\r\n"));
    ws::write(root, "tasks/submission.md", task.as_bytes(), None).unwrap();
    let tasks = tasks::list(root).unwrap();
    assert_eq!(tasks[0].due.as_deref(), Some("2026-12-21"));
    assert_eq!(tasks[0].status, "Todo");
    assert_eq!(tasks[0].priority, "High");
    assert_eq!(tasks[0].kind, "deadline");
}

#[test]
fn graph_rebuilds_after_commit_clone_and_branch_switch() {
    use research_studio::{graph, projects};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("source");
    fs::create_dir(&root).unwrap();
    let local = temp.path().join("links");
    ws::create(&root, "Traceability", "").unwrap();
    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "Graph Test"]);
    git_cli(&root, &["config", "user.email", "graph@example.invalid"]);
    let pdf = temp.path().join("source.pdf");
    fs::write(&pdf, b"%PDF-1.7\n% storage fixture\n").unwrap();
    let article = ws::import_pdf(&root, &pdf, "Algorithms".into(), vec![], String::new()).unwrap();
    let project = projects::create(
        &root,
        &local,
        "Transform",
        projects::Mode::Files,
        None,
        None,
        "2026-12-12",
    )
    .unwrap();
    let code = format!("projects/{}/files/test.py", project.folder);
    ws::write(&root, &code, b"print(42)", None).unwrap();
    git::run(&root, "commit-all", "Implementation").unwrap();
    let hash = git_cli_output(&root, &["rev-parse", "HEAD"]);
    assert_eq!(
        git::revision_text(&root, &hash, Some(&code)).unwrap(),
        "print(42)"
    );
    for (path, id, kind, link) in [
        (
            "knowledge/concept.md",
            "algorithm",
            "concept",
            article.id.as_str(),
        ),
        ("knowledge/note.md", "record", "note", "algorithm"),
        (
            "experiments/test.md",
            "experiment",
            "experiment",
            project.id.as_str(),
        ),
        ("experiments/result.md", "output", "result", "experiment"),
        (
            "publications/article.md",
            "publication",
            "publication",
            "output",
        ),
        ("tasks/followup.md", "task", "task", "publication"),
    ] {
        let extra = if id == "experiment" {
            format!("commit: {hash}\n")
        } else {
            String::new()
        };
        let text = format!("---\nid: {id}\ntype: {kind}\n{extra}---\n[[{link}]]");
        ws::write(&root, path, text.as_bytes(), None).unwrap();
    }
    let manual = serde_json::json!({"edges":[{"id":"link","source":project.id,"target":"algorithm","type":"implements","origin":"manual"}]});
    ws::write(
        &root,
        "knowledge/graph.json",
        manual.to_string().as_bytes(),
        None,
    )
    .unwrap();
    assert!(git::run(&root, "status", "")
        .unwrap()
        .contains("knowledge/graph.json"));
    git::run(&root, "commit-all", "Research context").unwrap();
    let clone =
        git::clone_workspace(temp.path(), "restored", root.to_str().unwrap(), false).unwrap();
    let scan = |root: &Path| {
        let data =
            serde_json::to_value(graph::scan(root, &local, Default::default()).unwrap()).unwrap();
        let mut docs = std::collections::BTreeMap::new();
        for file in data["changed"].as_array().unwrap() {
            docs.insert(
                file["path"].as_str().unwrap().to_string(),
                file["text"].clone(),
            );
        }
        docs
    };
    assert_eq!(scan(&root), scan(&clone));
    assert_eq!(
        ws::read(&clone, "knowledge/graph.json").unwrap().text,
        manual.to_string()
    );
    git_cli(&clone, &["checkout", "-b", "early", &hash]);
    assert!(!scan(&clone).contains_key("experiments/result.md"));
    git_cli(&clone, &["checkout", "-"]);
    assert_eq!(scan(&root), scan(&clone));
}
fn git_cli_output(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success());
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

#[test]
fn snapshots_isolate_history_verify_restore_and_clone() {
    use research_studio::history::*;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("research");
    fs::create_dir(&root).unwrap();
    ws::create(&root, "History", "").unwrap();
    git::run(&root, "init", "").unwrap();
    git_cli(&root, &["config", "user.name", "History tests"]);
    git_cli(&root, &["config", "user.email", "history@example.invalid"]);
    let path = "knowledge/context.md";
    ws::write(&root, path, b"first", None).unwrap();
    let pdf = dir.path().join("sample.pdf");
    fs::write(&pdf, b"%PDF-1.7\nfixture").unwrap();
    let paper = ws::import_pdf(&root, &pdf, "Paper".into(), vec![], String::new()).unwrap();
    let folder = format!("literature/papers/{}", paper.id);
    ws::write(&root, &format!("{folder}/annotations.json"), b"[]", None).unwrap();
    let head = git::run(&root, "commit-all", "initial")
        .unwrap()
        .trim()
        .to_string();
    let snapshot = Snapshot {
        id: String::new(),
        title: "Initial".into(),
        tag: "research/initial".into(),
        commit: head.clone(),
        created: "2026-12-12".into(),
        category: "Milestone".into(),
        description: "Testing".into(),
        notes: "A\nB".into(),
        links: vec![],
        tags: vec![],
        author: String::new(),
        branch: String::new(),
        dependencies: vec![],
        problem: String::new(),
    };
    let saved = create(&root, snapshot.clone()).unwrap();
    assert_eq!(saved.notes, "A\nB");
    assert!(create(&root, snapshot.clone()).is_err());
    assert!(create(
        &root,
        Snapshot {
            tag: "bad..ref".into(),
            ..snapshot.clone()
        }
    )
    .is_err());
    assert!(verify(&root, &saved, 0).unwrap()["issues"]
        .as_array()
        .unwrap()
        .is_empty());
    fs::write(root.join(path), "second").unwrap();
    git_cli(&root, &["add", path]);
    fs::write(root.join(path), "third").unwrap();
    fs::write(root.join("untracked"), "keep").unwrap();
    let state = || {
        [
            git_cli_output(&root, &["branch", "--show-current"]),
            git_cli_output(&root, &["ls-files", "--stage"]),
            git_cli_output(&root, &["status", "--porcelain"]),
            fs::read_to_string(root.join(path)).unwrap(),
            fs::read_to_string(root.join("untracked")).unwrap(),
        ]
    };
    let before = state();
    assert_eq!(blob(&root, &head, path).unwrap(), b"first");
    assert_eq!(
        blob(&root, &head, &format!("{folder}/original.pdf")).unwrap(),
        fs::read(pdf).unwrap()
    );
    assert!(tree(&root, &head, true)
        .unwrap()
        .iter()
        .any(|f| f.text.as_deref() == Some("[]")));
    assert!(blob(&root, &head, "../etc/passwd").is_err());
    assert!(revision(&root, "--help").is_err());
    let tar = dir.path().join("research.tar");
    archive(&root, &saved.tag, &tar).unwrap();
    assert!(
        verify_archive(&tar).unwrap()["verified_files"]
            .as_u64()
            .unwrap()
            > 0
    );
    assert_eq!(before, state());
    let second = create(
        &root,
        Snapshot {
            tag: "research/dirty".into(),
            ..snapshot.clone()
        },
    )
    .unwrap();
    assert_eq!(second.commit, head);
    assert_eq!(before, state());
    assert!(restore(&root, &head, path, Some("stale")).is_err());
    restore(&root, &head, path, Some(&ws::digest(b"third"))).unwrap();
    assert_eq!(fs::read(root.join(path)).unwrap(), b"first");
    let pointer = format!(
        "version https://git-lfs.github.com/spec/v1\noid sha256:{}\nsize 2\n",
        "0".repeat(64)
    );
    fs::write(root.join("artifact"), pointer).unwrap();
    git::run(&root, "commit-all", "Artifact").unwrap();
    let latest = create(
        &root,
        Snapshot {
            commit: "HEAD".into(),
            tag: "research/second".into(),
            ..snapshot.clone()
        },
    )
    .unwrap();
    assert!(verify(&root, &latest, 0).unwrap()["issues"]
        .to_string()
        .contains("Missing local LFS"));
    assert!(compare(&root, &head, &latest.commit)
        .unwrap()
        .contains("artifact"));
    let historic = create(
        &root,
        Snapshot {
            tag: "research/old".into(),
            ..snapshot
        },
    )
    .unwrap();
    assert_eq!(historic.commit, head);
    let clone = git::clone_workspace(dir.path(), "cloned", root.to_str().unwrap(), false).unwrap();
    assert_eq!(catalog(&clone).unwrap().len(), 4);
    assert_eq!(blob(&clone, &saved.commit, path).unwrap(), b"first");

    let remote = dir.path().join("bare");
    git_cli(&root, &["init", "--bare", remote.to_str().unwrap()]);
    git_cli(
        &root,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );
    let branch = git_cli_output(&root, &["branch", "--show-current"]);
    git_cli(
        &root,
        &[
            "config",
            &format!("branch.{}.remote", branch.trim()),
            "origin",
        ],
    );
    git_cli(
        &root,
        &[
            "config",
            &format!("branch.{}.merge", branch.trim()),
            "refs/heads/main",
        ],
    );
    let preview = sync(&root, &saved.tag, "push", None).unwrap();
    assert!(sync(&root, &saved.tag, "push", Some("stale")).is_err());
    assert!(sync(&root, "", "discover", None).unwrap().is_empty());
    sync(&root, &saved.tag, "push", Some(&preview)).unwrap();
    git_cli(
        &clone,
        &["remote", "set-url", "origin", remote.to_str().unwrap()],
    );
    git_cli(&clone, &["tag", "-d", &saved.tag]);
    let fetch = sync(&clone, &saved.tag, "fetch", None).unwrap();
    sync(&clone, &saved.tag, "fetch", Some(&fetch)).unwrap();
    assert_eq!(catalog(&clone).unwrap().len(), 4);
}

#[test]
#[ignore = "synthetic multi-year repository benchmark"]
fn snapshot_scale() {
    use research_studio::history::*;
    use std::{io::Write, process::Stdio, time::Instant};
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    git_cli(root, &["init", "-b", "main"]);
    git_cli(root, &["config", "user.name", "Scale tests"]);
    git_cli(root, &["config", "user.email", "scale@example.invalid"]);
    let data = vec![42u8; 64 * 1024 * 1024];
    let oid = ws::digest(&data);
    let base = root.join(format!(".git/lfs/objects/{}/{}", &oid[..2], &oid[2..4]));
    fs::create_dir_all(&base).unwrap();
    fs::write(base.join(&oid), &data).unwrap();
    let mut git = Command::new("git")
        .current_dir(root)
        .args(["fast-import", "--quiet"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stream = git.stdin.take().unwrap();
    for i in 1..=2000 {
        writeln!(
            stream,
            "commit refs/heads/main\ncommitter Test <scale@example.invalid> {} +0000\ndata 4\ntest",
            1700000000 + i
        )
        .unwrap();
        if i == 1 {
            for n in 0..2000 {
                let body = format!("title: Paper {n}\n");
                writeln!(
                    stream,
                    "M 100644 inline literature/papers/{n}/paper.yaml\ndata {}\n{body}",
                    body.len()
                )
                .unwrap();
            }
            let body = format!(
                "version https://git-lfs.github.com/spec/v1\noid sha256:{oid}\nsize {}\n",
                data.len()
            );
            writeln!(
                stream,
                "M 100644 inline artifact\ndata {}\n{body}",
                body.len()
            )
            .unwrap();
        }
        writeln!(
            stream,
            "M 100644 inline experiments/results/{i}.txt\ndata 1\nx\n"
        )
        .unwrap();
    }
    drop(stream);
    assert!(git.wait().unwrap().success());
    let hashes = git_cli_output(root, &["rev-list", "HEAD"]);
    assert_eq!(hashes.lines().count(), 2000);
    for (n, h) in hashes.lines().step_by(10).enumerate() {
        create(
            root,
            Snapshot {
                id: String::new(),
                title: format!("Scale {n}"),
                tag: format!("research/scale-{n}"),
                commit: h.into(),
                created: "2026-12-12".into(),
                category: "Test".into(),
                description: String::new(),
                notes: String::new(),
                links: vec![],
                tags: vec![],
                author: String::new(),
                branch: String::new(),
                dependencies: vec![],
                problem: String::new(),
            },
        )
        .unwrap();
    }
    let now = Instant::now();
    assert_eq!(catalog(root).unwrap().len(), 200);
    eprintln!("catalog {:?}", now.elapsed());
    let now = Instant::now();
    let files = tree(root, "HEAD", true).unwrap();
    assert_eq!(files.len(), 4001);
    assert_eq!(files.iter().filter(|f| f.text.is_some()).count(), 2000);
    eprintln!("tree {:?}", now.elapsed());
    let now = Instant::now();
    assert_eq!(blob(root, "HEAD", "artifact").unwrap(), data);
    eprintln!("local LFS {:?}", now.elapsed());
}
