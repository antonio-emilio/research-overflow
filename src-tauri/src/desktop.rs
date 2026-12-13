use crate::{
    git,
    index::{Hit, Index},
    workspace::{self as ws, error, Document, Entry, Paper, Result, Workspace},
};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[derive(Clone)]
struct Active {
    root: PathBuf,
    generation: Arc<AtomicU64>,
    index: Arc<Mutex<(Option<u64>, Index)>>,
    _watcher: Arc<RecommendedWatcher>,
}
#[derive(Default)]
struct Session(Mutex<Option<Active>>);

impl Session {
    fn active(&self) -> Result<Active> {
        self.0
            .lock()
            .map_err(error)?
            .clone()
            .ok_or_else(|| "Open a workspace first.".into())
    }
}

#[derive(Serialize)]
struct Opened {
    root: PathBuf,
    workspace: Workspace,
}

#[derive(Serialize, Deserialize)]
struct Recent {
    root: PathBuf,
    name: String,
}

fn recent_file(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(error)?
        .join("recents.json"))
}

fn read_recents(app: &AppHandle) -> Vec<Recent> {
    recent_file(app)
        .ok()
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn record_recent(app: &AppHandle, opened: &Opened) -> Result<()> {
    use std::io::Write;
    let mut entries = read_recents(app);
    entries.retain(|entry| entry.root != opened.root);
    entries.insert(
        0,
        Recent {
            root: opened.root.clone(),
            name: opened.workspace.name.clone(),
        },
    );
    entries.truncate(6);
    let path = recent_file(app)?;
    let parent = path.parent().ok_or("Invalid application data folder.")?;
    std::fs::create_dir_all(parent).map_err(error)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
    temp.write_all(&serde_json::to_vec(&entries).map_err(error)?)
        .map_err(error)?;
    temp.persist(&path).map_err(error)?;
    Ok(())
}

#[tauri::command]
fn recent_workspaces(app: AppHandle) -> Vec<Recent> {
    read_recents(&app)
}

async fn background<T: Send + 'static>(
    task: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(error)?
}

#[tauri::command]
async fn select_workspace(
    app: AppHandle,
    session: State<'_, Session>,
    mode: String,
    name: String,
    description: String,
    target: Option<String>,
    initialize_if_missing: bool,
) -> Result<Option<Opened>> {
    let active = background(move || {
        let root = if mode == "recent" {
            let selected = PathBuf::from(target.as_deref().ok_or("Select a recent workspace.")?);
            if !read_recents(&app)
                .iter()
                .any(|recent| recent.root == selected)
            {
                return Err("Choose this workspace using the folder picker.".into());
            }
            let canonical = selected.canonicalize()
                .map_err(|cause| format!("Could not open the recent workspace. If it moved, select its new location: {cause}"))?;
            if canonical != selected {
                return Err(
                    "The workspace location changed. Select it again using the folder picker."
                        .into(),
                );
            }
            canonical
        } else {
            let Some(path) = app.dialog().file().blocking_pick_folder() else {
                return Ok(None);
            };
            path.into_path()
                .map_err(|cause| format!("Could not read the selected folder: {cause}"))?
                .canonicalize()
                .map_err(|cause| format!("Could not access the selected folder: {cause}"))?
        };
        let root = if mode == "clone" {
            git::clone_workspace(&root, name.trim(), target.as_deref().unwrap_or("").trim(), initialize_if_missing)?
        } else {
            root
        };
        let workspace = match mode.as_str() {
            "create" => ws::create(&root, &name, &description)?,
            "open" if !ws::manifest_exists(&root)? => {
                let folder = root.file_name().and_then(|value| value.to_str()).filter(|value| !value.trim().is_empty())
                    .ok_or("Select a named folder for the workspace.")?;
                let confirmed = app.dialog()
                    .message(format!("“{folder}” has no Research Studio workspace manifest. Set up this folder as a workspace? This adds the manifest and standard folders, and adds a cache rule to .gitignore."))
                    .title("Set up workspace")
                    .buttons(MessageDialogButtons::OkCancelCustom("Set up workspace".into(), "Cancel".into()))
                    .blocking_show();
                if !confirmed { return Ok(None); }
                ws::create(&root, folder, "")?
            }
            "open" | "recent" | "clone" => ws::open(&root)?,
            _ => return Err("Unsupported workspace operation.".into()),
        };
        let generation = Arc::new(AtomicU64::new(0));
        let changes = generation.clone();
        let root_for_events = root.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(event) = event {
                    if !event.kind.is_access()
                        && event.paths.iter().any(|path| {
                            path.strip_prefix(&root_for_events).is_ok_and(|relative| {
                                !relative.components().any(|part| {
                                    matches!(
                                        part.as_os_str().to_str(),
                                        Some(".git" | ".researchstudio-cache" | "node_modules")
                                    )
                                })
                            })
                        })
                    {
                        changes.fetch_add(1, Ordering::Relaxed);
                    }
                }
            })
            .map_err(error)?;
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|cause| format!("Could not watch the workspace folder: {cause}"))?;
        let active = Active {
            root: root.clone(),
            generation,
            index: Arc::new(Mutex::new((None, Index::new()?))),
            _watcher: Arc::new(watcher),
        };
        let opened = Opened { root, workspace };
        if let Err(error) = record_recent(&app, &opened) {
            eprintln!("Could not update recent workspaces: {error}");
        }
        Ok(Some((active, opened)))
    })
    .await?;
    let Some((active, opened)) = active else {
        return Ok(None);
    };
    *session.0.lock().map_err(error)? = Some(active);
    Ok(Some(opened))
}

