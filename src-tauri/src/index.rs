use crate::workspace::{entries, error, read, Result};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct Hit {
    pub path: String,
    pub snippet: String,
}

pub struct Index(Connection);

impl Index {
    pub fn new() -> Result<Self> {
        let db = Connection::open_in_memory().map_err(error)?;
        db.execute_batch("CREATE VIRTUAL TABLE files USING fts5(path, body);")
            .map_err(error)?;
        Ok(Self(db))
    }

    pub fn rebuild(&mut self, root: &Path) -> Result<usize> {
        let tx = self.0.transaction().map_err(error)?;
        tx.execute("DELETE FROM files", []).map_err(error)?;
        let mut count = 0;
        {
            let mut insert = tx
                .prepare("INSERT INTO files(path, body) VALUES (?, ?)")
                .map_err(error)?;
            for entry in entries(root)? {
                let body = if entry.size <= 1024 * 1024 {
                    read(root, &entry.path).map(|d| d.text).unwrap_or_default()
                } else {
                    String::new()
                };
                insert.execute(params![entry.path, body]).map_err(error)?;
                count += 1;
            }
        }
        tx.commit().map_err(error)?;
        Ok(count)
    }

    pub fn search(&self, query: &str) -> Result<Vec<Hit>> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let expression = format!("\"{}\"", query.replace('"', "\"\""));
        let mut stmt = self.0.prepare("SELECT path, snippet(files, -1, '', '', ' … ', 20) FROM files WHERE files MATCH ? ORDER BY rank LIMIT 200").map_err(error)?;
        let rows = stmt
            .query_map([expression], |row| {
                Ok(Hit {
                    path: row.get(0)?,
                    snippet: row.get(1)?,
                })
            })
            .map_err(error)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(error)
    }
}
