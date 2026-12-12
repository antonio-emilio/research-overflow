use crate::workspace::{self, error, resolve, Result};
use std::{path::Path, process::Command};

fn cli(root: &Path, args: &[&str]) -> Result<String> {
    let mut command = Command::new("git");
    for (key, _) in std::env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") && key != "GIT_SSH_AUTH_SOCK" {
            command.env_remove(key);
        }
    }
    let output = command
        .current_dir(root)
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "interactive.diffFilter=",
            "-c",
            "protocol.ext.allow=never",
        ])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|cause| {
            if cause.kind() == std::io::ErrorKind::NotFound {
                "Could not launch Git. Install Git and make sure it is available to desktop applications.".into()
            } else { format!("Could not launch Git: {cause}") }
        })?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()
        + &String::from_utf8_lossy(&output.stdout))
}

pub(crate) fn clone_repository(parent: &Path, destination: &str, remote: &str) -> Result<()> {
    if remote.is_empty() || remote.contains(['\r', '\n']) {
        return Err("Enter a Git URL or an absolute repository path.".into());
    }
    if remote.split_once("://").is_some_and(|(scheme, rest)| {
        rest.split('/')
            .next()
            .and_then(|authority| authority.rsplit_once('@'))
            .is_some_and(|(user, _)| scheme != "ssh" || user.contains(':'))
    }) {
        return Err("Use an SSH agent or Git credential helper for authentication.".into());
    }
    cli(parent, &["clone", "--no-local", "--", remote, destination])
        .map_err(|cause| format!("Could not clone the repository: {cause}"))?;
    Ok(())
}

pub fn clone_workspace(
    parent: &Path,
    folder: &str,
    remote: &str,
    initialize_if_missing: bool,
) -> Result<std::path::PathBuf> {
    if folder.is_empty()
        || folder == "."
        || folder == ".."
        || folder.contains(['/', '\\'])
        || folder.starts_with('.')
        || remote.is_empty()
        || remote.contains(['\r', '\n'])
    {
        return Err("Enter a repository and a new workspace folder name.".into());
    }
    let destination = parent.join(folder);
    if destination.symlink_metadata().is_ok() {
        return Err("The destination folder already exists.".into());
    }
    let staging = tempfile::Builder::new()
        .prefix(".researchstudio-clone-")
        .tempdir_in(parent)
        .map_err(error)?;
    clone_repository(staging.path(), "workspace", remote)?;
    let checked = staging.path().join("workspace");
    if workspace::manifest_exists(&checked)? {
        workspace::open(&checked)?;
    } else if initialize_if_missing {
        workspace::create(&checked, folder, "")?;
    } else {
        return Err("The repository has no Research Studio workspace manifest. Select “Set up as a workspace if needed” to clone a regular Git repository.".into());
    }
    if destination.symlink_metadata().is_ok() {
        return Err("The destination folder appeared during cloning.".into());
    }
    std::fs::rename(checked, &destination).map_err(error)?;
    Ok(destination)
}