#[tauri::command]
fn generation(session: State<'_, Session>) -> Result<u64> {
    Ok(session.active()?.generation.load(Ordering::Relaxed))
}

#[tauri::command]
async fn files(session: State<'_, Session>) -> Result<Vec<Entry>> {
    let active = session.active()?;
    background(move || ws::entries(&active.root)).await
}
#[tauri::command]
async fn read_file(session: State<'_, Session>, path: String) -> Result<Document> {
    let active = session.active()?;
    background(move || ws::read(&active.root, &path)).await
}
#[tauri::command]
async fn save_file(
    session: State<'_, Session>,
    path: String,
    text: String,
    revision: Option<String>,
    schedule: Option<Schedule>,
) -> Result<String> {
    let active = session.active()?;
    if path.starts_with("projects/")
        && std::path::Path::new(&path)
            .components()
            .nth(2)
            .is_some_and(|component| component.as_os_str() == "files")
    {
        return Err("Project source files are read-only in Research Studio.".into());
    }
    if ![
        "knowledge/",
        "roadmaps/",
        "journal/",
        "tasks/",
        "projects/",
        "experiments/",
        "publications/",
        "templates/",
        "literature/reviews/",
    ]
    .iter()
    .any(|prefix| path.starts_with(prefix))
        || !path.ends_with(".md")
    {
        return Err("Only research Markdown documents can be edited here.".into());
    }
    if text.len() > 16 * 1024 * 1024 {
        return Err("Document exceeds 16 MiB.".into());
    }
    background(move || {
        let text = if let Some(schedule) = schedule {
            if !match schedule.kind.as_str() {
                "meeting" => path.starts_with("journal/meetings/"),
                "task" | "deadline" => path.starts_with("tasks/"),
                _ => false,
            } {
                return Err("Invalid calendar record.".into());
            }
            crate::tasks::schedule(&text, &schedule.date, &schedule.kind)?
        } else {
            text
        };
        ws::write(&active.root, &path, text.as_bytes(), revision.as_deref())
    }).await
}

#[derive(Deserialize)]
struct Schedule {
    date: String,
    kind: String,
}
#[tauri::command]
async fn list_papers(session: State<'_, Session>) -> Result<Vec<Paper>> {
    let active = session.active()?;
    background(move || ws::papers(&active.root)).await
}
#[tauri::command]
async fn import_paper(app: AppHandle, session: State<'_, Session>) -> Result<Option<Paper>> {
    let active = session.active()?;
    background(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(error)?;
        let title = path
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("Untitled paper")
            .to_owned();
        ws::import_pdf(&active.root, &path, title, vec![], String::new()).map(Some)
    })
    .await
}
#[tauri::command]
async fn attach_paper_pdf(
    app: AppHandle,
    session: State<'_, Session>,
    id: String,
) -> Result<Option<Paper>> {
    let active = session.active()?;
    background(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(error)?;
        ws::attach_pdf(&active.root, &id, &path).map(Some)
    })
    .await
}

#[derive(Serialize)]
struct BibtexFile {
    filename: String,
    contents: String,
}

