use research_studio::{index::Index, workspace as ws};
use std::{fs, time::Instant};

#[test]
#[ignore = "generates a representative synthetic workspace"]
fn index_fifteen_thousand_records() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    ws::create(root, "Index benchmark", "").unwrap();
    for number in 0..10_000 {
        fs::write(
            root.join(format!("knowledge/note-{number}.md")),
            format!("# Record {number}\n\nSynthetic notes for a diffraction benchmark.\n"),
        )
        .unwrap();
    }
    for number in 0..5_000 {
        let id = uuid::Uuid::from_u128(number + 1);
        let paper = root.join(format!("literature/papers/{id}"));
        fs::create_dir(&paper).unwrap();
        let yaml = format!("id: {id}\ntitle: Index benchmark paper {number}\nauthors: []\nyear: 2024\ndoi: ''\ncitation_key: paper_{number:05}\nchecksum: ''\nstatus: Inbox\npage: 1\ntags: []\ncollections: []\nnotes: ''\n");
        fs::write(paper.join("paper.yaml"), yaml).unwrap();
        fs::write(
            paper.join("annotations.json"),
            format!(r#"[{{"text":"Synthetic annotation {number}"}}]"#),
        )
        .unwrap();
    }
    let started = Instant::now();
    assert_eq!(ws::papers(root).unwrap().len(), 5_000);
    eprintln!("Paper metadata read and parse: {:?}", started.elapsed());
    let mut index = Index::new().unwrap();
    let started = Instant::now();
    let count = index.rebuild(root).unwrap();
    assert_eq!(count, 20_002);
    eprintln!("{count} indexed paths: {:?}", started.elapsed());
    let started = Instant::now();
    assert_eq!(index.search("diffraction benchmark").unwrap().len(), 200);
    eprintln!("FTS query with 200 results: {:?}", started.elapsed());
}
