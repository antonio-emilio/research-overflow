use crate::workspace::{self as ws, error, Result};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path};

const PATH: &str = ".researchstudio/reading.yaml";

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Color {
    Yellow,
    Purple,
    Green,
    Blue,
    Orange,
    Red,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Preferences {
    pub colors: BTreeMap<String, String>,
    pub folders: Vec<String>,
}

pub fn read(root: &Path) -> Result<(Preferences, Option<String>)> {
    if !ws::resolve(root, PATH)?.try_exists().map_err(error)? {
        return Ok((Preferences::default(), None));
    }
    let doc = ws::read(root, PATH)?;
    Ok((
        serde_yaml::from_str(&doc.text).map_err(error)?,
        Some(doc.revision),
    ))
}

pub fn save(root: &Path, preferences: &Preferences, revision: Option<&str>) -> Result<String> {
    if preferences.colors.iter().any(|(key, value)| {
        !matches!(
            key.as_str(),
            "yellow" | "purple" | "green" | "blue" | "orange" | "red"
        ) || value.trim().is_empty()
            || value.chars().count() > 80
            || value.chars().any(char::is_control)
    }) {
        return Err("Each color label must contain between 1 and 80 characters.".into());
    }
    if preferences.folders.len() > 1000
        || preferences.folders.iter().any(|folder| {
            folder == ":uncategorized"
                || folder.chars().count() > 160
                || folder
                    .chars()
                    .any(|c| c.is_control() || matches!(c, ',' | '\\'))
                || folder.split('/').any(|part| {
                    part.is_empty() || part != part.trim() || matches!(part, "." | "..")
                })
        })
    {
        return Err("Use a folder name such as Hardware/Accelerators. Commas and empty folder names are not supported.".into());
    }
    ws::write(
        root,
        PATH,
        serde_yaml::to_string(preferences)
            .map_err(error)?
            .as_bytes(),
        revision,
    )
}
