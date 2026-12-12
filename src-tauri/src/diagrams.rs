use crate::workspace::{self as ws, error, Document, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shape {
    Box,
    Ellipse,
    Diamond,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Node {
    id: Uuid,
    label: String,
    shape: Shape,
    color: usize,
    x: f64,
    y: f64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Edge {
    from: Uuid,
    to: Uuid,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Diagram {
    pub version: u32,
    pub title: String,
    pub kind: Kind,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Flowchart,
    Mindmap,
}

fn validate(diagram: &Diagram) -> Result<()> {
    if diagram.version != 1
        || diagram.title.trim().is_empty()
        || diagram.title.chars().count() > 120
        || diagram.title.chars().any(char::is_control)
        || diagram.nodes.len() > 300
        || diagram.edges.len() > 1200
    {
        return Err("Invalid diagram title, version or size.".into());
    }
    let mut nodes = HashSet::new();
    if diagram.nodes.iter().any(|node| {
        !nodes.insert(node.id)
            || !(100.0..=1500.0).contains(&node.x)
            || !(50.0..=950.0).contains(&node.y)
            || node.label.chars().count() > 140
            || node.color >= 6
    }) {
        return Err("The diagram contains an invalid shape.".into());
    }
    let mut edges = HashSet::new();
    if diagram.edges.iter().any(|edge| {
        edge.from == edge.to
            || !nodes.contains(&edge.from)
            || !nodes.contains(&edge.to)
            || !edges.insert((edge.from, edge.to))
    }) {
        return Err("The diagram contains an invalid connection.".into());
    }
    Ok(())
}

fn stem(path: &str) -> Result<&str> {
    path.strip_prefix("diagrams/")
        .and_then(|name| name.strip_suffix(".diagram.json"))
        .filter(|name| {
            !name.is_empty()
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        })
        .ok_or_else(|| "Invalid diagram path.".into())
}

pub fn create(root: &Path, title: String, kind: Kind) -> Result<String> {
    let title = title.trim().to_owned();
    let mut name: String = title
        .chars()
        .take(48)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    name = name.trim_matches('-').to_owned();
    if name.is_empty() {
        name = "diagram".into();
    }
    let path = format!(
        "diagrams/{name}-{}.diagram.json",
        &Uuid::new_v4().simple().to_string()[..12]
    );
    let node = Node {
        id: Uuid::new_v4(),
        label: title.clone(),
        shape: Shape::Ellipse,
        color: 1,
        x: 400.0,
        y: 240.0,
    };
    let nodes = match kind {
        Kind::Flowchart => vec![],
        Kind::Mindmap => vec![node],
    };
    save(
        root,
        &path,
        &Diagram {
            version: 1,
            title,
            kind,
            nodes,
            edges: vec![],
        },
        None,
    )?;
    Ok(path)
}

pub fn read(root: &Path, path: &str) -> Result<Document> {
    stem(path)?;
    let document = ws::read(root, path)?;
    let diagram = serde_json::from_str(&document.text).map_err(error)?;
    validate(&diagram)?;
    Ok(document)
}

pub fn save(root: &Path, path: &str, diagram: &Diagram, revision: Option<&str>) -> Result<String> {
    stem(path)?;
    validate(diagram)?;
    let text = serde_json::to_string_pretty(diagram).map_err(error)? + "\n";
    ws::write(root, path, text.as_bytes(), revision)
}

pub fn export_png(root: &Path, path: &str, bytes: &[u8]) -> Result<String> {
    let diagram = stem(path)?;
    read(root, path)?;
    if !(33..=8 * 1024 * 1024).contains(&bytes.len())
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || &bytes[8..16] != b"\0\0\0\rIHDR"
    {
        return Err("Invalid PNG export.".into());
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().map_err(error)?);
    let height = u32::from_be_bytes(bytes[20..24].try_into().map_err(error)?);
    if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) {
        return Err("The PNG dimensions exceed the export limit.".into());
    }
    let target = format!(
        "assets/diagrams/{diagram}-{}.png",
        &Uuid::new_v4().simple().to_string()[..12]
    );
    ws::write(root, &target, bytes, None)?;
    Ok(target)
}

#[derive(Serialize)]
pub struct Summary {
    path: String,
    title: String,
    kind: Option<Kind>,
}

pub fn list(root: &Path) -> Result<Vec<Summary>> {
    let directory = ws::resolve(root, "diagrams")?;
    if !directory.try_exists().map_err(error)? {
        return Ok(vec![]);
    }
    let mut result = Vec::new();
    for item in std::fs::read_dir(directory).map_err(error)? {
        let item = item.map_err(error)?;
        if !item.file_type().map_err(error)?.is_file() {
            continue;
        }
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        let path = format!("diagrams/{name}");
        let Ok(stem) = stem(&path) else { continue };
        let diagram = read(root, &path)
            .ok()
            .and_then(|doc| serde_json::from_str::<Diagram>(&doc.text).ok());
        let summary = match diagram {
            Some(diagram) => Summary {
                path,
                title: diagram.title,
                kind: Some(diagram.kind),
            },
            None => Summary {
                title: stem.to_owned(),
                path,
                kind: None,
            },
        };
        result.push(summary);
    }
    result.sort_by(|a, b| {
        a.title
            .to_lowercase()
            .cmp(&b.title.to_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(result)
}
