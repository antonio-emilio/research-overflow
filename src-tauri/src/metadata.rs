use crate::workspace::{error, Bibliography, Result};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

#[derive(Serialize)]
pub struct Retrieved {
    title: Option<String>,
    authors: Vec<String>,
    year: Option<u16>,
    doi: String,
    bibliographic: Bibliography,
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn list(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(text)
        .collect()
}

pub fn crossref(input: &str) -> Result<Retrieved> {
    let trimmed = input.trim();
    let doi = trimmed
        .strip_prefix("https://doi.org/")
        .or_else(|| trimmed.strip_prefix("doi:"))
        .unwrap_or(trimmed);
    if doi.len() > 512
        || !doi.starts_with("10.")
        || !doi.contains('/')
        || doi.chars().any(char::is_whitespace)
    {
        return Err("Enter a DOI such as 10.1000/example.".into());
    }
    let encoded: String = doi
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'~') {
                (byte as char).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect();
    let configuration = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .max_redirects(0)
        .build();
    let agent: ureq::Agent = configuration.into();
    let mut response = agent
        .get(format!("https://api.crossref.org/works/{encoded}"))
        .header("User-Agent", "ResearchStudio/0.1")
        .call()
        .map_err(error)?;
    let data: Value = response
        .body_mut()
        .with_config()
        .limit(2 * 1024 * 1024)
        .read_json()
        .map_err(error)?;
    let message = data
        .get("message")
        .ok_or("Crossref returned an invalid response.")?;
    let actual_doi = text(&message["DOI"]).ok_or("Crossref returned no DOI.")?;
    if !actual_doi.eq_ignore_ascii_case(doi) {
        return Err("Crossref returned a different DOI.".into());
    }
    let parts = &message["published"]["date-parts"][0];
    let year = parts[0]
        .as_u64()
        .and_then(|value| u16::try_from(value).ok())
        .filter(|year| *year > 0 && *year <= 9999);
    let publication_date = year.map(|year| {
        format!("{year:04}")
            + &parts
                .as_array()
                .into_iter()
                .flat_map(|parts| parts.iter().skip(1).take(2))
                .filter_map(Value::as_u64)
                .map(|value| format!("-{value:02}"))
                .collect::<String>()
    });
    let authors = message["author"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|person| {
            if let Some(name) = text(&person["name"]) {
                return Some(name);
            }
            let family = text(&person["family"]);
            let given = text(&person["given"]);
            match (family, given) {
                (Some(family), Some(given)) => Some(format!("{family}, {given}")),
                (one, two) => one.or(two),
            }
        })
        .collect();
    Ok(Retrieved {
        title: list(&message["title"]).into_iter().next(),
        authors,
        year,
        doi: actual_doi,
        bibliographic: Bibliography {
            venue: list(&message["container-title"])
                .into_iter()
                .next()
                .unwrap_or_default(),
            publisher: text(&message["publisher"]).unwrap_or_default(),
            volume: text(&message["volume"]).unwrap_or_default(),
            issue: text(&message["issue"]).unwrap_or_default(),
            pages: text(&message["page"]).unwrap_or_default(),
            url: text(&message["URL"]).unwrap_or_default(),
            abstract_text: text(&message["abstract"]).unwrap_or_default(),
            publication_type: text(&message["type"]).unwrap_or_default(),
            publication_date: publication_date.unwrap_or_default(),
            language: text(&message["language"]).unwrap_or_default(),
            keywords: list(&message["subject"]),
            source: String::from("Crossref"),
        },
    })
}

pub fn discover(provider: String, query: String) -> Result<String> {
    use std::{sync::Mutex, time::Instant};
    static NEXT: Mutex<Option<Instant>> = Mutex::new(None);
    if query.trim().is_empty() || query.len() > 1000 || query.chars().any(char::is_control) {
        return Err("Enter a single search expression up to 1000 bytes".into());
    }
    let encoded: String = query
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let url = match provider.as_str() {
        "Crossref" => {
            format!("https://api.crossref.org/works?query.bibliographic={encoded}&rows=20")
        }
        "Title" => format!("https://api.crossref.org/works?query.title={encoded}&rows=20"),
        "Author" => format!("https://api.crossref.org/works?query.author={encoded}&rows=20"),
        "Venue" => {
            format!("https://api.crossref.org/works?query.container-title={encoded}&rows=20")
        }
        "DOI" if query.starts_with("10.") && query.contains('/') => {
            format!("https://api.crossref.org/works/{encoded}")
        }
        "arXiv" => {
            format!("https://export.arxiv.org/api/query?search_query={encoded}&max_results=20")
        }
        _ => return Err("Unsupported discovery provider".into()),
    };
    {
        let mut last = NEXT.lock().map_err(error)?;
        if last.is_some_and(|t| Instant::now() < t) {
            return Err(
                "Please wait before retrying. Searches are spaced by at least four seconds.".into(),
            );
        }
        *last = Some(Instant::now() + Duration::from_secs(4));
    }
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .max_redirects(0)
        .http_status_as_error(false)
        .build();
    let mut response = ureq::Agent::new_with_config(config)
        .get(&url)
        .header("User-Agent", "ResearchStudio/1.0")
        .call()
        .map_err(error)?;
    if !response.status().is_success() {
        let wait = response
            .headers()
            .get("Retry-After")
            .and_then(|x| x.to_str().ok())
            .unwrap_or("later");
        if response.status().as_u16() == 429 || wait != "later" {
            let mut next = NEXT.lock().map_err(error)?;
            let delay = wait.parse::<u64>().unwrap_or(60).max(4);
            *next = Instant::now()
                .checked_add(Duration::from_secs(delay))
                .or(*next);
        }
        return Err(format!("{} · retry {wait}", response.status()));
    }
    response
        .body_mut()
        .with_config()
        .limit(4 * 1024 * 1024)
        .read_to_string()
        .map_err(error)
}
