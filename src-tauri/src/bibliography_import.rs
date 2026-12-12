use crate::workspace::{self as ws, error, Paper, Result};
use biblatex::{Bibliography, ChunksExt, RawBibliography};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};
use uuid::Uuid;

const ROOT: &str = "literature/queries";
pub const MAX_BIB_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub struct Query {
    pub id: String,
    pub name: String,
    pub database: String,
    pub expression: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub key: String,
    pub title: String,
    pub result: String,
    pub reason: String,
    pub matched_id: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Counts {
    pub new: usize,
    pub duplicate: usize,
    pub skipped: usize,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub date: String,
    pub filename: String,
    pub sha256: String,
    pub counts: Counts,
    pub rows: Vec<Row>,
    pub complete: bool,
}

#[derive(Serialize, Deserialize)]
struct Journal {
    run: Run,
    papers: Vec<Paper>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub counts: Counts,
    pub rows: Vec<Row>,
    pub signature: String,
    pub already_imported: bool,
    pub resumable: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Batch {
    pub filename: String,
    pub contents: String,
    pub date: String,
}

fn read<T: serde::de::DeserializeOwned>(root: &Path, path: &str) -> Result<(T, String)> {
    let doc = ws::read(root, path)?;
    Ok((
        serde_json::from_str(&doc.text).map_err(error)?,
        doc.revision,
    ))
}

fn encode(value: &impl Serialize) -> Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec_pretty(value).map_err(error)?;
    if bytes.len() >= 16 * 1024 * 1024 {
        return Err("The import is too large. Split the BibTeX into smaller files.".into());
    }
    bytes.push(b'\n');
    Ok(bytes)
}

fn query_dir(id: &str) -> Result<String> {
    let uuid = Uuid::parse_str(id).map_err(error)?;
    if uuid.to_string() != id {
        return Err("Invalid query identifier.".into());
    }
    Ok(format!("{ROOT}/{id}"))
}

pub fn create_query(
    root: &Path,
    name: String,
    database: String,
    expression: String,
) -> Result<Query> {
    let query = Query {
        id: Uuid::new_v4().to_string(),
        name: name.trim().into(),
        database: database.trim().into(),
        expression: expression.trim().into(),
    };
    if query.name.is_empty()
        || query.database.is_empty()
        || query.expression.is_empty()
        || query.name.len() > 240
        || query.database.len() > 120
        || query.expression.len() > 32_768
    {
        return Err(
            "Enter a query name, database and search expression within the form limits.".into(),
        );
    }
    ws::write(
        root,
        &format!("{}/query.json", query_dir(&query.id)?),
        &encode(&query)?,
        None,
    )?;
    Ok(query)
}

pub fn queries(root: &Path) -> Result<Vec<Query>> {
    let dir = ws::resolve(root, ROOT)?;
    if !dir.try_exists().map_err(error)? {
        return Ok(vec![]);
    }
    let mut records = vec![];
    for item in fs::read_dir(dir).map_err(error)? {
        let item = item.map_err(error)?;
        let Ok(id) = item.file_name().into_string() else {
            continue;
        };
        let Ok(dir) = query_dir(&id) else { continue };
        if !item.file_type().map_err(error)?.is_dir() {
            continue;
        }
        let path = format!("{dir}/query.json");
        if ws::resolve(root, &path)?.try_exists().map_err(error)? {
            records.push(read::<Query>(root, &path)?.0);
        }
    }
    records.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    Ok(records)
}

pub fn runs(root: &Path, id: &str) -> Result<Vec<Run>> {
    let dir = query_dir(id)?;
    read::<Query>(root, &format!("{dir}/query.json"))?;
    let path = ws::resolve(root, &format!("{dir}/runs"))?;
    if !path.try_exists().map_err(error)? {
        return Ok(vec![]);
    }
    let mut runs = vec![];
    for item in fs::read_dir(path).map_err(error)? {
        let item = item.map_err(error)?;
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if item.file_type().map_err(error)?.is_file() && name.ends_with(".json") {
            runs.push(read::<Journal>(root, &format!("{dir}/runs/{name}"))?.0.run);
        }
    }
    runs.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
    Ok(runs)
}

fn parse_date(date: &str) -> bool {
    let parts: Vec<_> = date.split('-').collect();
    if parts.len() != 3 || parts.iter().map(|part| part.len()).ne([4, 2, 2]) {
        return false;
    }
    let Ok(parts) = parts
        .iter()
        .map(|part| part.parse::<u32>())
        .collect::<std::result::Result<Vec<_>, _>>()
    else {
        return false;
    };
    let (year, month, day) = (parts[0], parts[1], parts[2]);
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => 0,
    };
    year > 0 && day > 0 && day <= days
}

