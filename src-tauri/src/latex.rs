#[cfg(unix)]
use std::{os::unix::process::CommandExt, process::Stdio};
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::{binary, system_runtime};
#[cfg(windows)]
use windows::{execute, sandbox};
#[cfg(unix)]
pub fn system_runtime() -> PathBuf {
    PathBuf::from("/usr")
}
use crate::workspace::{self as ws, error, Result};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tempfile::TempDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const MB: u64 = 1048576;
const LIMIT: u64 = 384 * MB;
fn safe(name: &str) -> Result<()> {
    if name.len() > 512
        || name.contains(['\\', ':'])
        || name.chars().any(char::is_control)
        || name.split('/').any(|s| {
            matches!(
                s,
                "" | "."
                    | ".."
                    | ".git"
                    | ".researchstudio-cache"
                    | ".gitattributes"
                    | ".gitmodules"
                    | ".ignore"
                    | ".gitignore"
            )
        })
    {
        return Err(format!("Unsafe or reserved project path: {name}"));
    }
    Ok(())
}
fn project(root: &Path, id: &str) -> Result<PathBuf> {
    let key = uuid::Uuid::parse_str(id).map_err(error)?;
    ws::resolve(root, &format!("publications/{key}"))
}
fn source(root: &Path, id: &str) -> Result<PathBuf> {
    ws::resolve(&project(root, id)?, "manuscript")
}
fn editable(name: &str) -> bool {
    matches!(
        name.rsplit('.')
            .next()
            .unwrap_or("")
            .to_lowercase()
            .as_str(),
        "tex"
            | "bib"
            | "sty"
            | "cls"
            | "bst"
            | "bbl"
            | "md"
            | "txt"
            | "csv"
            | "tsv"
            | "dat"
            | "tikz"
            | "ltx"
            | "cfg"
            | "def"
            | "clo"
    )
}
fn files(base: &Path) -> Result<Vec<String>> {
    let mut out = Vec::new();
    let mut total = 0;
    for e in ignore::WalkBuilder::new(base)
        .standard_filters(false)
        .follow_links(false)
        .filter_entry(|e| {
            e.depth() == 0
                || !matches!(
                    e.file_name().to_str(),
                    Some(
                        ".git"
                            | ".researchstudio-cache"
                            | ".gitattributes"
                            | ".gitmodules"
                            | ".gitignore"
                            | ".ignore"
                    )
                )
        })
        .build()
    {
        let e = e.map_err(error)?;
        let meta = e.metadata().map_err(error)?;
        if ws::link(&meta) {
            return Err("Project links are unsupported".into());
        }
        if meta.is_dir() {
            continue;
        }
        if !meta.is_file() {
            return Err("Links and special files are unsupported".into());
        }
        let name = e
            .path()
            .strip_prefix(base)
            .map_err(error)?
            .to_str()
            .ok_or("Use UTF-8 filenames")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        safe(&name)?;
        total += meta.len();
        if out.len() >= 10000 || total > LIMIT || meta.len() > 128 * MB {
            return Err("Project exceeds file or size limits".into());
        }
        out.push(name.to_owned())
    }
    out.sort();
    Ok(out)
}
fn copy_tree(from: &Path, to: &Path) -> Result<Vec<String>> {
    let list = files(from)?;
    for name in &list {
        let dest = ws::resolve(to, name)?;
        fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
        fs::write(dest, ws::read_bytes(from, name, 128 * MB)?).map_err(error)?;
    }
    Ok(list)
}
fn unpack(path: &Path, to: &Path) -> Result<()> {
    let file = fs::File::open(path).map_err(error)?;
    if file.metadata().map_err(error)?.len() > LIMIT {
        return Err("ZIP exceeds 384 MiB".into());
    }
    let mut archive = ZipArchive::new(file).map_err(error)?;
    if archive.len() > 10000 {
        return Err("Too many archive entries".into());
    }
    let mut total = 0;
    for n in 0..archive.len() {
        let f = archive.by_index(n).map_err(error)?;
        let entry_name = f.name().map_err(error)?;
        let name = entry_name.trim_end_matches('/');
        safe(name)?;
        if f.enclosed_name().is_none()
            || f.unix_mode()
                .is_some_and(|m| !matches!(m & 0o170000, 0 | 0o040000 | 0o100000))
        {
            return Err("Invalid ZIP entry or symlink".into());
        }
        if f.is_dir() {
            continue;
        }
        let size = f.size();
        if size > 128 * MB || total + size > LIMIT {
            return Err("Archive expansion limit exceeded".into());
        }
        let dest = ws::resolve(to, name)?;
        fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
        let mut output = fs::File::create_new(dest).map_err(error)?;
        let copied = std::io::copy(&mut f.take(size + 1), &mut output).map_err(error)?;
        if copied != size {
            return Err("Invalid ZIP file size".into());
        }
        total += copied;
    }
    Ok(())
}
pub fn create(
    root: &Path,
    title: &str,
    kind: &str,
    initial: &str,
    import: Option<&Path>,
) -> Result<String> {
    if title.trim().is_empty() {
        return Err("Enter a manuscript title".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let stage = tempfile::tempdir_in(ws::cache_directory(root)?).map_err(error)?;
    let dir = stage.path().join("manuscript");
    fs::create_dir(&dir).map_err(error)?;
    if let Some(path) = import {
        if path.is_dir() {
            copy_tree(path, &dir)?;
        } else if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("zip"))
        {
            unpack(path, &dir)?;
        } else if path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("tex"))
        {
            fs::copy(path, dir.join(path.file_name().unwrap())).map_err(error)?;
        } else {
            return Err("Choose a .tex or .zip file".into());
        }
    } else {
        fs::write(dir.join("main.tex"), initial).map_err(error)?;
    }
    let mut candidates = files(&dir)?
        .into_iter()
        .filter(|p| p.ends_with(".tex"))
        .collect::<Vec<_>>();
    candidates.sort_by_key(|p| {
        (
            !ws::read(&dir, p).is_ok_and(|d| d.text.contains("\\documentclass")),
            !p.ends_with("main.tex"),
            p.len(),
        )
    });
    let main = candidates.first().ok_or("No .tex document found")?;
    let metadata = json!({"id":id,"type":"manuscript","title":title,"kind":kind,"main":main,"engine":"pdflatex","status":"Draft","citations":[],"references":[],"comments":[],"created":now()});
    fs::write(
        stage.path().join("manuscript.json"),
        serde_json::to_vec_pretty(&metadata).map_err(error)?,
    )
    .map_err(error)?;
    let dest = project(root, &id)?;
    fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
    fs::rename(stage.path(), dest).map_err(error)?;
    Ok(id)
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub fn inspect(root: &Path, id: &str) -> Result<Value> {
    let dir = source(root, id)?;
    let list = files(&dir)?;
    let metadata = ws::read(&project(root, id)?, "manuscript.json")?;
    let mut texts = serde_json::Map::new();
    let mut size = 0;
    for p in list
        .iter()
        .filter(|p| p.ends_with(".tex") || p.ends_with(".bib"))
    {
        if size >= 16 * MB as usize {
            break;
        }
        if let Ok(doc) = ws::read(&dir, p) {
            size += doc.text.len();
            texts.insert(p.clone(), json!(doc.text));
        }
    }
    Ok(json!({"files":list,"texts":texts,"metadata":metadata}))
}
pub fn save(
    root: &Path,
    id: &str,
    name: &str,
    text: &str,
    revision: Option<&str>,
) -> Result<String> {
    safe(name)?;
    let relative = if name == "@metadata" {
        let m: Value = serde_json::from_str(text).map_err(error)?;
        if m["id"] != id
            || m["type"] != "manuscript"
            || !m["title"].is_string()
            || !m["comments"].is_array()
        {
            return Err("Invalid manuscript metadata".into());
        }
        "manuscript.json".to_string()
    } else {
        if !editable(name) || text.len() > 16 * MB as usize {
            return Err("Unsupported manuscript text file".into());
        }
        format!("manuscript/{name}")
    };
    project(root, id)?;
    ws::write(
        root,
        &format!("publications/{id}/{relative}"),
        text.as_bytes(),
        revision,
    )
}
pub fn asset(root: &Path, id: &str, file: &Path, dest: &str) -> Result<String> {
    let name = file
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Invalid name")?;
    let relative = if dest.is_empty() {
        name.into()
    } else {
        format!("{dest}/{name}")
    };
    safe(&relative)?;
    project(root, id)?;
    let bytes = ws::read_bytes(file.parent().ok_or("Invalid path")?, name, 128 * MB)?;
    ws::write(
        root,
        &format!("publications/{id}/manuscript/{relative}"),
        &bytes,
        None,
    )?;
    Ok(relative)
}
pub fn read(root: &Path, id: &str, path: &str) -> Result<ws::Document> {
    safe(path)?;
    if !editable(path) {
        return Err("Binary asset".into());
    }
    ws::read(&source(root, id)?, path)
}
pub fn picture(root: &Path, id: &str, path: &str) -> Result<Vec<u8>> {
    safe(path)?;
    if !matches!(
        path.rsplit('.').next(),
        Some("png" | "jpg" | "jpeg" | "webp")
    ) {
        return Err("Choose a raster image".into());
    }
    ws::read_bytes(&source(root, id)?, path, 32 * MB)
}

const TOOLS: [&str; 12] = [
    "pdflatex",
    "xelatex",
    "lualatex",
    "bibtex",
    "biber",
    "synctex",
    "latexmk",
    "kpsewhich",
    "chktex",
    "texlab",
    "tectonic",
    "makeindex",
];
#[cfg(unix)]
pub fn binary(runtime: &Path, tool: &str) -> PathBuf {
    runtime.join("bin").join(tool)
}
#[cfg(unix)]
fn sandbox(
    runtime: &Path,
    work: &Path,
    cwd: &Path,
    tool: &str,
    seconds: u64,
    memory: u64,
) -> Result<Command> {
    if !TOOLS.contains(&tool) || !binary(runtime, tool).is_file() {
        return Err(format!("Missing compiler or tool: {tool}"));
    }
    let mut c = Command::new("/usr/bin/prlimit");
    c.env_clear()
        .args([
            format!("--cpu={seconds}"),
            format!("--as={}", memory * MB),
            "--fsize=134217728".into(),
            "--nofile=256".into(),
            "--nproc=4096".into(),
        ])
        .args([
            "--",
            "/usr/bin/bwrap",
            "--die-with-parent",
            "--unshare-all",
            "--cap-drop",
            "ALL",
            "--ro-bind",
            "/usr",
            "/usr",
            "--symlink",
            "usr/bin",
            "/bin",
            "--symlink",
            "usr/lib",
            "/lib",
            "--symlink",
            "usr/lib64",
            "/lib64",
            "--dev",
            "/dev",
            "--size",
            "134217728",
            "--tmpfs",
            "/tmp",
            "--dir",
            "/tmp/home",
            "--setenv",
            "HOME",
            "/tmp/home",
            "--setenv",
            "LANG",
            "C.UTF-8",
            "--setenv",
            "PATH",
            "/usr/bin",
            "--setenv",
            "openin_any",
            "p",
            "--setenv",
            "openout_any",
            "p",
            "--setenv",
            "shell_escape",
            "f",
            "--setenv",
            "MKTEXPK",
            "0",
            "--setenv",
            "MKTEXFMT",
            "0",
        ]);
    for p in [
        "/etc/texmf",
        "/var/lib/texmf",
        "/etc/fonts",
        "/var/cache/fontconfig",
        "/etc/papersize",
        "/etc/alternatives",
    ] {
        if Path::new(p).exists() {
            c.args(["--ro-bind", p, p]);
        }
    }
    let command = if runtime == Path::new("/usr") {
        format!("/usr/bin/{tool}")
    } else {
        c.arg("--ro-bind").arg(runtime).args([
            "/tex",
            "--setenv",
            "PATH",
            "/tex/bin:/usr/bin",
            "--setenv",
            "LD_LIBRARY_PATH",
            "/tex/lib",
        ]);
        if runtime.join("texmf-dist/web2c/texmf.cnf").is_file() {
            for (k, v) in [
                ("TEXMFROOT", "/tex"),
                ("TEXMF", "/tex/texmf-dist"),
                ("TEXMFDBS", "/tex/texmf-dist"),
                ("TEXMFCNF", "/tex/texmf-dist/web2c"),
            ] {
                c.args(["--setenv", k, v]);
            }
        }
        format!("/tex/bin/{tool}")
    };
    c.arg("--bind")
        .arg(work)
        .args(["/work", "--chdir"])
        .arg(Path::new("/work").join(cwd))
        .args(["--", &command])
        .stdin(Stdio::null())
        .process_group(0);
    Ok(c)
}
static JOB: Mutex<()> = Mutex::new(());
static CANCEL: AtomicBool = AtomicBool::new(false);
pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}
#[cfg(unix)]
fn execute(
    mut cmd: Command,
    work: &Path,
    deadline: Instant,
    cancellable: bool,
) -> Result<(bool, String)> {
    let mut out = tempfile::tempfile().map_err(error)?;
    let mut child = cmd
        .stdout(out.try_clone().map_err(error)?)
        .stderr(out.try_clone().map_err(error)?)
        .spawn()
        .map_err(|e| format!("Cannot start isolated build: {e}"))?;
    let mut tick = 0;
    let status = loop {
        if let Some(s) = child.try_wait().map_err(error)? {
            break s;
        }
        let reason = if cancellable && CANCEL.load(Ordering::SeqCst) {
            Some("Compilation cancelled")
        } else if Instant::now() > deadline {
            Some("Compilation timed out")
        } else if tick % 10 == 0
            && (files(work).is_err() || out.metadata().map_err(error)?.len() > 8 * MB)
        {
            Some("Build output limit exceeded")
        } else {
            None
        };
        if let Some(message) = reason {
            // A separate process group and Bubblewrap PID namespace contain descendants.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.wait();
            return Err(message.into());
        }
        tick += 1;
        std::thread::sleep(Duration::from_millis(30));
    };
    use std::io::Seek;
    out.rewind().map_err(error)?;
    let mut bytes = vec![];
    out.take(8 * MB).read_to_end(&mut bytes).map_err(error)?;
    Ok((
        status.success(),
        String::from_utf8_lossy(&bytes).into_owned(),
    ))
}
pub fn detect(runtime: &Path) -> Result<Value> {
    let temp = tempfile::tempdir().map_err(error)?;
    let mut tools = serde_json::Map::new();
    for name in TOOLS {
        let bin = binary(runtime, name);
        if bin.is_file() {
            let mut cmd = sandbox(runtime, temp.path(), Path::new(""), name, 5, 1024)?;
            cmd.arg(if name == "synctex" {
                "help"
            } else if name == "chktex" {
                "-v"
            } else {
                "--version"
            });
            let (ok, message) = execute(
                cmd,
                temp.path(),
                Instant::now() + Duration::from_secs(6),
                false,
            )
            .unwrap_or_else(|e| (false, e));
            tools.insert(
                name.into(),
                json!({"ok":ok,"path":bin,"version":message.lines().next().unwrap_or("")}),
            );
        } else {
            tools.insert(name.into(), Value::Null);
        }
    }
    Ok(
        json!({"tools":tools,"runtime":runtime,"sandbox":cfg!(windows)||Path::new("/usr/bin/bwrap").is_file(),"isolation":if cfg!(windows){"Windows AppContainer"}else{"Bubblewrap"}}),
    )
}

