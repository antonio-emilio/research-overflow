use crate::{
    git,
    workspace::{self as ws, error, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MANIFEST: &str = "project.yaml";

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Files,
    Git,
    Linked,
}

#[derive(Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub title: String,
    pub mode: Mode,
    pub remote: Option<String>,
    #[serde(skip_deserializing)]
    pub folder: String,
}

#[derive(Serialize)]
pub struct Child {
    pub name: String,
    pub directory: bool,
}

fn load(root: &Path, folder: &str) -> Result<Project> {
    if folder.is_empty() || folder.contains('/') || folder == "." || folder == ".." {
        return Err("Invalid project folder.".into());
    }
    let doc = ws::read(root, &format!("projects/{folder}/{MANIFEST}"))?;
    let mut project: Project = serde_yaml::from_str(&doc.text)
        .map_err(|cause| format!("Invalid project manifest for {folder}: {cause}"))?;
    Uuid::parse_str(&project.id).map_err(error)?;
    project.folder = folder.into();
    Ok(project)
}

pub fn list(root: &Path) -> Result<Vec<Project>> {
    let projects = ws::resolve(root, "projects")?;
    if !projects.try_exists().map_err(error)? {
        return Ok(vec![]);
    }
    let mut records = Vec::new();
    for entry in fs::read_dir(projects).map_err(error)? {
        let entry = entry.map_err(error)?;
        if !entry.file_type().map_err(error)?.is_dir() {
            continue;
        }
        let Some(folder) = entry
            .file_name()
            .into_string()
            .ok()
            .filter(|name| !name.starts_with('.'))
        else {
            continue;
        };
        if ws::resolve(root, &format!("projects/{folder}/{MANIFEST}"))?
            .try_exists()
            .map_err(error)?
        {
            records.push(load(root, &folder)?);
        }
    }
    records.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.folder.cmp(&b.folder))
    });
    Ok(records)
}

fn write_new(root: &Path, name: &str, bytes: &[u8]) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(root.join(name))
        .map_err(error)?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(error)
}

fn link_path(local: &Path, id: &str) -> PathBuf {
    local.join(format!("{id}.yaml"))
}

fn store_link(local: &Path, id: &str, path: &Path) -> Result<()> {
    fs::create_dir_all(local).map_err(error)?;
    let mut temporary = tempfile::NamedTempFile::new_in(local).map_err(error)?;
    serde_yaml::to_writer(&mut temporary, path).map_err(error)?;
    temporary.as_file().sync_all().map_err(error)?;
    temporary.persist(link_path(local, id)).map_err(error)?;
    Ok(())
}

pub fn create(
    root: &Path,
    local: &Path,
    title: &str,
    mode: Mode,
    remote: Option<String>,
    linked: Option<&Path>,
    date: &str,
) -> Result<Project> {
    let title = title.trim();
    if title.is_empty() || title.len() > 256 || title.chars().any(char::is_control) {
        return Err("Enter a project name of up to 256 bytes on a single line.".into());
    }
    if date.len() != 10
        || !date.bytes().enumerate().all(|(i, byte)| {
            if i == 4 || i == 7 {
                byte == b'-'
            } else {
                byte.is_ascii_digit()
            }
        })
    {
        return Err("Invalid project creation date.".into());
    }
    let id = Uuid::new_v4().to_string();
    let slug: String = title
        .chars()
        .take(56)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let slug = slug.trim_matches('-');
    let folder = format!(
        "{}-{}",
        if slug.is_empty() { "project" } else { slug },
        &id[..8]
    );
    let base = ws::resolve(root, "projects")?;
    fs::create_dir_all(&base).map_err(error)?;
    let destination = base.join(&folder);
    let staging = tempfile::Builder::new()
        .prefix(".project-")
        .tempdir_in(ws::cache_directory(root)?)
        .map_err(error)?;
    let remote = if mode == Mode::Git { remote } else { None };
    let data = Project {
        id,
        title: title.into(),
        mode,
        remote,
        folder,
    };
    match data.mode {
        Mode::Files => fs::create_dir(staging.path().join("files")).map_err(error)?,
        Mode::Git => {
            git::clone_repository(
                staging.path(),
                "files",
                data.remote.as_deref().ok_or("Enter a Git repository.")?,
            )?;
            write_new(staging.path(), ".gitignore", b"/files/\n")?;
        }
        Mode::Linked => {
            let location = linked
                .ok_or("Select a folder to link.")?
                .canonicalize()
                .map_err(error)?;
            if !location.is_dir() {
                return Err("Select a directory to link.".into());
            }
            store_link(local, &data.id, &location)?;
        }
    }
    write_new(
        staging.path(),
        MANIFEST,
        serde_yaml::to_string(&data).map_err(error)?.as_bytes(),
    )?;
    let quoted_title = format!("{title:?}");
    let note = if ws::resolve(root, "templates/projects.md")?
        .try_exists()
        .map_err(error)?
    {
        ws::read(root, "templates/projects.md")?
            .text
            .replace("{{title}}", title)
            .replace("{{id}}", &data.id)
            .replace("{{date}}", date)
    } else {
        format!("---\nid: {}\ntitle: {quoted_title}\ncreated: {date}\n---\n\n# {title}\n\n## Objectives\n\n## Repository and environment\n\n## Milestones\n", data.id)
    };
    write_new(staging.path(), "README.md", note.as_bytes())?;
    fs::File::open(staging.path())
        .and_then(|file| file.sync_all())
        .map_err(error)?;
    if destination.try_exists().map_err(error)? {
        return Err("A project folder already exists at this location.".into());
    }
    fs::rename(staging.path(), &destination).map_err(error)?;
    fs::File::open(base)
        .and_then(|file| file.sync_all())
        .map_err(error)?;
    Ok(data)
}