#[tauri::command]
async fn pick_bibtex(app: AppHandle, session: State<'_, Session>) -> Result<Option<BibtexFile>> {
    use std::io::Read;
    session.active()?;
    background(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("BibTeX", &["bib", "bibtex"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(error)?;
        let filename = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("Invalid BibTeX filename.")?
            .to_owned();
        let mut contents = String::new();
        let limit = crate::bibliography_import::MAX_BIB_BYTES;
        std::fs::File::open(path)
            .map_err(error)?
            .take(limit as u64 + 1)
            .read_to_string(&mut contents)
            .map_err(|e| format!("Could not read the BibTeX as UTF-8: {e}"))?;
        if contents.len() > limit {
            return Err("Select a BibTeX file of at most 4 MiB.".into());
        }
        Ok(Some(BibtexFile { filename, contents }))
    })
    .await
}

#[tauri::command]
async fn bibliography_queries(
    session: State<'_, Session>,
) -> Result<Vec<crate::bibliography_import::Query>> {
    let active = session.active()?;
    background(move || crate::bibliography_import::queries(&active.root)).await
}
#[tauri::command]
async fn create_bibliography_query(
    session: State<'_, Session>,
    name: String,
    database: String,
    expression: String,
) -> Result<crate::bibliography_import::Query> {
    let active = session.active()?;
    background(move || {
        crate::bibliography_import::create_query(&active.root, name, database, expression)
    })
    .await
}
#[tauri::command]
async fn bibliography_runs(
    session: State<'_, Session>,
    id: String,
) -> Result<Vec<crate::bibliography_import::Run>> {
    let active = session.active()?;
    background(move || crate::bibliography_import::runs(&active.root, &id)).await
}
#[tauri::command]
async fn preview_bibliography_run(
    session: State<'_, Session>,
    id: String,
    batch: crate::bibliography_import::Batch,
) -> Result<crate::bibliography_import::Preview> {
    let active = session.active()?;
    background(move || crate::bibliography_import::preview(&active.root, &id, &batch)).await
}
#[tauri::command]
async fn commit_bibliography_run(
    session: State<'_, Session>,
    id: String,
    batch: crate::bibliography_import::Batch,
    signature: String,
) -> Result<crate::bibliography_import::Run> {
    let active = session.active()?;
    background(move || crate::bibliography_import::commit(&active.root, &id, &batch, &signature))
        .await
}

#[tauri::command]
async fn paper_document(session: State<'_, Session>, id: String) -> Result<(Paper, String)> {
    let active = session.active()?;
    uuid::Uuid::parse_str(&id).map_err(error)?;
    background(move || {
        let doc = ws::read(&active.root, &format!("literature/papers/{id}/paper.yaml"))?;
        Ok((
            serde_yaml::from_str(&doc.text).map_err(error)?,
            doc.revision,
        ))
    })
    .await
}
#[tauri::command]
async fn save_paper(session: State<'_, Session>, paper: Paper, revision: String) -> Result<String> {
    let active = session.active()?;
    background(move || ws::save_paper(&active.root, paper, &revision)).await
}

#[tauri::command]
async fn discover(
    session: State<'_, Session>,
    provider: String,
    query: String,
) -> Result<String> {
    session.active()?;
    background(move || crate::metadata::discover(provider, query)).await
}

#[tauri::command]
async fn lookup_doi(
    session: State<'_, Session>,
    doi: String,
) -> Result<crate::metadata::Retrieved> {
    session.active()?;
    background(move || crate::metadata::crossref(&doi)).await
}

fn image_extension(bytes: &[u8]) -> Result<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok("gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok("webp")
    } else {
        Err("Select a PNG, JPEG, GIF or WebP image.".into())
    }
}