fn upstream(root: &Path) -> Result<(String, String)> {
    let branch = cli(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let branch = branch.trim_end();
    let remote = cli(
        root,
        &["config", "--get", &format!("branch.{branch}.remote")],
    )
    .map_err(|_| "Configure an upstream remote for this branch in Git.")?;
    let target = cli(
        root,
        &["config", "--get", &format!("branch.{branch}.merge")],
    )
    .map_err(|_| "Configure an upstream branch in Git.")?;
    let (remote, target) = (remote.trim_end(), target.trim_end());
    if remote.is_empty()
        || remote == "."
        || remote.starts_with('-')
        || !target.starts_with("refs/heads/")
    {
        return Err("Configure a remote branch as the upstream.".into());
    }
    cli(root, &["check-ref-format", target])?;
    Ok((remote.into(), target.into()))
}

fn push_preview(root: &Path) -> Result<String> {
    let (remote, target) = upstream(root)?;
    let head = cli(root, &["rev-parse", "--verify", "HEAD"])?;
    let base = cli(root, &["rev-parse", "--verify", "@{upstream}"]).ok();
    let mut args = vec![
        "log",
        "-z",
        "--format=",
        "--name-only",
        "--no-renames",
        "HEAD",
    ];
    let exclusion = base.as_ref().map(|hash| format!("^{}", hash.trim_end()));
    if let Some(exclusion) = &exclusion {
        args.push(exclusion);
    }
    args.push("--");
    let paths = cli(root, &args)?;
    let mut warnings = std::collections::BTreeSet::new();
    for path in paths.split('\0').filter(|path| !path.is_empty()) {
        let name = Path::new(path)
            .file_name()
            .and_then(|part| part.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if name == ".env"
            || name.starts_with(".env.")
            || name.ends_with(".pem")
            || name.ends_with(".key")
            || name.ends_with(".p12")
            || name == "id_rsa"
            || name == "id_ed25519"
            || name.contains("credential")
        {
            warnings.insert(format!("Review potentially sensitive path: {path}"));
        }
    }
    let tree = cli(root, &["ls-tree", "-rlz", "HEAD"])?;
    for line in tree.split('\0') {
        let Some((details, path)) = line.split_once('\t') else {
            continue;
        };
        if details
            .split_whitespace()
            .last()
            .and_then(|size| size.parse::<u64>().ok())
            .is_some_and(|size| size >= 50 * 1024 * 1024)
        {
            warnings.insert(format!("Review file of at least 50 MiB: {path}"));
        }
    }
    let mut summary = format!("Push {} to {remote} · {target}\n", head.trim_end());
    if !warnings.is_empty() {
        summary.push_str(&warnings.into_iter().collect::<Vec<_>>().join("\n"));
        summary.push('\n');
    }
    summary.push_str("Confirm the repository and review any files you are authorized to share.");
    Ok(summary)
}

pub fn run(root: &Path, action: &str, argument: &str) -> Result<String> {
    if action == "init" {
        return cli(root, &["init", "--initial-branch=main"]);
    }
    let top = cli(root, &["rev-parse", "--show-toplevel"])?;
    if Path::new(top.trim_end()).canonicalize().map_err(error)? != root {
        return Err("Initialize a repository at the workspace root.".into());
    }
    match action {
        "status" => cli(
            root,
            &["status", "--short", "--branch", "--untracked-files=all"],
        ),
        "diff" => cli(root, &["diff", "--no-ext-diff", "--no-textconv", "--"]),
        "staged" => cli(
            root,
            &["diff", "--cached", "--no-ext-diff", "--no-textconv", "--"],
        ),
        "history" => cli(root, &["log", "-40", "--graph", "--oneline", "--decorate"]),
        "fetch" => {
            let (remote, _) = upstream(root)?;
            cli(root, &["fetch", "--", &remote])
        }
        "pull" => {
            let (remote, target) = upstream(root)?;
            if !cli(root, &["status", "--porcelain"])?.is_empty() {
                return Err("Commit workspace changes before pulling.".into());
            }
            cli(
                root,
                &["pull", "--ff-only", "--no-rebase", "--", &remote, &target],
            )
        }
        "push-preview" => push_preview(root),
        "push" => {
            if push_preview(root)? != argument {
                return Err("Push details changed. Review them again.".into());
            }
            let (remote, target) = upstream(root)?;
            cli(
                root,
                &[
                    "-c",
                    "push.followTags=false",
                    "push",
                    "--",
                    &remote,
                    &format!("HEAD:{target}"),
                ],
            )
        }
        "stage" => {
            resolve(root, argument)?;
            cli(root, &["--literal-pathspecs", "add", "--", argument])
        }
        "commit" | "commit-all" => {
            if argument.trim().is_empty() {
                return Err("Enter a commit message.".into());
            }
            if action == "commit-all" {
                for item in ignore::WalkBuilder::new(root)
                    .hidden(false)
                    .filter_entry(|entry| {
                        entry.depth() == 0 || entry.file_name() != ".researchstudio-cache"
                    })
                    .build()
                {
                    let item = item.map_err(error)?;
                    if item.depth() > 1 && item.file_name() == ".git" {
                        return Err(format!(
                            "Review the nested repository at {} before committing.",
                            item.path().display()
                        ));
                    }
                }
                if !cli(root, &["ls-files", "--", ".researchstudio-cache/"])?.is_empty() {
                    return Err("Remove tracked cache files from the Git index first.".into());
                }
                cli(
                    root,
                    &[
                        "check-ignore",
                        "--quiet",
                        "--",
                        ".researchstudio-cache/write.lock",
                    ],
                )
                .map_err(|_| "Add /.researchstudio-cache/ to .gitignore before committing.")?;
                cli(root, &["add", "-A", "--", "."])?;
            }
            cli(root, &["commit", "-m", argument])?;
            cli(root, &["rev-parse", "HEAD"])
        }
        _ => Err("Unsupported Git operation.".into()),
    }
}
