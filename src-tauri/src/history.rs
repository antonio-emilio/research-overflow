use crate::{
    git,
    workspace::{self as ws, error, Result},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    path::{Component, Path},
    process::Stdio,
};

fn read_git(root: &Path, args: &[&str]) -> Result<String> {
    let output = git::command(root)
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .args(args)
        .output()
        .map_err(error)?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    String::from_utf8(output.stdout).map_err(error)
}
fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['\0', '\n', '\r'])
        && Path::new(path)
            .components()
            .all(|c| matches!(c,Component::Normal(s) if s!=".git" && s!=".researchstudio-cache"))
}
fn repository(root: &Path) -> Result<()> {
    if Path::new(read_git(root, &["rev-parse", "--show-toplevel"])?.trim_end())
        .canonicalize()
        .map_err(error)?
        != root.canonicalize().map_err(error)?
    {
        return Err("Use a Git repository rooted at this workspace.".into());
    }
    Ok(())
}
pub fn revision(root: &Path, hash: &str) -> Result<String> {
    repository(root)?;
    if hash != "HEAD"
        && (!(7..=64).contains(&hash.len()) || !hash.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("Choose HEAD or a commit hash.".into());
    }
    Ok(read_git(
        root,
        &["rev-parse", "--verify", &format!("{hash}^{{commit}}")],
    )?
    .trim()
    .into())
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Snapshot {
    pub id: String,
    pub title: String,
    pub tag: String,
    pub commit: String,
    pub created: String,
    pub category: String,
    pub description: String,
    pub notes: String,
    pub links: Vec<String>,
    pub tags: Vec<String>,
    pub author: String,
    pub branch: String,
    pub dependencies: Vec<String>,
    #[serde(default)]
    pub problem: String,
}
fn validate_tag(root: &Path, tag: &str) -> Result<()> {
    if tag.is_empty() || tag.starts_with('-') || tag.len() > 180 {
        return Err("Invalid tag.".into());
    }
    read_git(root, &["check-ref-format", &format!("refs/tags/{tag}")])
        .map_err(|_| "Invalid Git tag.".to_string())?;
    Ok(())
}
pub fn catalog(root: &Path) -> Result<Vec<Snapshot>> {
    repository(root)?;
    let raw = read_git(
        root,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            "--format=%(refname:strip=2)%00%(*objectname)%00%(subject)%00",
            "refs/tags",
        ],
    )?;
    let mut items = Vec::new();
    for line in raw.lines() {
        let mut fields = line.split('\0');
        let tag = fields.next().unwrap_or_default();
        let target = fields.next().unwrap_or_default();
        let Some(data) = fields
            .next()
            .and_then(|s| s.strip_prefix("ResearchStudio-v1 "))
        else {
            continue;
        };
        let mut entry: Snapshot =
            serde_json::from_str(data).map_err(|e| format!("Invalid snapshot {tag}: {e}"))?;
        if target != entry.commit || tag != entry.tag {
            entry.problem = "Tag and metadata disagree".into()
        }
        entry.tag = tag.into();
        items.push(entry)
    }
    Ok(items)
}
pub fn create(root: &Path, mut item: Snapshot) -> Result<Snapshot> {
    let _lock = ws::lock(root)?;
    validate_tag(root, &item.tag)?;
    if item.title.trim().is_empty() {
        return Err("Enter a snapshot title.".into());
    }
    item.commit = revision(root, &item.commit)?;
    item.id = uuid::Uuid::new_v4().to_string();
    item.branch = read_git(root, &["branch", "--show-current"])?.trim().into();
    item.author = read_git(root, &["config", "user.name"])
        .unwrap_or_default()
        .trim()
        .into();
    item.problem.clear();
    let message = format!(
        "ResearchStudio-v1 {}",
        serde_json::to_string(&item).map_err(error)?
    );
    if message.len() > 100000 {
        return Err("Snapshot metadata exceeds 100 KB.".into());
    }
    git::cli(
        root,
        &[
            "tag",
            "--no-sign",
            "-a",
            "--cleanup=verbatim",
            "-m",
            &message,
            "--",
            &item.tag,
            &item.commit,
        ],
    )?;
    catalog(root)?
        .into_iter()
        .find(|s| s.id == item.id && s.problem.is_empty())
        .ok_or("Tag written. Refresh and verify the catalog before retrying.".into())
}
#[derive(Serialize, Debug)]
pub struct Entry {
    pub path: String,
    pub oid: String,
    pub size: u64,
    pub mode: String,
    pub text: Option<String>,
    pub issue: Option<String>,
}
struct Batch {
    child: std::process::Child,
    output: BufReader<std::process::ChildStdout>,
}
impl Drop for Batch {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Batch {
    fn new(root: &Path) -> Result<Self> {
        let mut child = git::command(root)
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(error)?;
        let output = BufReader::new(child.stdout.take().unwrap());
        Ok(Self { child, output })
    }
    fn read(&mut self, object: &str, limit: u64) -> Result<Vec<u8>> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{object}").map_err(error)?;
        let mut header = String::new();
        self.output.read_line(&mut header).map_err(error)?;
        let parts: Vec<_> = header.split_whitespace().collect();
        if parts.len() != 3 || parts[1] != "blob" {
            return Err("Historical file unavailable.".into());
        }
        let len: u64 = parts[2].parse().map_err(error)?;
        if len > limit {
            return Err("File exceeds preview limit.".into());
        }
        let mut bytes = vec![0; len as usize + 1];
        self.output.read_exact(&mut bytes).map_err(error)?;
        bytes.pop();
        Ok(bytes)
    }
}
fn pointer(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    if !text.starts_with("version https://git-lfs.github.com/spec/v1") {
        return None;
    }
    let oid = text.lines().find_map(|s| s.strip_prefix("oid sha256:"))?;
    (oid.len() == 64 && oid.bytes().all(|c| c.is_ascii_hexdigit())).then(|| oid.into())
}
fn materialize(root: &Path, bytes: Vec<u8>) -> Result<Vec<u8>> {
    let Some(oid) = pointer(&bytes) else {
        return Ok(bytes);
    };
    let common = read_git(
        root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    let path = format!("lfs/objects/{}/{}/{}", &oid[..2], &oid[2..4], oid);
    let data = ws::read_bytes(Path::new(common.trim_end()), &path, 512 * 1024 * 1024)
        .map_err(|_| format!("Missing local LFS object {oid}"))?;
    if ws::digest(&data) != oid {
        return Err("LFS checksum mismatch".into());
    }
    Ok(data)
}
pub fn blob(root: &Path, hash: &str, path: &str) -> Result<Vec<u8>> {
    let id = revision(root, hash)?;
    if !valid_path(path) {
        return Err("Invalid historical path.".into());
    }
    let bytes = Batch::new(root)?.read(&format!("{id}:{path}"), 512 * 1024 * 1024)?;
    materialize(root, bytes)
}
pub fn tree(root: &Path, hash: &str, metadata: bool) -> Result<Vec<Entry>> {
    let id = revision(root, hash)?;
    let raw = read_git(root, &["ls-tree", "-rlz", &id])?;
    let mut batch = Batch::new(root)?;
    let mut items = Vec::new();
    for line in raw.split_terminator('\0') {
        let (header, path) = line.split_once('\t').ok_or("Invalid Git tree")?;
        if !valid_path(path) {
            continue;
        }
        let p: Vec<_> = header.split_whitespace().collect();
        let mut entry = Entry {
            path: path.into(),
            oid: p[2].into(),
            mode: p[0].into(),
            size: p[3].parse().unwrap_or(0),
            text: None,
            issue: None,
        };
        if p[0] == "160000" {
            entry.issue = Some(format!("Submodule requires {}", p[2]))
        } else if p[0] == "120000" {
            entry.issue = Some("Symbolic link excluded".into())
        } else if metadata
            && (path.ends_with(".md")
                || path.ends_with(".yaml")
                || path.ends_with("annotations.json")
                || path.ends_with(".diagram.json")
                || path == "knowledge/graph.json"
                || path.ends_with("/manuscript.json")
                || (path.starts_with("publications/")
                    && path.contains("/manuscript/")
                    && path.ends_with(".tex"))
                || path.ends_with("/plan.json"))
        {
            if entry.size > 16 * 1024 * 1024 {
                entry.issue = Some("Metadata over 16 MiB".into())
            } else {
                match batch
                    .read(p[2], 16 * 1024 * 1024)
                    .and_then(|v| materialize(root, v))
                    .and_then(|v| String::from_utf8(v).map_err(error))
                {
                    Ok(text) => entry.text = Some(text),
                    Err(e) => entry.issue = Some(e),
                }
            }
        }
        items.push(entry)
    }
    Ok(items)
}
pub fn review(root: &Path, local: &Path) -> Result<Value> {
    let status = git::run(root, "status", "")?;
    let ignored = read_git(
        root,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "--",
            "literature",
            "knowledge",
            "projects",
            "roadmaps",
            "experiments",
            "tasks",
            "publications",
        ],
    )?;
    let mut deps = vec![];
    for project in crate::projects::list(root)? {
        if project.mode == crate::projects::Mode::Files {
            continue;
        }
        let info = crate::projects::source_root(root, local, &project.folder)
            .and_then(|base| {
                let hash = revision(&base, "HEAD")?;
                let state = read_git(&base, &["status", "--porcelain", "--ignore-submodules=all"])?;
                Ok(format!(
                    "{hash} {}",
                    if state.is_empty() { "clean" } else { "dirty" }
                ))
            })
            .unwrap_or_else(|_| "Independent files or unavailable Git revision".into());
        deps.push(format!("{} · {} · {}", project.id, project.title, info))
    }
    let commits = read_git(root, &["log", "-200", "--format=%H %as %s"]).unwrap_or_default();
    Ok(
        json!({"status":status,"ignored":ignored,"dependencies":deps,"commits":commits,"head":revision(root,"HEAD").ok()}),
    )
}
pub fn compare(root: &Path, left: &str, right: &str) -> Result<String> {
    let a = revision(root, left)?;
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--stat",
        "--patch",
        &a,
    ];
    let b;
    if right != "working" {
        b = revision(root, right)?;
        args.push(&b)
    }
    args.push("--");
    let diff = read_git(root, &args)?;
    Ok(diff.chars().take(500000).collect())
}
pub fn restore(root: &Path, hash: &str, path: &str, expected: Option<&str>) -> Result<String> {
    if !path.ends_with(".md")
        || ![
            "knowledge/",
            "tasks/",
            "experiments/",
            "journal/",
            "publications/",
            "roadmaps/",
        ]
        .iter()
        .any(|p| path.starts_with(p))
    {
        return Err("Only research Markdown can be restored in place.".into());
    }
    let bytes = blob(root, hash, path)?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("Document too large.".into());
    }
    std::str::from_utf8(&bytes).map_err(error)?;
    ws::write(root, path, &bytes, expected)
}
fn append(builder: &mut tar::Builder<File>, path: &str, bytes: &[u8]) -> Result<()> {
    let mut header = tar::Header::new_gnu();
    header.set_size(bytes.len() as u64);
    header.set_mode(0o644);
    header.set_cksum();
    builder.append_data(&mut header, path, bytes).map_err(error)
}
pub fn archive(root: &Path, tag: &str, dest: &Path) -> Result<()> {
    let item = catalog(root)?
        .into_iter()
        .find(|s| s.tag == tag && s.problem.is_empty())
        .ok_or("Check the snapshot tag")?;
    let temp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Invalid destination")?)
        .map_err(error)?;
    let mut builder = tar::Builder::new(temp.reopen().map_err(error)?);
    let mut files = BTreeMap::new();
    let mut missing = vec![];
    let mut batch = Batch::new(root)?;
    for entry in tree(root, &item.commit, false)? {
        if let Some(problem) = entry.issue {
            missing.push(format!("{}: {problem}", entry.path));
            continue;
        }
        if entry.size > 512 * 1024 * 1024 {
            missing.push(format!("{}: over 512 MiB", entry.path));
            continue;
        }
        match materialize(root, batch.read(&entry.oid, 512 * 1024 * 1024)?) {
            Ok(bytes) => {
                files.insert(entry.path.clone(), ws::digest(&bytes));
                append(&mut builder, &format!("workspace/{}", entry.path), &bytes)?
            }
            Err(e) => missing.push(format!("{}: {e}", entry.path)),
        }
    }
    let manifest = json!({"version":1,"snapshot":item,"files":files,"missing":missing,"exported_unix":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()});
    append(
        &mut builder,
        "manifest.json",
        &serde_json::to_vec_pretty(&manifest).map_err(error)?,
    )?;
    builder.finish().map_err(error)?;
    drop(builder);
    temp.persist_noclobber(dest).map_err(error)?;
    Ok(())
}
pub fn verify_archive(path: &Path) -> Result<Value> {
    let mut archive = tar::Archive::new(File::open(path).map_err(error)?);
    let mut files = BTreeMap::new();
    let mut manifest = None;
    for item in archive.entries().map_err(error)? {
        let mut entry = item.map_err(error)?;
        if !entry.header().entry_type().is_file() || entry.size() > 512 * 1024 * 1024 {
            return Err("Invalid archive entry".into());
        }
        let path = entry.path().map_err(error)?.to_string_lossy().into_owned();
        let mut bytes = vec![];
        entry.read_to_end(&mut bytes).map_err(error)?;
        if path == "manifest.json" {
            manifest = Some(serde_json::from_slice::<Value>(&bytes).map_err(error)?)
        } else {
            let name = path
                .strip_prefix("workspace/")
                .ok_or("Unexpected archive file")?;
            if !valid_path(name) || files.insert(name.to_string(), ws::digest(&bytes)).is_some() {
                return Err("Invalid archive path".into());
            }
        }
    }
    let manifest = manifest.ok_or("No manifest")?;
    if manifest["files"] != json!(files) {
        return Err("Archive checksums differ".into());
    }
    Ok(
        json!({"verified_files":files.len(),"missing":manifest["missing"],"dependencies":manifest["snapshot"]["dependencies"]}),
    )
}