#[tauri::command]
async fn import_image(app: AppHandle, session: State<'_, Session>) -> Result<Option<String>> {
    let active = session.active()?;
    background(move || {
        use std::io::Read;
        let Some(picked) = app
            .dialog()
            .file()
            .add_filter("Image", &["png", "jpg", "jpeg", "gif", "webp"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(error)?;
        let limit = 24 * 1024 * 1024;
        let mut image = Vec::new();
        std::fs::File::open(path)
            .map_err(error)?
            .take(limit + 1)
            .read_to_end(&mut image)
            .map_err(error)?;
        if image.len() as u64 > limit {
            return Err("Image exceeds 24 MiB.".into());
        }
        let extension = image_extension(&image)?;
        let target = format!("assets/{}.{extension}", uuid::Uuid::new_v4());
        ws::write(&active.root, &target, &image, None)?;
        Ok(Some(target))
    })
    .await
}

#[tauri::command]
async fn load_image(session: State<'_, Session>, path: String) -> Result<tauri::ipc::Response> {
    let active = session.active()?;
    if !path.starts_with("assets/") {
        return Err("Images must reside in the workspace assets directory.".into());
    }
    background(move || {
        let bytes = ws::read_bytes(&active.root, &path, 24 * 1024 * 1024)?;
        image_extension(&bytes)?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}
#[tauri::command]
async fn pdf(session: State<'_, Session>, path: String) -> Result<tauri::ipc::Response> {
    let active = session.active()?;
    if !path.to_ascii_lowercase().ends_with(".pdf") {
        return Err("Choose a PDF file.".into());
    }
    background(move || {
        ws::read_bytes(&active.root, &path, 128 * 1024 * 1024).map(tauri::ipc::Response::new)
    })
    .await
}
#[tauri::command]
async fn export_pdf(session: State<'_, Session>, id: String, bytes: Vec<u8>) -> Result<String> {
    let active = session.active()?;
    uuid::Uuid::parse_str(&id).map_err(error)?;
    if bytes.len() > 128 * 1024 * 1024 || !bytes.starts_with(b"%PDF-") {
        return Err("Invalid PDF export.".into());
    }
    background(move || {
        ws::read(&active.root, &format!("literature/papers/{id}/paper.yaml"))?;
        let path = format!(
            "literature/papers/{id}/annotated-{}.pdf",
            uuid::Uuid::new_v4()
        );
        ws::write(&active.root, &path, &bytes, None)?;
        Ok(path)
    })
    .await
}
#[tauri::command]
async fn reading_preferences(
    session: State<'_, Session>,
) -> Result<(crate::reading::Preferences, Option<String>)> {
    let active = session.active()?;
    background(move || crate::reading::read(&active.root)).await
}

#[tauri::command]
async fn save_reading_preferences(
    session: State<'_, Session>,
    preferences: crate::reading::Preferences,
    revision: Option<String>,
) -> Result<String> {
    let active = session.active()?;
    background(move || crate::reading::save(&active.root, &preferences, revision.as_deref())).await
}

#[tauri::command]
async fn annotation_document(session: State<'_, Session>, id: String) -> Result<Option<Document>> {
    let active = session.active()?;
    uuid::Uuid::parse_str(&id).map_err(error)?;
    background(move || {
        let path = format!("literature/papers/{id}/annotations.json");
        if !ws::resolve(&active.root, &path)?
            .try_exists()
            .map_err(error)?
        {
            return Ok(None);
        }
        ws::read(&active.root, &path).map(Some)
    })
    .await
}
#[tauri::command]
async fn save_annotations(
    session: State<'_, Session>,
    id: String,
    data: Vec<Annotation>,
    revision: Option<String>,
) -> Result<String> {
    let active = session.active()?;
    uuid::Uuid::parse_str(&id).map_err(error)?;
    background(move || {
        let paper: Paper = serde_yaml::from_str(
            &ws::read(&active.root, &format!("literature/papers/{id}/paper.yaml"))?.text,
        )
        .map_err(error)?;
        let mut ids = std::collections::HashSet::new();
        if data.iter().any(|a| {
            !ids.insert(&a.id)
                || uuid::Uuid::parse_str(&a.id).is_err()
                || a.paper_id != id
                || a.checksum != paper.checksum
                || a.page < 1
                || !matches!(a.kind.as_str(), "highlight" | "quotation" | "bookmark")
                || a.rectangles
                    .iter()
                    .flatten()
                    .any(|n| !(0.0..=1.0).contains(n))
        }) {
            return Err("Invalid annotation or PDF version mismatch.".into());
        }
        let bytes = serde_json::to_string_pretty(&data).map_err(error)? + "\n";
        if bytes.len() > 16 * 1024 * 1024 {
            return Err("Annotation file exceeds 16 MiB.".into());
        }
        ws::write(
            &active.root,
            &format!("literature/papers/{id}/annotations.json"),
            bytes.as_bytes(),
            revision.as_deref(),
        )
    })
    .await
}
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Annotation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<crate::reading::Color>,
    id: String,
    paper_id: String,
    checksum: String,
    page: u32,
    kind: String,
    text: String,
    comment: String,
    date: String,
    rectangles: Vec<[f64; 4]>,
}
#[tauri::command]
async fn export_bib(session: State<'_, Session>, revision: Option<String>) -> Result<String> {
    let active = session.active()?;
    background(move || {
        let bib = ws::bibliography(&active.root)?;
        ws::write(
            &active.root,
            "references.bib",
            bib.as_bytes(),
            revision.as_deref(),
        )
    })
    .await
}

#[tauri::command]
async fn export_selected_bib(
    app: AppHandle,
    session: State<'_, Session>,
    ids: Vec<String>,
) -> Result<Option<String>> {
    let active = session.active()?;
    background(move || {
        let bib = ws::bibliography_for_papers(&active.root, &ids)?;
        let Some(file) = app.dialog().file()
            .set_title("Export selected references")
            .add_filter("BibTeX", &["bib"])
            .set_file_name("references-selected.bib")
            .set_directory(&active.root)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(error)?;
        if !path.extension().and_then(|extension| extension.to_str()).is_some_and(|extension| extension.eq_ignore_ascii_case("bib")) {
            return Err("Choose a filename ending in .bib.".into());
        }
        let parent = path.parent().ok_or("Invalid export destination.")?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
        temp.write_all(bib.as_bytes()).map_err(error)?;
        temp.persist(&path).map_err(error)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await
}
fn project_links(app: &AppHandle, active: &Active) -> Result<PathBuf> {
    let key = ws::digest(active.root.as_os_str().as_encoded_bytes());
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(error)?
        .join("project-links")
        .join(key))
}

#[tauri::command]
async fn list_diagrams(session: State<'_, Session>) -> Result<Vec<crate::diagrams::Summary>> {
    let active = session.active()?;
    background(move || crate::diagrams::list(&active.root)).await
}

#[tauri::command]
async fn create_diagram(
    session: State<'_, Session>,
    title: String,
    kind: crate::diagrams::Kind,
) -> Result<String> {
    let active = session.active()?;
    background(move || crate::diagrams::create(&active.root, title, kind)).await
}

#[tauri::command]
async fn read_diagram(session: State<'_, Session>, path: String) -> Result<Document> {
    let active = session.active()?;
    background(move || crate::diagrams::read(&active.root, &path)).await
}

#[tauri::command]
async fn save_diagram(
    session: State<'_, Session>,
    path: String,
    diagram: crate::diagrams::Diagram,
    revision: String,
) -> Result<String> {
    let active = session.active()?;
    background(move || crate::diagrams::save(&active.root, &path, &diagram, Some(&revision))).await
}

#[tauri::command]
async fn export_diagram(
    session: State<'_, Session>,
    path: String,
    bytes: Vec<u8>,
) -> Result<String> {
    let active = session.active()?;
    background(move || crate::diagrams::export_png(&active.root, &path, &bytes)).await
}

#[tauri::command]
async fn list_projects(session: State<'_, Session>) -> Result<Vec<crate::projects::Project>> {
    let active = session.active()?;
    background(move || crate::projects::list(&active.root)).await
}

#[tauri::command]
async fn create_project(
    app: AppHandle,
    session: State<'_, Session>,
    name: String,
    mode: crate::projects::Mode,
    remote: Option<String>,
    date: String,
) -> Result<Option<crate::projects::Project>> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let linked = if mode == crate::projects::Mode::Linked {
            let Some(folder) = app.dialog().file().blocking_pick_folder() else {
                return Ok(None);
            };
            Some(folder.into_path().map_err(error)?)
        } else {
            None
        };
        crate::projects::create(
            &active.root,
            &local,
            &name,
            mode,
            remote,
            linked.as_deref(),
            &date,
        )
        .map(Some)
    })
    .await
}

#[tauri::command]
async fn list_project_folder(
    app: AppHandle,
    session: State<'_, Session>,
    folder: String,
    relative: String,
) -> Result<Vec<crate::projects::Child>> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let root = crate::projects::source_root(&active.root, &local, &folder)?;
        crate::projects::children(&root, &relative)
    })
    .await
}

