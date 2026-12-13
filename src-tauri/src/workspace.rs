use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;
pub fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub const MANIFEST: &str = ".researchstudio/workspace.yaml";
const FOLDERS: &[&str] = &[
    "literature/papers",
    "literature/collections",
    "literature/reviews",
    "knowledge",
    "journal/daily",
    "journal/meetings",
    "journal/weekly-reviews",
    "code",
    "projects",
    "experiments",
    "tasks",
    "publications",
    "assets",
    "diagrams",
    "templates",
];

#[derive(Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: u32,
}
#[derive(Serialize)]
pub struct Document {
    pub text: String,
    pub revision: String,
}
#[derive(Serialize)]
pub struct Entry {
    pub path: String,
    pub size: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Paper {
    pub id: String,
    pub title: String,
    pub authors: Vec<String>,
    pub year: Option<u16>,
    pub doi: String,
    pub citation_key: String,
    pub checksum: String,
    pub status: String,
    pub page: u32,
    pub tags: Vec<String>,
    pub collections: Vec<String>,
    pub notes: String,
    #[serde(default)]
    pub bibliographic: Bibliography,
    #[serde(default, flatten)]
    extra: std::collections::BTreeMap<String, serde_yaml::Value>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Bibliography {
    pub venue: String,
    pub publisher: String,
    pub volume: String,
    pub issue: String,
    pub pages: String,
    pub url: String,
    pub abstract_text: String,
    pub publication_type: String,
    pub publication_date: String,
    pub language: String,
    pub keywords: Vec<String>,
    pub source: String,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// Windows cannot flush a directory using an ordinary File handle.
// The file itself is flushed before the atomic replacement on both systems.
pub(crate) fn sync_directory(path: impl AsRef<Path>) -> Result<()> {
    #[cfg(unix)]
    fs::File::open(path)
        .and_then(|dir| dir.sync_all())
        .map_err(error)?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

pub(crate) fn link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

#[cfg(windows)]
fn windows_component(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap().trim_end();
    !lower.ends_with(['.', ' '])
        && !lower.contains([':', '<', '>', '"', '|', '?', '*'])
        && !matches!(lower.as_str(), ".git" | ".researchstudio-cache")
        && !matches!(stem, "con" | "aux" | "prn" | "nul" | "conin$" | "conout$")
        && !((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
}

pub fn resolve(root: &Path, relative: &str) -> Result<PathBuf> {
    if relative.is_empty() {
        return Err("A relative workspace path is required.".into());
    }
    let mut current = root.to_path_buf();
    for part in Path::new(relative).components() {
        let Component::Normal(name) = part else {
            return Err("Invalid workspace path.".into());
        };
        if name == ".git" || name == ".researchstudio-cache" {
            return Err("This path is reserved.".into());
        }
        #[cfg(windows)]
        if !windows_component(&name.to_string_lossy()) {
            return Err("Invalid Windows file name".into());
        }
        current.push(name);
        match fs::symlink_metadata(&current) {
            Ok(meta) if link(&meta) => {
                return Err("Symbolic links are outside the workspace file API.".into())
            }
            Ok(meta) if !meta.is_file() && !meta.is_dir() => {
                return Err("Unsupported file type.".into())
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(error(e)),
        }
    }
    Ok(current)
}

pub(crate) fn cache_directory(root: &Path) -> Result<PathBuf> {
    let directory = root.join(".researchstudio-cache");
    match fs::symlink_metadata(&directory) {
        Ok(meta) if link(&meta) || !meta.is_dir() => return Err("Invalid cache directory.".into()),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(error(e)),
        },
        Err(e) => return Err(error(e)),
    }
    if !fs::symlink_metadata(&directory).map_err(error)?.is_dir() {
        return Err("Invalid cache directory.".into());
    }
    Ok(directory)
}

pub(crate) fn lock(root: &Path) -> Result<fs::File> {
    let path = cache_directory(root)?.join("write.lock");
    if fs::symlink_metadata(&path).is_ok_and(|meta| !meta.is_file()) {
        return Err("Invalid workspace lock.".into());
    }
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)
        .map_err(error)?;
    file.lock_exclusive().map_err(error)?;
    Ok(file)
}

pub fn read(root: &Path, path: &str) -> Result<Document> {
    let bytes = read_bytes(root, path, 16 * 1024 * 1024)?;
    let revision = digest(&bytes);
    Ok(Document {
        text: String::from_utf8(bytes).map_err(error)?,
        revision,
    })
}

pub fn read_bytes(root: &Path, path: &str, limit: u64) -> Result<Vec<u8>> {
    use std::io::Read;
    let file = fs::File::open(resolve(root, path)?).map_err(error)?;
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() as u64 > limit {
        return Err(format!(
            "File exceeds the {} MiB limit.",
            limit / 1024 / 1024
        ));
    }
    Ok(bytes)
}

pub fn write(
    root: &Path,
    relative: &str,
    contents: &[u8],
    expected: Option<&str>,
) -> Result<String> {
    let _lock = lock(root)?;
    write_locked(root, relative, contents, expected)
}

pub(crate) fn write_locked(
    root: &Path,
    relative: &str,
    contents: &[u8],
    expected: Option<&str>,
) -> Result<String> {
    let path = resolve(root, relative)?;
    let parent = path.parent().ok_or("Invalid file parent.")?;
    fs::create_dir_all(parent).map_err(error)?;
    let revision = digest(contents);
    if let Some(expected) = expected {
        if read_bytes(root, relative, 128 * 1024 * 1024)
            .map(|bytes| digest(&bytes))
            .ok()
            .as_deref()
            != Some(expected)
        {
            return Err("The file changed on disk. Reopen it before saving.".into());
        }
        if revision == expected {
            return Ok(revision);
        }
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
    if expected.is_some() {
        temp.as_file()
            .set_permissions(fs::metadata(&path).map_err(error)?.permissions())
            .map_err(error)?;
    }
    temp.write_all(contents).map_err(error)?;
    temp.as_file().sync_all().map_err(error)?;
    if let Some(expected) = expected {
        if digest(&fs::read(&path).map_err(error)?) != expected {
            return Err("File changed during save.".into());
        }
        temp.persist(&path).map_err(error)?;
    } else {
        temp.persist_noclobber(&path).map_err(error)?;
    }
    sync_directory(parent)?;
    Ok(revision)
}

pub fn manifest_exists(root: &Path) -> Result<bool> {
    resolve(root, MANIFEST)?
        .try_exists()
        .map_err(|cause| format!("Could not check {MANIFEST}: {cause}"))
}

pub fn open(root: &Path) -> Result<Workspace> {
    if !manifest_exists(root)? {
        return Err(format!(
            "This folder has no Research Studio workspace manifest ({MANIFEST})."
        ));
    }
    let document =
        read(root, MANIFEST).map_err(|cause| format!("Could not read {MANIFEST}: {cause}"))?;
    let workspace: Workspace = serde_yaml::from_str(&document.text)
        .map_err(|cause| format!("Invalid workspace manifest ({MANIFEST}): {cause}"))?;
    if workspace.version != 1
        || Uuid::parse_str(&workspace.id).is_err()
        || workspace.name.trim().is_empty()
    {
        return Err("Unsupported or invalid workspace manifest.".into());
    }
    Ok(workspace)
}

pub fn create(root: &Path, name: &str, description: &str) -> Result<Workspace> {
    if name.trim().is_empty() {
        return Err("Enter a workspace name.".into());
    }
    if fs::symlink_metadata(resolve(root, MANIFEST)?).is_ok() {
        return Err("This workspace already exists.".into());
    }
    let _lock = lock(root)?;
    for folder in FOLDERS {
        fs::create_dir_all(resolve(root, folder)?).map_err(error)?;
    }
    let workspace = Workspace {
        id: Uuid::new_v4().to_string(),
        name: name.trim().into(),
        description: description.into(),
        version: 1,
    };
    let ignore = resolve(root, ".gitignore")?;
    let rule = "/.researchstudio-cache/";
    match fs::read(&ignore) {
        Ok(bytes) => {
            let old = String::from_utf8(bytes).map_err(error)?;
            if !old.lines().any(|line| line == rule) {
                write_locked(
                    root,
                    ".gitignore",
                    format!(
                        "{}{rule}\n",
                        if old.ends_with('\n') || old.is_empty() {
                            old.clone()
                        } else {
                            format!("{old}\n")
                        }
                    )
                    .as_bytes(),
                    Some(&digest(old.as_bytes())),
                )?;
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            write_locked(root, ".gitignore", format!("{rule}\n").as_bytes(), None)?;
        }
        Err(e) => return Err(error(e)),
    }
    write_locked(
        root,
        MANIFEST,
        serde_yaml::to_string(&workspace).map_err(error)?.as_bytes(),
        None,
    )?;
    Ok(workspace)
}

pub fn entries(root: &Path) -> Result<Vec<Entry>> {
    let mut output = Vec::new();
    let walker = ignore::WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|e| {
            e.depth() == 0
                || !matches!(
                    e.file_name().to_str(),
                    Some(".git" | ".researchstudio-cache" | "node_modules")
                )
        })
        .build();
    for item in walker {
        let item = item.map_err(error)?;
        if !item.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(path) = item.path().strip_prefix(root).map_err(error)?.to_str() else {
            continue;
        };
        output.push(Entry {
            path: path.replace(std::path::MAIN_SEPARATOR, "/"),
            size: item.metadata().map_err(error)?.len(),
        });
    }
    output.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    Ok(output)
}

pub fn papers(root: &Path) -> Result<Vec<Paper>> {
    let base = resolve(root, "literature/papers")?;
    if !base.exists() {
        return Ok(vec![]);
    }
    let mut output = Vec::new();
    for entry in fs::read_dir(base).map_err(error)? {
        let entry = entry.map_err(error)?;
        if !entry.file_type().map_err(error)?.is_dir() {
            continue;
        }
        let Some(id) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if Uuid::parse_str(&id).is_err() {
            continue;
        }
        let file = format!("literature/papers/{id}/paper.yaml");
        if !resolve(root, &file)?.exists() {
            continue;
        }
        let paper: Paper =
            serde_yaml::from_str(&read(root, &file)?.text).map_err(|e| format!("{file}: {e}"))?;
        if paper.id != id {
            return Err(format!("Paper ID does not match its directory: {file}"));
        }
        output.push(paper);
    }
    output.sort_unstable_by(|a, b| a.citation_key.cmp(&b.citation_key));
    Ok(output)
}

fn pdf_bytes(source: &Path) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut data = Vec::new();
    fs::File::open(source)
        .map_err(error)?
        .take(128 * 1024 * 1024 + 1)
        .read_to_end(&mut data)
        .map_err(error)?;
    if data.len() > 128 * 1024 * 1024 || !data.starts_with(b"%PDF-") {
        return Err("A PDF under 128 MiB is required.".into());
    }
    Ok(data)
}

pub(crate) fn new_paper(title: String, authors: Vec<String>, doi: String) -> Paper {
    let id = Uuid::new_v4().to_string();
    let stem: String = title
        .to_ascii_lowercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(24)
        .collect();
    let citation_key = format!("paper_{stem}_{}", id.replace('-', ""));
    Paper {
        id,
        title,
        authors,
        year: None,
        doi,
        citation_key,
        checksum: String::new(),
        status: "Inbox".into(),
        page: 1,
        tags: vec![],
        collections: vec![],
        notes: String::new(),
        bibliographic: Bibliography::default(),
        extra: Default::default(),
    }
}

pub fn attach_pdf(root: &Path, id: &str, source: &Path) -> Result<Paper> {
    Uuid::parse_str(id).map_err(error)?;
    let bytes = pdf_bytes(source)?;
    let checksum = digest(&bytes);
    let _lock = lock(root)?;
    let path = format!("literature/papers/{id}/paper.yaml");
    let doc = read(root, &path)?;
    let mut paper: Paper = serde_yaml::from_str(&doc.text).map_err(error)?;
    if paper.id != id || !paper.checksum.is_empty() {
        return Err("This article already has a PDF.".into());
    }
    if let Some(duplicate) = papers(root)?
        .into_iter()
        .find(|other| other.checksum == checksum)
    {
        return Err(format!(
            "This PDF is already attached to {}.",
            duplicate.title
        ));
    }
    let pdf = format!("literature/papers/{id}/original.pdf");
    if resolve(root, &pdf)?.try_exists().map_err(error)? {
        if digest(&read_bytes(root, &pdf, 128 * 1024 * 1024)?) != checksum {
            return Err("A different original.pdf already exists for this article.".into());
        }
    } else {
        write_locked(root, &pdf, &bytes, None)?;
    }
    paper.checksum = checksum;
    write_locked(
        root,
        &path,
        serde_yaml::to_string(&paper).map_err(error)?.as_bytes(),
        Some(&doc.revision),
    )?;
    Ok(paper)
}

pub fn import_pdf(
    root: &Path,
    source: &Path,
    title: String,
    authors: Vec<String>,
    doi: String,
) -> Result<Paper> {
    let data = pdf_bytes(source)?;
    if title.trim().is_empty() {
        return Err("An article title is required.".into());
    }
    let _lock = lock(root)?;
    let checksum = digest(&data);
    if let Some(paper) = papers(root)?
        .into_iter()
        .find(|paper| paper.checksum == checksum)
    {
        return Err(format!("Already imported as {}.", paper.title));
    }
    let mut paper = new_paper(title, authors, doi);
    let id = &paper.id;
    paper.checksum = checksum;
    let folder = resolve(root, "literature/papers")?;
    fs::create_dir_all(&folder).map_err(error)?;
    let staging = tempfile::Builder::new()
        .prefix(".import-")
        .tempdir_in(&folder)
        .map_err(error)?;
    for (name, bytes) in [
        ("original.pdf", data),
        (
            "paper.yaml",
            serde_yaml::to_string(&paper).map_err(error)?.into_bytes(),
        ),
    ] {
        let mut file = fs::File::create(staging.path().join(name)).map_err(error)?;
        file.write_all(&bytes).map_err(error)?;
        file.sync_all().map_err(error)?;
    }
    sync_directory(staging.path())?;
    fs::rename(staging.path(), folder.join(id)).map_err(error)?;
    sync_directory(folder)?;
    Ok(paper)
}

pub fn save_paper(root: &Path, mut paper: Paper, revision: &str) -> Result<String> {
    Uuid::parse_str(&paper.id).map_err(error)?;
    let _lock = lock(root)?;
    let path = format!("literature/papers/{}/paper.yaml", paper.id);
    let old: Paper = serde_yaml::from_str(&read(root, &path)?.text).map_err(error)?;
    if paper.id != old.id
        || paper.checksum != old.checksum
        || paper.citation_key != old.citation_key
        || paper.title.trim().is_empty()
        || paper.page < 1
    {
        return Err("Invalid article metadata.".into());
    }
    paper.extra = old.extra;
    write_locked(
        root,
        &path,
        serde_yaml::to_string(&paper).map_err(error)?.as_bytes(),
        Some(revision),
    )
}

pub fn bibliography(root: &Path) -> Result<String> {
    Ok(format_bibliography(papers(root)?))
}

pub fn bibliography_for_papers(root: &Path, ids: &[String]) -> Result<String> {
    let ids: std::collections::HashSet<_> = ids.iter().collect();
    if ids.is_empty() {
        return Err("Select at least one reference.".into());
    }
    let selected: Vec<_> = papers(root)?
        .into_iter()
        .filter(|paper| ids.contains(&paper.id))
        .collect();
    if selected.len() != ids.len() {
        return Err("Some references are no longer in the library. Refresh the selection.".into());
    }
    Ok(format_bibliography(selected))
}

fn format_bibliography(papers: Vec<Paper>) -> String {
    fn field(value: &str) -> String {
        value
            .replace('\\', "\\textbackslash{}")
            .replace(['\n', '\r'], " ")
            .replace(['{', '}'], "")
            .replace('&', "\\&")
            .replace('%', "\\%")
            .replace('#', "\\#")
    }
    papers
        .into_iter()
        .map(|paper| {
            let kind = match paper.bibliographic.publication_type.as_str() {
                "journal-article" => "article",
                "proceedings-article" => "inproceedings",
                "book" | "monograph" => "book",
                "book-chapter" => "incollection",
                "report" => "techreport",
                _ => "misc",
            };
            let mut entry = format!(
                "@{kind}{{{},\n  title = {{{}}},\n",
                paper.citation_key,
                field(&paper.title)
            );
            for (key, value) in [
                ("author", paper.authors.join(" and ")),
                (
                    "year",
                    paper.year.map_or(String::new(), |year| year.to_string()),
                ),
                ("doi", paper.doi),
                (
                    if kind == "article" {
                        "journal"
                    } else {
                        "booktitle"
                    },
                    paper.bibliographic.venue,
                ),
                ("publisher", paper.bibliographic.publisher),
                ("volume", paper.bibliographic.volume),
                ("number", paper.bibliographic.issue),
                ("pages", paper.bibliographic.pages),
                ("url", paper.bibliographic.url),
                ("date", paper.bibliographic.publication_date),
            ] {
                if !value.is_empty() {
                    entry.push_str(&format!("  {key} = {{{}}},\n", field(&value)));
                }
            }
            entry.push_str("}\n\n");
            entry
        })
        .collect()
}

#[cfg(windows)]
pub(crate) fn native_path(path: &Path) -> PathBuf {
    let value = path.to_string_lossy();
    if let Some(network) = value.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{network}"));
    }
    PathBuf::from(value.strip_prefix(r"\\?\").unwrap_or(&value))
}