pub fn verify(root: &Path, item: &Snapshot, offset: usize) -> Result<Value> {
    let mut issues = vec![];
    if offset == 0 {
        if !catalog(root)?.iter().any(|s| {
            s.id == item.id && s.tag == item.tag && s.commit == item.commit && s.problem.is_empty()
        }) {
            issues.push("Missing tag or inconsistent metadata".to_string())
        }
        issues.extend(
            item.dependencies
                .iter()
                .map(|s| format!("External project requires independent verification: {s}")),
        );
    }
    let list = tree(root, &item.commit, false)?;
    let mut batch = Batch::new(root)?;
    let mut pointers = 0;
    for file in list.iter().skip(offset).take(512) {
        if file.mode == "160000" {
            let available = ws::resolve(root, &file.path)
                .and_then(|base| revision(&base, &file.oid))
                .is_ok();
            issues.push(format!(
                "Submodule {} · {} · {}",
                file.path,
                file.oid,
                if available {
                    "local, separate checkout"
                } else {
                    "missing"
                }
            ));
            continue;
        }
        if let Some(issue) = &file.issue {
            issues.push(format!("{} · {issue}", file.path));
            continue;
        }
        if file.size <= 1024 || file.path.ends_with("/paper.yaml") {
            if file.size > 16 * 1024 * 1024 {
                issues.push(format!("Large metadata: {}", file.path));
                continue;
            }
            let raw = batch.read(&file.oid, 16 * 1024 * 1024)?;
            if pointer(&raw).is_some() {
                pointers += 1
            }
            match materialize(root, raw) {
                Err(e) => issues.push(format!("{} · {e}", file.path)),
                Ok(data) if file.path.ends_with("/paper.yaml") => {
                    match serde_yaml::from_slice::<ws::Paper>(&data) {
                        Ok(paper) if !paper.checksum.is_empty() => {
                            let path = file.path.trim_end_matches("paper.yaml").to_string()
                                + "original.pdf";
                            if blob(root, &item.commit, &path)
                                .map(|bytes| ws::digest(&bytes))
                                .ok()
                                .as_ref()
                                != Some(&paper.checksum)
                            {
                                issues.push(format!("Unavailable or changed PDF: {path}"))
                            }
                        }
                        Err(_) => issues.push(format!("Invalid metadata: {}", file.path)),
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }
    Ok(json!({"issues":issues,"total":list.len(),"pointers":pointers}))
}

pub fn sync(root: &Path, tag: &str, operation: &str, approval: Option<&str>) -> Result<String> {
    repository(root)?;
    let (remote, _) = git::upstream(root)?;
    if operation == "discover" {
        return git::cli(root, &["ls-remote", "--tags", "--refs", "--", &remote]);
    }
    validate_tag(root, tag)?;
    let reference = format!("refs/tags/{tag}");
    let mut summary = format!("{operation} · {remote} · {reference}\n");
    let object = match operation {
        "push" => {
            let item = catalog(root)?
                .into_iter()
                .find(|s| s.tag == tag && s.problem.is_empty())
                .ok_or("Snapshot tag unavailable")?;
            let oid = read_git(root, &["rev-parse", "--verify", &reference])?;
            summary.push_str(&format!(
                "Commit {} and reachable history, including snapshot notes.\n{}\n",
                item.commit,
                item.dependencies.join("\n")
            ));
            let mut reader = Batch::new(root)?;
            for f in tree(root, &item.commit, false)? {
                let name = f.path.to_lowercase();
                if name.contains(".env")
                    || name.contains("credential")
                    || name.ends_with(".key")
                    || name.ends_with(".pem")
                    || f.size > 50 * 1024 * 1024
                    || f.mode == "160000"
                {
                    summary.push_str(&format!("Review {}\n", f.path))
                }
                if f.size < 1024
                    && f.mode.starts_with("100")
                    && pointer(&reader.read(&f.oid, 1024)?).is_some()
                {
                    summary.push_str(&format!(
                        "LFS content requires separate transfer: {}\n",
                        f.path
                    ))
                }
            }
            oid.trim().to_owned()
        }
        "fetch" => git::cli(root, &["ls-remote", "--refs", "--", &remote, &reference])?
            .lines()
            .filter_map(|l| l.split_once('\t'))
            .find(|(_, r)| *r == reference)
            .map(|(id, _)| id.to_owned())
            .ok_or("Remote tag not found")?,
        _ => return Err("Unsupported synchronization".into()),
    };
    if !object.bytes().all(|c| c.is_ascii_hexdigit()) || ![40, 64].contains(&object.len()) {
        return Err("Invalid tag object".into());
    }
    summary.push_str(&object);
    let Some(approved) = approval else {
        return Ok(summary);
    };
    if approved != summary {
        return Err("Remote or tag changed. Review again.".into());
    }
    let spec = format!("{object}:{reference}");
    if operation == "push" {
        git::cli(
            root,
            &["-c", "push.followTags=false", "push", "--", &remote, &spec],
        )
    } else {
        git::cli(
            root,
            &[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                &remote,
                &spec,
            ],
        )
    }
}