#[tauri::command]
async fn reconnect_project(
    app: AppHandle,
    session: State<'_, Session>,
    folder: String,
) -> Result<bool> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let linked =
            if crate::projects::mode(&active.root, &folder)? == crate::projects::Mode::Linked {
                let Some(path) = app.dialog().file().blocking_pick_folder() else {
                    return Ok(false);
                };
                Some(path.into_path().map_err(error)?)
            } else {
                None
            };
        crate::projects::reconnect(&active.root, &local, &folder, linked.as_deref())?;
        Ok(true)
    })
    .await
}

#[tauri::command]
async fn read_project_file(
    app: AppHandle,
    session: State<'_, Session>,
    folder: String,
    path: String,
) -> Result<Document> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let root = crate::projects::source_root(&active.root, &local, &folder)?;
        ws::read(&root, &path)
            .map_err(|cause| format!("Could not preview {path} as a text file: {cause}"))
    })
    .await
}

#[tauri::command]
async fn show_project_folder(
    app: AppHandle,
    session: State<'_, Session>,
    folder: String,
    relative: String,
) -> Result<()> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let root = crate::projects::source_root(&active.root, &local, &folder)?;
        let path = crate::projects::directory(&root, &relative)?;
        #[cfg(windows)]
        {
            let explorer = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?).join("explorer.exe");
            std::process::Command::new(explorer).arg(crate::workspace::native_path(&path))
                .spawn().map_err(error)?;
        }
        #[cfg(not(windows))]
        {
            let mut command = std::process::Command::new("xdg-open");
            if std::env::var_os("APPIMAGE").is_some() {
                for key in [
                    "LD_LIBRARY_PATH",
                    "GTK_PATH",
                    "GTK_IM_MODULE_FILE",
                    "GIO_MODULE_DIR",
                ] {
                    command.env_remove(key);
                }
            }
            let output = command
                .arg(path)
                .output()
                .map_err(|cause| format!("Could not open the file manager: {cause}"))?;
            if !output.status.success() {
                return Err(format!(
                    "Could not open the file manager: {}",
                    String::from_utf8_lossy(&output.stderr)
                ));
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn list_tasks(session: State<'_, Session>) -> Result<Vec<crate::tasks::Task>> {
    let active = session.active()?;
    background(move || crate::tasks::list(&active.root)).await
}

#[tauri::command]
async fn list_meetings(session: State<'_, Session>) -> Result<Vec<crate::tasks::Meeting>> {
    let active = session.active()?;
    background(move || crate::tasks::list_meetings(&active.root)).await
}

#[tauri::command]
async fn set_task_status(
    session: State<'_, Session>,
    path: String,
    status: String,
    revision: String,
) -> Result<()> {
    let active = session.active()?;
    background(move || crate::tasks::set_status(&active.root, &path, &status, &revision)).await
}

#[tauri::command]
async fn search(session: State<'_, Session>, query: String, rebuild: bool) -> Result<Vec<Hit>> {
    let active = session.active()?;
    background(move || {
        let mut guard = active.index.lock().map_err(error)?;
        let generation = active.generation.load(Ordering::Relaxed);
        if rebuild || guard.0 != Some(generation) {
            guard.1.rebuild(&active.root)?;
            guard.0 = Some(generation);
        }
        guard.1.search(&query)
    })
    .await
}
#[tauri::command]
async fn git_action(
    session: State<'_, Session>,
    action: String,
    argument: String,
) -> Result<String> {
    let active = session.active()?;
    background(move || git::run(&active.root, &action, &argument)).await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Session::default())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, preview) in window.app_handle().webview_windows() {
                    if label.starts_with("preview-") { let _ = preview.destroy(); }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            select_workspace,
            graph_scan, graph_save, graph_export, graph_revision,
            plan_write, research_history, historical_blob, latex_action, latex_binary, preview_window,
            recent_workspaces,
            generation,
            files,
            read_file,
            save_file,
            list_papers,
            import_paper,
            attach_paper_pdf,
            pick_bibtex,
            bibliography_queries,
            create_bibliography_query,
            bibliography_runs,
            preview_bibliography_run,
            commit_bibliography_run,
            paper_document,
            save_paper,
            discover, lookup_doi,
            import_image,
            load_image,
            pdf,
            reading_preferences,
            save_reading_preferences,
            annotation_document,
            save_annotations,
            export_pdf,
            export_bib,
            export_selected_bib,
            list_diagrams,
            create_diagram,
            read_diagram,
            save_diagram,
            export_diagram,
            list_projects,
            create_project,
            list_project_folder,
            reconnect_project,
            read_project_file,
            show_project_folder,
            list_tasks,
            list_meetings,
            set_task_status,
            search,
            git_action
        ])
        .run(tauri::generate_context!())
        .expect("Research Studio could not start");
}