struct Build {
    root: PathBuf,
    id: String,
    dir: TempDir,
    relative: String,
    runtime: PathBuf,
    manifest: Value,
}
static LAST: Mutex<Vec<Build>> = Mutex::new(Vec::new());
impl Build {
    fn folder(&self) -> PathBuf {
        self.dir
            .path()
            .join(Path::new(&self.relative).parent().unwrap())
    }
    fn name(&self, ext: &str) -> String {
        Path::new(&self.relative)
            .with_extension(ext)
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .into()
    }
    fn output(&self, ext: &str) -> Result<Vec<u8>> {
        ws::read_bytes(&self.folder(), &self.name(ext), 128 * MB)
    }
    fn command(&self, tool: &str, seconds: u64, memory: u64) -> Result<Command> {
        sandbox(
            &self.runtime,
            self.dir.path(),
            Path::new(&self.relative).parent().unwrap(),
            tool,
            seconds,
            memory,
        )
    }
}
fn with_build<T>(
    root: &Path,
    id: &str,
    token: &str,
    f: impl FnOnce(&Build) -> Result<T>,
) -> Result<T> {
    let guard = LAST.lock().map_err(error)?;
    let b = guard
        .iter()
        .find(|b| b.root == root && b.id == id && b.manifest["token"] == token)
        .ok_or("Build expired. Compile this project again.")?;
    f(b)
}
pub fn pdf(root: &Path, id: &str, token: &str) -> Result<Vec<u8>> {
    with_build(root, id, token, |b| b.output("pdf"))
}
pub fn compile(root: &Path, id: &str, runtime: &Path, req: &Value) -> Result<Value> {
    let _job = JOB
        .try_lock()
        .map_err(|_| "A compilation is already running")?;
    CANCEL.store(false, Ordering::SeqCst);
    let start = Instant::now();
    let seconds = req["timeout"].as_u64().unwrap_or(90).clamp(5, 300);
    let memory = req["memory"].as_u64().unwrap_or(1536).clamp(512, 4096);
    let deadline = start + Duration::from_secs(seconds);
    let main = req["main"].as_str().ok_or("Choose main file")?;
    safe(main)?;
    let engine = req["engine"].as_str().unwrap_or("pdflatex");
    if !["pdflatex", "xelatex", "lualatex"].contains(&engine) || !main.ends_with(".tex") {
        return Err("Invalid compiler or document".into());
    }
    let name = main.rsplit('/').next().unwrap();
    if !name.starts_with(|c: char| c.is_alphanumeric()) || name.contains(['%', '#', '"', '{', '}'])
    {
        return Err("Choose a simple root filename".into());
    }
    let dir = tempfile::tempdir().map_err(error)?;
    let list = copy_tree(&source(root, id)?, dir.path())?;
    if !list.iter().any(|p| p == main) {
        return Err("Missing root document".into());
    }
    let mut hashes = std::collections::BTreeMap::new();
    for p in &list {
        hashes.insert(p, ws::digest(&ws::read_bytes(dir.path(), p, 128 * MB)?));
    }
    let mut b = Build {
        root: root.into(),
        id: id.into(),
        dir,
        relative: main.into(),
        runtime: runtime.into(),
        manifest: json!({"token":uuid::Uuid::new_v4().to_string(),"source":hashes,"engine":engine,"main":main,"created":now(),"policy":if cfg!(windows){"AppContainer + Job Object / no shell escape"}else{"bubblewrap / no shell escape"}}),
    };
    for ext in ["pdf", "synctex.gz", "aux", "bcf", "idx", "log"] {
        let path = b.folder().join(b.name(ext));
        if path.is_file() {
            fs::remove_file(path).map_err(error)?;
        }
    }
    let mut log = String::new();
    let mut ok = true;
    let mut jobs = vec![engine];
    let draft = req["draft"] == true;
    let mut index = 0;
    while index < jobs.len() {
        let tool = jobs[index];
        let mut cmd = b.command(tool, seconds, memory)?;
        if tool == engine {
            cmd.args([
                "-no-shell-escape",
                "-interaction=nonstopmode",
                "-file-line-error",
                "-synctex=1",
                "-halt-on-error",
            ])
            .arg(format!("./{name}"));
        } else if tool == "bibtex" {
            cmd.arg(b.name("aux"));
        } else if tool == "makeindex" {
            cmd.arg(b.name("idx"));
        } else {
            cmd.arg(b.name("bcf"));
        }
        let (success, output) = execute(cmd, b.dir.path(), deadline, true)?;
        log.push_str(&format!("\n--- {tool} ---\n{output}"));
        if !success {
            ok = false;
            break;
        }
        if index == 0 {
            b.manifest["version"] = json!(output.lines().next());
            if !draft {
                let aux = String::from_utf8_lossy(&b.output("aux").unwrap_or_default()).to_string();
                if b.folder().join(b.name("bcf")).is_file() {
                    jobs.push("biber")
                } else if aux.contains("\\bibdata") && aux.contains("\\citation") {
                    jobs.push("bibtex")
                }
                if b.folder().join(b.name("idx")).is_file() {
                    jobs.push("makeindex")
                }
                jobs.extend([engine, engine]);
            }
        }
        index += 1;
    }
    if ok {
        let bytes = b.output("pdf").map_err(|_| "Compiler produced no PDF")?;
        if !bytes.starts_with(b"%PDF-") {
            return Err("Invalid PDF output".into());
        }
        b.manifest["checksum"] = json!(ws::digest(&bytes));
        b.manifest["passes"] = json!(jobs);
    }
    let result =
        json!({"ok":ok,"log":log,"duration":start.elapsed().as_millis(),"manifest":b.manifest});
    if ok {
        let mut builds = LAST.lock().map_err(error)?;
        builds.retain(|prev| prev.root != root || prev.id != id);
        if builds.len() >= 4 {
            builds.remove(0);
        }
        builds.push(b);
    }
    Ok(result)
}
pub fn sync(root: &Path, id: &str, token: &str, r: &Value) -> Result<String> {
    with_build(root, id, token, |b| {
        let mut cmd = b.command("synctex", 5, 1024)?;
        let pdf = b.name("pdf");
        if let Some(path) = r["file"].as_str() {
            safe(path)?;
            let parent = Path::new(&b.relative).parent().unwrap();
            let local = Path::new(path)
                .strip_prefix(parent)
                .map_err(error)?
                .to_str()
                .ok_or("Invalid source")?;
            if b.manifest["source"][path]
                != ws::digest(&ws::read_bytes(&source(root, id)?, path, 16 * MB)?)
            {
                return Err("Source changed. Recompile before SyncTeX.".into());
            }
            cmd.args([
                "view",
                "-i",
                &format!("{}:0:./{local}", r["line"].as_u64().unwrap_or(1)),
                "-o",
                &pdf,
            ]);
        } else {
            cmd.args([
                "edit",
                "-o",
                &format!(
                    "{}:{}:{}:{pdf}",
                    r["page"].as_u64().unwrap_or(1),
                    r["x"].as_f64().unwrap_or_default(),
                    r["y"].as_f64().unwrap_or_default()
                ),
            ]);
        }
        let (_, log) = execute(
            cmd,
            b.dir.path(),
            Instant::now() + Duration::from_secs(6),
            false,
        )?;
        Ok(log)
    })
}
pub fn preserve(root: &Path, id: &str, token: &str) -> Result<String> {
    with_build(root, id, token, |b| {
        let base = source(root, id)?;
        let paths = files(&base)?;
        if paths.len() != b.manifest["source"].as_object().unwrap().len() {
            return Err("Files changed. Compile again before preserving.".into());
        }
        for path in paths {
            if b.manifest["source"][&path] != ws::digest(&ws::read_bytes(&base, &path, 128 * MB)?) {
                return Err(format!("{path} changed. Compile again before preserving."));
            }
        }
        let dest = format!("publications/{id}/archived-outputs/{token}");
        ws::write(
            root,
            &format!("{dest}/submission.pdf"),
            &b.output("pdf")?,
            None,
        )?;
        ws::write(
            root,
            &format!("{dest}/build.json"),
            &serde_json::to_vec_pretty(&b.manifest).map_err(error)?,
            None,
        )?;
        Ok(dest)
    })
}
pub fn export(root: &Path, id: &str, token: &str, profile: &str, dest: &Path) -> Result<()> {
    let base = source(root, id)?;
    if dest.starts_with(&base) {
        return Err("Export outside the manuscript source directory".into());
    }
    let mut temp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Choose a destination")?)
        .map_err(error)?;
    if profile == "pdf" {
        temp.write_all(&pdf(root, id, token)?).map_err(error)?;
    } else {
        let mut zip = ZipWriter::new(&mut temp);
        let mut included = std::collections::HashSet::new();
        let mut add = |path: &str, data: Vec<u8>| -> Result<()> {
            if !included.insert(path.to_owned()) {
                return Err(format!("Duplicate export path {path}"));
            }
            zip.start_file(path, SimpleFileOptions::default())
                .map_err(error)?;
            zip.write_all(&data).map_err(error)
        };
        let mut hashes = serde_json::Map::new();
        for p in files(&base)? {
            let bytes = ws::read_bytes(&base, &p, 128 * MB)?;
            if profile == "submission" {
                hashes.insert(p.clone(), json!(ws::digest(&bytes)));
            }
            if profile != "full"
                && [
                    ".aux",
                    ".synctex.gz",
                    ".fls",
                    ".fdb_latexmk",
                    ".log",
                    ".blg",
                    ".out",
                    ".toc",
                    ".bcf",
                    ".run.xml",
                    ".latexmkrc",
                    "latexmkrc",
                    "Makefile",
                    ".sh",
                ]
                .iter()
                .any(|ext| p.ends_with(ext))
            {
                continue;
            }
            add(&p, bytes)?;
        }
        if profile == "submission" {
            with_build(root, id, token, |b| {
                if b.manifest["source"] != Value::Object(hashes) {
                    return Err("Sources changed. Compile again before submission.".into());
                }
                add("submission.pdf", b.output("pdf")?)?;
                if let Ok(bytes) = b.output("bbl") {
                    let path = Path::new(&b.relative).with_extension("bbl");
                    if !base.join(&path).exists() {
                        add(path.to_str().unwrap(), bytes)?;
                    }
                }
                add(
                    "build.json",
                    serde_json::to_vec_pretty(&b.manifest).map_err(error)?,
                )
            })?
        }
        zip.finish().map_err(error)?;
    }
    temp.persist_noclobber(dest).map_err(error)?;
    Ok(())
}
