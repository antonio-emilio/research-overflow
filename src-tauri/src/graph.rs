use crate::{
    projects,
    workspace::{self as ws, Result},
};
use serde::Serialize;
use std::{collections::HashMap, path::Path, time::UNIX_EPOCH};

#[derive(Serialize)]
pub struct Change {
    path: String,
    stamp: String,
    modified: u64,
    text: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct Delta {
    changed: Vec<Change>,
    removed: Vec<String>,
    issues: Vec<String>,
}

pub fn scan(root: &Path, local: &Path, mut known: HashMap<String, String>) -> Result<Delta> {
    let mut delta = Delta {
        changed: vec![],
        removed: vec![],
        issues: vec![],
    };
    let mut visit = |base: &Path, path: String, relative: &str, content: bool| -> Result<()> {
        let file = ws::resolve(base, relative)?;
        let meta = file.metadata().map_err(ws::error)?;
        let modified = meta
            .modified()
            .map_err(ws::error)?
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let stamp = format!("{}-{}", modified.as_nanos(), meta.len());
        if known.remove(&path).as_ref() == Some(&stamp) {
            return Ok(());
        }
        let mut change = Change {
            path,
            stamp,
            modified: modified.as_secs(),
            text: None,
            error: None,
        };
        if content {
            match ws::read(base, relative) {
                Ok(doc) => change.text = Some(doc.text),
                Err(err) => change.error = Some(err),
            }
        }
        delta.changed.push(change);
        Ok(())
    };
    for entry in ws::entries(root)? {
        let path = entry.path.as_str();
        if path.starts_with("projects/") && path.split('/').nth(2) == Some("files") {
            continue;
        }
        let lower = path.to_lowercase();
        let content = !path.starts_with("code/")
            && (lower.ends_with(".md")
                || lower.ends_with(".diagram.json")
                || lower.ends_with("/plan.json")
                || lower.ends_with("/manuscript.json")
                || (path.starts_with("publications/") && path.contains("/manuscript/") && lower.ends_with(".tex"))
                || lower.ends_with("/project.yaml")
                || lower.ends_with("/paper.yaml")
                || lower.ends_with("/annotations.json"));
        if !content
            && !path.starts_with("code/")
            && ![
                "assets/",
                "experiments/",
                "datasets/",
                "results/",
                "figures/",
            ]
            .iter()
            .any(|prefix| path.starts_with(prefix))
        {
            continue;
        }
        if let Err(error) = visit(root, path.into(), path, content) {
            delta.issues.push(format!("{path}: {error}"))
        }
    }
    for project in projects::list(root)? {
        let result = projects::source_root(root, local, &project.folder).and_then(|base| {
            for entry in ws::entries(&base)? {
                visit(
                    &base,
                    format!("projects/{}/files/{}", project.folder, entry.path),
                    &entry.path,
                    false,
                )?;
            }
            Ok(())
        });
        if let Err(error) = result {
            delta.issues.push(format!("{}: {error}", project.title))
        }
    }
    delta.removed = known.into_keys().collect();
    Ok(delta)
}