const GRAPH_FILE: &str = "knowledge/graph.json";

#[tauri::command]
async fn graph_scan(
    app: AppHandle,
    session: State<'_, Session>,
    known: std::collections::HashMap<String, String>,
) -> Result<(crate::graph::Delta, Option<Document>)> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let root = &active.root;
        let doc = if ws::resolve(root, GRAPH_FILE)?.try_exists().map_err(error)? {
            Some(ws::read(root, GRAPH_FILE)?)
        } else {
            None
        };
        Ok((crate::graph::scan(root, &local, known)?, doc))
    })
    .await
}

#[tauri::command]
async fn graph_save(
    session: State<'_, Session>,
    text: String,
    revision: Option<String>,
) -> Result<String> {
    let active = session.active()?;
    background(move || {
        if text.len() > 16 * 1024 * 1024 {
            return Err("Graph metadata exceeds 16 MiB.".into());
        }
        serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&text).map_err(error)?;
        ws::write(
            &active.root,
            GRAPH_FILE,
            text.as_bytes(),
            revision.as_deref(),
        )
    })
    .await
}

#[tauri::command]
async fn graph_export(app: AppHandle, extension: String, bytes: Vec<u8>) -> Result<Option<String>> {
    if !["png", "svg", "json", "csv", "graphml", "gexf", "md", "pdf", "html", "tex"].contains(&extension.as_str()) {
        return Err("Invalid export format".into());
    }
    background(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(format!("research-graph.{extension}"))
            .add_filter("Graph export", &[&extension])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(error)?;
        if path.extension().and_then(|v| v.to_str()) != Some(&extension) {
            return Err(format!("Choose a .{extension} file"));
        }
        let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid destination")?)
            .map_err(error)?;
        temp.write_all(&bytes).map_err(error)?;
        temp.persist(&path).map_err(error)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
}

#[tauri::command]
async fn graph_revision(
    app: AppHandle,
    session: State<'_, Session>,
    folder: Option<String>,
    hash: String,
    file: Option<String>,
) -> Result<String> {
    let active = session.active()?;
    let local = project_links(&app, &active)?;
    background(move || {
        let root = if let Some(folder) = folder {
            crate::projects::source_root(&active.root, &local, &folder)?
        } else {
            active.root.clone()
        };
        git::revision_text(&root, &hash, file.as_deref())
    })
    .await
}

#[tauri::command]
async fn plan_write(
    session: State<'_, Session>,
    id: String,
    baseline: Option<String>,
    text: String,
    revision: Option<String>,
) -> Result<String> {
    let active = session.active()?;
    background(move || {
        let id = uuid::Uuid::parse_str(&id).map_err(error)?;
        let path = if let Some(key) = baseline {
            if revision.is_some() {
                return Err("Baselines are immutable.".into());
            }
            format!(
                "roadmaps/{id}/baselines/{}.json",
                uuid::Uuid::parse_str(&key).map_err(error)?
            )
        } else {
            format!("roadmaps/{id}/plan.json")
        };
        let value: serde_json::Value = serde_json::from_str(&text).map_err(error)?;
        if text.len() > 16 * 1024 * 1024
            || value["id"] != id.to_string()
            || !value["items"].is_array()
        {
            return Err("Invalid roadmap".into());
        }
        ws::write(&active.root, &path, text.as_bytes(), revision.as_deref())
    })
    .await
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum HistoryAction {
    Sync {
        tag: String,
        operation: String,
        approval: Option<String>,
    },
    Catalog,
    Review,
    Create {
        item: crate::history::Snapshot,
    },
    Tree {
        hash: String,
    },
    Compare {
        left: String,
        right: String,
    },
    Restore {
        hash: String,
        path: String,
        expected: Option<String>,
    },
    Verify {
        item: crate::history::Snapshot,
        offset: usize,
    },
    Archive {
        tag: String,
    },
    VerifyArchive,
    Branch {
        hash: String,
        name: String,
    },
    ExportFile {
        hash: String,
        path: String,
    },
}
#[tauri::command]
async fn research_history(
    app: AppHandle,
    session: State<'_, Session>,
    request: HistoryAction,
) -> Result<serde_json::Value> {
    use crate::history as h;
    use serde_json::{json, Value};
    let active = session.active()?;
    let root = &active.root;
    let local = project_links(&app, &active)?;
    let root = root.clone();
    background(move || match request {
        HistoryAction::Sync {
            tag,
            operation,
            approval,
        } => Ok(json!(h::sync(
            &root,
            &tag,
            &operation,
            approval.as_deref()
        )?)),
        HistoryAction::Catalog => Ok(json!(h::catalog(&root)?)),
        HistoryAction::Review => h::review(&root, &local),
        HistoryAction::Create { item } => Ok(json!(h::create(&root, item)?)),
        HistoryAction::Tree { hash } => Ok(json!(h::tree(&root, &hash, true)?)),
        HistoryAction::Compare { left, right } => Ok(json!(h::compare(&root, &left, &right)?)),
        HistoryAction::Restore {
            hash,
            path,
            expected,
        } => Ok(json!(h::restore(&root, &hash, &path, expected.as_deref())?)),
        HistoryAction::Verify { item, offset } => h::verify(&root, &item, offset),
        HistoryAction::Branch { hash, name } => {
            let id = h::revision(&root, &hash)?;
            git::cli(&root, &["check-ref-format", "--branch", &name])?;
            git::cli(&root, &["branch", "--", &name, &id])?;
            Ok(json!(name))
        }
        HistoryAction::Archive { tag } => {
            let Some(path) = app
                .dialog()
                .file()
                .set_file_name("research-snapshot.tar")
                .blocking_save_file()
            else {
                return Ok(Value::Null);
            };
            let path = path.into_path().map_err(error)?;
            h::archive(&root, &tag, &path)?;
            Ok(json!(h::verify_archive(&path)?))
        }
        HistoryAction::VerifyArchive => {
            let Some(path) = app
                .dialog()
                .file()
                .add_filter("Research archive", &["tar"])
                .blocking_pick_file()
            else {
                return Ok(Value::Null);
            };
            h::verify_archive(&path.into_path().map_err(error)?)
        }
        HistoryAction::ExportFile { hash, path } => {
            let data = h::blob(&root, &hash, &path)?;
            let Some(dest) = app
                .dialog()
                .file()
                .set_file_name(path.rsplit('/').next().unwrap_or("export"))
                .blocking_save_file()
            else {
                return Ok(Value::Null);
            };
            let dest = dest.into_path().map_err(error)?;
            let mut temp =
                tempfile::NamedTempFile::new_in(dest.parent().ok_or("Invalid destination")?)
                    .map_err(error)?;
            temp.write_all(&data).map_err(error)?;
            temp.persist_noclobber(&dest).map_err(error)?;
            Ok(json!(dest))
        }
    })
    .await
}
#[tauri::command]
async fn historical_blob(
    session: State<'_, Session>,
    hash: String,
    path: String,
) -> Result<tauri::ipc::Response> {
    let active = session.active()?;
    background(move || {
        crate::history::blob(&active.root, &hash, &path).map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn latex_binary(
    session: State<'_, Session>,
    id: String,
    token: Option<String>,
    file: Option<String>,
) -> Result<tauri::ipc::Response> {
    let root = session.active()?.root;
    background(move || {
        let bytes = match token {
            Some(t) => crate::latex::pdf(&root, &id, &t)?,
            None => crate::latex::picture(&root, &id, &file.ok_or("Choose an image")?)?,
        };
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}
#[tauri::command]
async fn latex_action(
    session: State<'_, Session>,
    app: AppHandle,
    request: serde_json::Value,
) -> Result<serde_json::Value> {
    use crate::latex as l;
    use serde_json::{json, Value};
    let root = session.active()?.root;
    background(move||{
 let arg=|k:&str|request[k].as_str().unwrap_or("");
 let (action,id,file,token)=(arg("action"),arg("id"),arg("file"),arg("token"));
 let settings=app.path().app_local_data_dir().map_err(error)?.join("tex-root");
 let runtime=std::fs::read_to_string(&settings).map(PathBuf::from).unwrap_or_else(|_|l::system_runtime());
 match action{
 "setup"|"system"=>{
 let path=if action=="system"{l::system_runtime()}else{
 let Some(dir)=app.dialog().file().blocking_pick_folder() else{return Ok(Value::Null)};
 let dir=dir.into_path().map_err(error)?.canonicalize().map_err(error)?;
 if dir.starts_with(&root)||!["pdflatex","xelatex","lualatex"].iter().any(|n|l::binary(&dir,n).is_file()){return Err("Select a trusted TeX installation outside this workspace".into())}
 if !app.dialog().message(format!("Use {} as your trusted compiler installation? Tools will run inside the platform sandbox. Never select downloaded project sources.",dir.display())).buttons(MessageDialogButtons::OkCancel).blocking_show(){return Ok(Value::Null)}
 dir};
 std::fs::write(settings,path.to_str().ok_or("Invalid runtime path")?).map_err(error)?;
 l::detect(&path)
 }
 "detect"=>l::detect(&runtime),
 "create"|"folder"|"import"=>{
 let selected=if action=="create"{None}else{
 let picker=app.dialog().file();
 let Some(p)=(if action=="folder"{picker.blocking_pick_folder()}else{picker.add_filter("LaTeX",&["zip","tex"]).blocking_pick_file()}) else{return Ok(Value::Null)};
 Some(p.into_path().map_err(error)?)
 };
 Ok(json!(l::create(&root,arg("title"),arg("kind"),arg("initial"),selected.as_deref())?))
 }
 "template"=>{
 if file.is_empty()||!file.chars().all(|c|c.is_alphanumeric()||" -_".contains(c)){return Err("Use letters, numbers, spaces, - or _".into())}
 Ok(json!(ws::write(&root,&format!("templates/latex/{file}.tex"),arg("text").as_bytes(),None)?))
 }
 "inspect"=>l::inspect(&root,id),
 "read"=>Ok(json!(l::read(&root,id,file)?)),
 "save"=>Ok(json!(l::save(&root,id,file,arg("text"),request["revision"].as_str())?)),
 "asset"|"experiment"=>{
 let p=if action=="experiment"{
 if !["experiments/","datasets/","results/","assets/","figures/"].iter().any(|prefix|file.starts_with(prefix)){return Err("Choose a research asset".into())}
 ws::resolve(&root,file)?
 }else{
 let Some(p)=app.dialog().file().blocking_pick_file() else{return Ok(Value::Null)};p.into_path().map_err(error)?
 };
 Ok(json!(l::asset(&root,id,&p,arg("dest"))?))
 }
 "bib"=>Ok(json!(ws::bibliography_for_papers(&root,&serde_json::from_value::<Vec<String>>(request["ids"].clone()).map_err(error)?)?)),
 "compile"=>l::compile(&root,id,&runtime,&request),
 "cancel"=>{l::cancel();Ok(Value::Null)}
 "sync"=>Ok(json!(l::sync(&root,id,token,&request)?)),
 "preserve"=>Ok(json!(l::preserve(&root,id,token)?)),
 "export"=>{
 let profile=arg("profile");
 let ext=if profile=="pdf"{"pdf"}else{"zip"};
 let Some(p)=app.dialog().file().set_file_name(format!("manuscript-{profile}.{ext}")).add_filter("Manuscript",&[ext]).blocking_save_file() else{return Ok(Value::Null)};
 let p=p.into_path().map_err(error)?;
 if !p.extension().is_some_and(|s|s==ext){return Err(format!("Use a .{ext} filename"))}
 l::export(&root,id,token,profile,&p)?;Ok(json!(p))
 }
 _=>Err("Unknown manuscript operation".into())
 }
 }).await
}

#[tauri::command]
async fn preview_window(
    app: AppHandle,
    window: tauri::WebviewWindow,
    action: String,
    session_id: String,
    title: Option<String>,
) -> Result<()> {
    use tauri::{Emitter, WebviewUrl, WebviewWindowBuilder, WindowEvent};
    let label = format!("preview-{}", uuid::Uuid::parse_str(&session_id).map_err(error)?);
    if window.label() != "main" && (window.label() != label || action != "dock") {
        return Err("Invalid preview window".into());
    }
    if action == "dock" {
        if let Some(preview) = app.get_webview_window(&label) {
            preview.destroy().map_err(error)?;
        }
        return Ok(());
    }
    if action == "editor" {
        return window.set_focus().map_err(error);
    }
    if action != "open" {
        return Err("Unknown preview action".into());
    }
    let preview = WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .title(format!("{} — PDF · Research Studio", title.unwrap_or_default()))
        .inner_size(900., 900.)
        .min_inner_size(420., 360.)
        .build()
        .map_err(error)?;
    preview.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = app.emit_to("main", &label, "closed");
        }
    });
    Ok(())
}