fn batch_id(batch: &Batch) -> Result<String> {
    if !parse_date(&batch.date)
        || batch.contents.len() > MAX_BIB_BYTES
        || batch.filename.is_empty()
        || batch.filename.len() > 255
        || batch.filename.chars().any(char::is_control)
        || batch.filename.contains(['/', '\\'])
    {
        return Err(
            "Select a UTF-8 BibTeX file up to 4 MiB and enter a valid execution date.".into(),
        );
    }
    Ok(format!(
        "{}-{}",
        batch.date,
        ws::digest(batch.contents.as_bytes())
    ))
}

fn field(entry: &biblatex::Entry, key: &str) -> String {
    entry
        .get(key)
        .map(|chunks| {
            chunks
                .format_verbatim()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

fn normalize_doi(value: &str) -> String {
    let doi = value.trim().to_ascii_lowercase();
    let normalized = doi
        .strip_prefix("https://doi.org/")
        .or_else(|| doi.strip_prefix("http://doi.org/"))
        .or_else(|| doi.strip_prefix("https://dx.doi.org/"))
        .or_else(|| doi.strip_prefix("doi:"))
        .unwrap_or(&doi)
        .trim();
    if normalized.starts_with("10.")
        && normalized.contains('/')
        && !normalized.chars().any(char::is_whitespace)
    {
        normalized.to_owned()
    } else {
        String::new()
    }
}

fn normalized(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn fingerprint(paper: &Paper) -> Option<(String, u16, String)> {
    let title = normalized(&paper.title);
    let author = paper.authors.first()?;
    let surname = normalized(
        author
            .split_once(',')
            .map(|(name, _)| name)
            .unwrap_or_else(|| author.split_whitespace().last().unwrap_or("")),
    );
    if title.len() < 8 || surname.is_empty() {
        return None;
    }
    Some((title, paper.year?, surname))
}

fn plan(root: &Path, query: &Query, batch: &Batch, id: String) -> Result<Journal> {
    let mut raw = RawBibliography::parse(batch.contents.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("Could not parse BibTeX: {e}"))?;
    if raw.entries.len() > 2000 {
        return Err("Import at most 2,000 BibTeX entries per file.".into());
    }
    let keys: Vec<_> = raw.entries.iter().map(|entry| entry.v.key.v).collect();
    let occupied: HashSet<_> = keys.iter().copied().collect();
    let aliases: Vec<_> = keys
        .iter()
        .enumerate()
        .map(|(index, _)| {
            let mut alias = format!("research-studio-import-{index}");
            while occupied.contains(alias.as_str()) {
                alias.push('-');
            }
            alias
        })
        .collect();
    let mut seen = HashSet::new();
    for (index, entry) in raw.entries.iter_mut().enumerate() {
        if !seen.insert(entry.v.key.v) {
            entry.v.key.v = &aliases[index];
        }
    }
    let bib =
        Bibliography::from_raw(raw).map_err(|e| format!("Could not interpret BibTeX: {e}"))?;
    let existing = ws::papers(root)?;
    let mut dois = HashMap::new();
    let mut fingerprints: HashMap<_, Vec<(String, String)>> = HashMap::new();
    for paper in &existing {
        let doi = normalize_doi(&paper.doi);
        if !doi.is_empty() {
            dois.entry(doi.clone()).or_insert_with(|| paper.id.clone());
        }
        if let Some(key) = fingerprint(paper) {
            fingerprints
                .entry(key)
                .or_default()
                .push((doi, paper.id.clone()));
        }
    }
    let mut count = Counts::default();
    let mut rows = vec![];
    let mut papers = vec![];
    for (key, entry) in keys.into_iter().zip(bib.iter()) {
        let title = field(entry, "title");
        let mut row = Row {
            key: key.into(),
            title: title.clone(),
            result: "new".into(),
            reason: String::new(),
            matched_id: None,
        };
        if title.is_empty() || matches!(entry.entry_type, biblatex::EntryType::XData) {
            count.skipped += 1;
            row.result = "skipped".into();
            row.reason = "Missing article title or auxiliary entry".into();
        } else {
            let authors = entry
                .author()
                .unwrap_or_default()
                .into_iter()
                .map(|person| person.to_string())
                .collect();
            let mut paper = ws::new_paper(title, authors, normalize_doi(&field(entry, "doi")));
            paper.year = field(entry, "year")
                .parse()
                .ok()
                .or_else(|| field(entry, "date").get(..4)?.parse().ok());
            let fp = fingerprint(&paper);
            let exact = if paper.doi.is_empty() {
                None
            } else {
                dois.get(&paper.doi).cloned()
            };
            let matching = fp
                .as_ref()
                .and_then(|fp| fingerprints.get(fp))
                .and_then(|items| {
                    let mut available = items
                        .iter()
                        .filter(|(doi, _)| doi.is_empty() || paper.doi.is_empty());
                    let (_, id) = available.next()?;
                    available.next().is_none().then(|| id.clone())
                });
            if let Some(found) = exact.as_ref().or(matching.as_ref()) {
                count.duplicate += 1;
                row.result = "duplicate".into();
                row.matched_id = Some(found.clone());
                row.reason = if exact.is_some() {
                    "Matching DOI".into()
                } else {
                    "Matching title, year and first author".into()
                };
                if found.starts_with('#') {
                    row.reason.push_str(" within this file");
                }
            } else {
                paper.bibliographic.venue = ["journaltitle", "journal", "booktitle"]
                    .iter()
                    .map(|key| field(entry, key))
                    .find(|value| !value.is_empty())
                    .unwrap_or_default();
                paper.bibliographic.publisher = field(entry, "publisher");
                paper.bibliographic.volume = field(entry, "volume");
                paper.bibliographic.issue = field(entry, "number");
                paper.bibliographic.pages = field(entry, "pages");
                paper.bibliographic.url = field(entry, "url");
                paper.bibliographic.abstract_text = field(entry, "abstract");
                paper.bibliographic.publication_date = field(entry, "date");
                paper.bibliographic.publication_type = match entry.entry_type {
                    biblatex::EntryType::Article => "journal-article",
                    biblatex::EntryType::InProceedings => "proceedings-article",
                    biblatex::EntryType::Book => "book",
                    _ => "",
                }
                .into();
                paper.bibliographic.keywords = field(entry, "keywords")
                    .split(',')
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned)
                    .collect();
                paper.bibliographic.source = format!("BibTeX · {}", query.database);
                // Planned IDs are assigned only when the import is committed.
                let index = format!("#{}", papers.len());
                if !paper.doi.is_empty() {
                    dois.insert(paper.doi.clone(), index.clone());
                }
                if let Some(fp) = fp {
                    fingerprints
                        .entry(fp)
                        .or_default()
                        .push((paper.doi.clone(), index));
                }
                count.new += 1;
                papers.push(paper);
            }
        }
        rows.push(row);
    }
    Ok(Journal {
        run: Run {
            id,
            date: batch.date.clone(),
            filename: batch.filename.clone(),
            sha256: ws::digest(batch.contents.as_bytes()),
            counts: count,
            rows,
            complete: false,
        },
        papers,
    })
}

fn signature(run: &Run) -> Result<String> {
    Ok(ws::digest(&encode(&(&run.id, &run.rows))?))
}

pub fn preview(root: &Path, id: &str, batch: &Batch) -> Result<Preview> {
    let dir = query_dir(id)?;
    let (query, _) = read::<Query>(root, &format!("{dir}/query.json"))?;
    let key = batch_id(batch)?;
    let path = format!("{dir}/runs/{key}.json");
    let prior = ws::resolve(root, &path)?.try_exists().map_err(error)?;
    let record = if prior {
        read::<Journal>(root, &path)?.0
    } else {
        plan(root, &query, batch, key)?
    };
    Ok(Preview {
        signature: signature(&record.run)?,
        counts: record.run.counts,
        rows: record.run.rows,
        already_imported: record.run.complete,
        resumable: prior && !record.run.complete,
    })
}

pub fn commit(root: &Path, id: &str, batch: &Batch, expected: &str) -> Result<Run> {
    let dir = query_dir(id)?;
    let (query, _) = read::<Query>(root, &format!("{dir}/query.json"))?;
    let key = batch_id(batch)?;
    let path = format!("{dir}/runs/{key}.json");
    let _lock = ws::lock(root)?;
    let (mut record, revision) = if ws::resolve(root, &path)?.try_exists().map_err(error)? {
        read::<Journal>(root, &path)?
    } else {
        let record = plan(root, &query, batch, key)?;
        if signature(&record.run)? != expected {
            return Err("The library changed. Preview this import again.".into());
        }
        let revision = ws::write_locked(root, &path, &encode(&record)?, None)?;
        (record, revision)
    };
    if record.run.complete {
        return Ok(record.run);
    }
    if signature(&record.run)? != expected {
        return Err("The import changed. Preview this import again.".into());
    }
    if record
        .run
        .rows
        .iter()
        .filter(|row| row.result == "new")
        .count()
        != record.papers.len()
    {
        return Err("The pending import journal is invalid.".into());
    }
    for paper in &record.papers {
        let id = Uuid::parse_str(&paper.id).map_err(error)?;
        let target = format!("literature/papers/{id}/paper.yaml");
        if !ws::resolve(root, &target)?.try_exists().map_err(error)? {
            ws::write_locked(
                root,
                &target,
                serde_yaml::to_string(paper).map_err(error)?.as_bytes(),
                None,
            )?;
        }
    }
    let mut next = 0;
    for row in &mut record.run.rows {
        if row.result == "new" {
            row.matched_id = Some(record.papers[next].id.clone());
            next += 1;
        } else if let Some(index) = row
            .matched_id
            .as_deref()
            .and_then(|value| value.strip_prefix('#'))
            .and_then(|value| value.parse::<usize>().ok())
        {
            row.matched_id = record.papers.get(index).map(|paper| paper.id.clone());
        }
    }
    record.papers.clear();
    record.run.complete = true;
    ws::write_locked(root, &path, &encode(&record)?, Some(&revision))?;
    Ok(record.run)
}