pub fn source_root(root: &Path, local: &Path, folder: &str) -> Result<PathBuf> {
    match folder {
        "" => return ws::resolve(root, "code"),
        "@projects" => return ws::resolve(root, "projects"),
        _ => {}
    }
    let project = load(root, folder)?;
    if project.mode == Mode::Linked {
        let path: PathBuf =
            serde_yaml::from_slice(&fs::read(link_path(local, &project.id)).map_err(|_| {
                "This linked folder is not configured for this workspace on this computer."
            })?)
            .map_err(error)?;
        let canonical = path
            .canonicalize()
            .map_err(|cause| format!("The linked folder is unavailable: {cause}"))?;
        if !path.is_absolute() || path != canonical || !canonical.is_dir() {
            return Err("The approved linked folder has moved or changed.".into());
        }
        Ok(canonical)
    } else {
        ws::resolve(root, &format!("projects/{folder}/files"))
    }
}

pub fn directory(root: &Path, relative: &str) -> Result<PathBuf> {
    let directory = if relative.is_empty() {
        root.into()
    } else {
        ws::resolve(root, relative)?
    };
    if !directory.is_dir() {
        return Err("The project folder is unavailable on disk.".into());
    }
    Ok(directory)
}

pub fn reconnect(root: &Path, local: &Path, folder: &str, linked: Option<&Path>) -> Result<()> {
    let project = load(root, folder)?;
    match project.mode {
        Mode::Linked => {
            let path = linked
                .ok_or("Select a folder to link.")?
                .canonicalize()
                .map_err(error)?;
            if !path.is_dir() {
                return Err("Select a directory to link.".into());
            }
            store_link(local, &project.id, &path)
        }
        Mode::Git => {
            let destination = ws::resolve(root, &format!("projects/{folder}/files"))?;
            if destination.try_exists().map_err(error)? {
                return Err("A checkout already exists for this project.".into());
            }
            let staging = tempfile::Builder::new()
                .prefix(".checkout-")
                .tempdir_in(ws::cache_directory(root)?)
                .map_err(error)?;
            git::clone_repository(
                staging.path(),
                "files",
                project
                    .remote
                    .as_deref()
                    .ok_or("This project has no Git repository URL.")?,
            )?;
            if destination.try_exists().map_err(error)? {
                return Err("A checkout appeared while cloning. Refresh the project files.".into());
            }
            fs::rename(staging.path().join("files"), destination).map_err(error)
        }
        Mode::Files => Err("This project stores its files in the workspace.".into()),
    }
}

pub fn mode(root: &Path, folder: &str) -> Result<Mode> {
    load(root, folder).map(|project| project.mode)
}

pub fn children(root: &Path, relative: &str) -> Result<Vec<Child>> {
    let mut items = Vec::new();
    for item in fs::read_dir(directory(root, relative)?).map_err(error)? {
        let item = item.map_err(error)?;
        let kind = item.file_type().map_err(error)?;
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if name == ".git" || name == ".researchstudio-cache" || !(kind.is_dir() || kind.is_file()) {
            continue;
        }
        items.push(Child {
            name,
            directory: kind.is_dir(),
        });
    }
    items.sort_by(|a, b| {
        b.directory.cmp(&a.directory).then_with(|| {
            a.name
                .to_lowercase()
                .cmp(&b.name.to_lowercase())
                .then_with(|| a.name.cmp(&b.name))
        })
    });
    Ok(items)
}
