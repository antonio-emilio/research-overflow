use crate::workspace::{entries, read, write, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const STATUSES: &[&str] = &["Todo", "Doing", "Blocked", "Done"];

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Task {
    pub path: String,
    pub title: String,
    pub status: String,
    pub priority: String,
    pub due: Option<String>,
    pub kind: String,
    pub revision: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Meeting {
    pub path: String,
    pub title: String,
    pub date: Option<String>,
    created: Option<String>,
}

fn frontmatter(text: &str) -> Option<(usize, usize, &'static str)> {
    let newline = if text.starts_with("---\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let first = text.strip_prefix("---")?.strip_prefix(newline)?;
    let offset = text.len() - first.len();
    let mut end = offset;
    for line in first.split_inclusive(newline) {
        if line.strip_suffix(newline).unwrap_or(line) == "---" {
            return Some((offset, end, newline));
        }
        end += line.len();
    }
    None
}

pub fn list(root: &Path) -> Result<Vec<Task>> {
    entries(root)?
        .into_iter()
        .filter(|entry| entry.path.starts_with("tasks/") && entry.path.ends_with(".md"))
        .map(|entry| {
            let doc = read(root, &entry.path)?;
            let mut task: Task = frontmatter(&doc.text)
                .and_then(|(start, end, _)| serde_yaml::from_str(&doc.text[start..end]).ok())
                .unwrap_or_default();
            if task.title.is_empty() {
                task.title = file_title(&entry.path);
            }
            task.path = entry.path;
            task.revision = doc.revision;
            Ok(task)
        })
        .collect()
}

fn file_title(path: &str) -> String {
    path.rsplit('/')
        .next()
        .unwrap_or(path)
        .trim_end_matches(".md")
        .to_owned()
}

pub fn list_meetings(root: &Path) -> Result<Vec<Meeting>> {
    entries(root)?
        .into_iter()
        .filter(|entry| entry.path.starts_with("journal/meetings/") && entry.path.ends_with(".md"))
        .map(|entry| {
            let doc = read(root, &entry.path)?;
            let mut meeting: Meeting = frontmatter(&doc.text)
                .and_then(|(start, end, _)| serde_yaml::from_str(&doc.text[start..end]).ok())
                .unwrap_or_default();
            if meeting.title.is_empty() {
                meeting.title = file_title(&entry.path);
            }
            meeting.date = meeting.date.or(meeting.created.take());
            meeting.path = entry.path;
            Ok(meeting)
        })
        .collect()
}

pub fn schedule(text: &str, date: &str, kind: &str) -> Result<String> {
    let (mut fields, body, newline) = if let Some((start, end, newline)) = frontmatter(text) {
        let yaml = &text[start..end];
        let fields = if yaml.trim().is_empty() {
            serde_yaml::Mapping::new()
        } else {
            serde_yaml::from_str(yaml).map_err(crate::workspace::error)?
        };
        let body = text[end + 3..].strip_prefix(newline).unwrap_or("");
        (fields, body, newline)
    } else {
        (serde_yaml::Mapping::new(), text, "\n")
    };
    let key = if kind == "meeting" { "date" } else { "due" };
    fields.insert(key.into(), date.into());
    if kind != "meeting" {
        fields.insert("kind".into(), kind.into());
        fields.entry("status".into()).or_insert("Todo".into());
    }
    let yaml = serde_yaml::to_string(&fields)
        .map_err(crate::workspace::error)?
        .replace('\n', newline);
    Ok(format!("---{newline}{yaml}---{newline}{body}"))
}

pub fn set_status(root: &Path, path: &str, status: &str, revision: &str) -> Result<()> {
    if !path.starts_with("tasks/") || !path.ends_with(".md") || !STATUSES.contains(&status) {
        return Err("Invalid task path or status.".into());
    }
    let doc = read(root, path)?;
    if revision != doc.revision {
        return Err("The task changed on disk. Refresh the board.".into());
    }
    let (start, end, newline) =
        frontmatter(&doc.text).ok_or("This task needs YAML frontmatter.")?;
    let yaml = &doc.text[start..end];
    let parsed: Task = serde_yaml::from_str(yaml).map_err(crate::workspace::error)?;
    if parsed.status == status {
        return Ok(());
    }
    let mut lines: Vec<_> = yaml.split_inclusive(newline).collect();
    let replacement = format!("status: {status}{newline}");
    if let Some(index) = lines.iter().position(|line| line.starts_with("status:")) {
        lines[index] = &replacement;
    } else if parsed.status.is_empty() {
        lines.push(&replacement);
    } else {
        return Err("Edit the task status in its YAML frontmatter.".into());
    }
    let updated = doc.text[..start].to_owned() + &lines.concat() + &doc.text[end..];
    write(root, path, updated.as_bytes(), Some(revision))?;
    Ok(())
}
