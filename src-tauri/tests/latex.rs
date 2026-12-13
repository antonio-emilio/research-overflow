use research_studio::latex::*;
use serde_json::json;
use std::{fs, io::Write, path::Path};
const TEX: &str = r"\documentclass[conference]{IEEEtran}
\usepackage{amsmath,graphicx,booktabs,pgfplots,algorithm,algpseudocode}
\pgfplotsset{compat=1.18}
\title{Scientific study}
\author{Author}
\begin{document}
\maketitle
\input{sections/intro}
\begin{equation}x=\frac{1}{2}\end{equation}
\begin{algorithm}\caption{Test}\begin{algorithmic}\State Compute $x$\end{algorithmic}\end{algorithm}
\begin{table}\caption{Data}\begin{tabular}{lr}\toprule A & B \\ \midrule x & 2 \\ \bottomrule\end{tabular}\end{table}
\begin{figure}\begin{tikzpicture}\begin{axis}[width=5cm]\addplot coordinates {(1,1)(2,3)};\end{axis}\end{tikzpicture}\caption{Performance}\label{fig:data}\end{figure}
See Fig.~\ref{fig:data}. \cite{study}
\bibliographystyle{plain}
\bibliography{references}
\end{document}";
#[test]
fn imports_and_checks_revisions() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let id = create(root, "Article", "Journal", TEX, None).unwrap();
    let rev = read(root, &id, "main.tex").unwrap().revision;
    assert!(save(root, &id, "../other.tex", "", None).is_err());
    assert!(save(root, &id, "main.tex", "changed", Some("stale")).is_err());
    assert_eq!(read(root, &id, "main.tex").unwrap().revision, rev);
    let path = root.join("source.zip");
    export(root, &id, "", "source", &path).unwrap();
    let other = create(root, "Copy", "Import", "", Some(&path)).unwrap();
    assert_eq!(read(root, &other, "main.tex").unwrap().text, TEX);
    let links = root.join("link.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&links).unwrap());
    zip.add_symlink(
        "main.tex",
        "../../outside",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.finish().unwrap();
    assert!(create(root, "Symlink", "ZIP", "", Some(&links)).is_err());
    for p in [
        "../escape.tex",
        "/main.tex",
        "nested/../main.tex",
        "D:/main.tex",
        ".git/config",
    ] {
        let bad = root.join("bad.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&bad).unwrap());
        zip.start_file(p, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"bad").unwrap();
        zip.finish().unwrap();
        assert!(create(root, "Unsafe", "ZIP", "", Some(&bad)).is_err());
    }
}
#[test]
#[ignore = "needs Linux namespaces and a working TeX distribution"]
fn real_manuscript() {
    let env = std::env::var("RS_TEX").unwrap_or("/usr".into());
    let runtime = Path::new(&env);
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    eprintln!("{}", detect(runtime).unwrap());
    let id = create(root, "Article", "IEEE", TEX, None).unwrap();
    save(
        root,
        &id,
        "sections/intro.tex",
        "\\section{Introduction}\nAn important scientific result.",
        None,
    )
    .unwrap();
    save(
        root,
        &id,
        "references.bib",
        "@article{study,author={A. Researcher},title={Prior study},journal={Journal},year={2025}}",
        None,
    )
    .unwrap();
    let req = json!({"main":"main.tex"});
    let res = compile(root, &id, runtime, &req).unwrap();
    let log = res["log"].as_str().unwrap();
    assert_eq!(
        res["ok"],
        true,
        "{}",
        &log[log.len().saturating_sub(2500)..]
    );
    eprintln!("Build {} ms", res["duration"]);
    let token = res["manifest"]["token"].as_str().unwrap();
    let forward = sync(
        root,
        &id,
        token,
        &json!({"file":"sections/intro.tex","line":2}),
    )
    .unwrap();
    eprintln!("{forward}");
    assert!(forward.contains("Page:1"));
    let extract = |key: &str| {
        forward
            .lines()
            .find_map(|s| s.strip_prefix(key))
            .unwrap()
            .parse::<f64>()
            .unwrap()
    };
    let back = sync(
        root,
        &id,
        token,
        &json!({"page":1,"x":extract("x:"),"y":extract("y:")}),
    )
    .unwrap();
    eprintln!("{back}");
    assert!(back.contains("intro.tex"));
    let saved = preserve(root, &id, token).unwrap();
    assert!(root.join(saved).join("submission.pdf").exists());
    export(root, &id, token, "submission", &root.join("package.zip")).unwrap();
    // A clean independent build of this known test fixture, outside the app.
    let zip = root.join("overleaf.zip");
    export(root, &id, token, "source", &zip).unwrap();
    let independent = root.join("unpacked");
    zip::ZipArchive::new(fs::File::open(zip).unwrap())
        .unwrap()
        .extract(&independent)
        .unwrap();
    for (tool, args) in [
        (
            "pdflatex",
            vec!["-no-shell-escape", "-halt-on-error", "main.tex"],
        ),
        ("bibtex", vec!["main.aux"]),
        (
            "pdflatex",
            vec!["-no-shell-escape", "-halt-on-error", "main.tex"],
        ),
        (
            "pdflatex",
            vec!["-no-shell-escape", "-halt-on-error", "main.tex"],
        ),
    ] {
        let mut cmd = std::process::Command::new(runtime.join("bin").join(tool));
        if runtime.join("texmf-dist").exists() {
            let tree = runtime.join("texmf-dist");
            cmd.env("TEXMFCNF", tree.join("web2c"))
                .env("TEXMFROOT", runtime)
                .env("TEXMF", &tree)
                .env("TEXMFDBS", &tree)
                .env("LD_LIBRARY_PATH", runtime.join("lib"));
        }
        let output = cmd.current_dir(&independent).args(args).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stdout)
        );
    }
    assert!(independent.join("main.pdf").is_file());
    let bad = save(
        root,
        &id,
        "broken.tex",
        "\\documentclass{article}\\begin{document}\\invalidmacro\\end{document}",
        None,
    )
    .unwrap();
    assert!(export(root, &id, token, "submission", &root.join("stale.zip")).is_err());
    assert_eq!(
        compile(root, &id, runtime, &json!({"main":"broken.tex"})).unwrap()["ok"],
        false
    );
    assert!(pdf(root, &id, token).unwrap().starts_with(b"%PDF"));
    save(
        root,
        &id,
        "broken.tex",
        r"\documentclass{article}\begin{document}\input{/etc/passwd}\end{document}",
        Some(&bad),
    )
    .unwrap();
    assert_eq!(
        compile(root, &id, runtime, &json!({"main":"broken.tex"})).unwrap()["ok"],
        false
    );

    save(
        root,
        &id,
        "loop.tex",
        r"\documentclass{article}\begin{document}\loop\iftrue\repeat\end{document}",
        None,
    )
    .unwrap();
    let cancel_thread = std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(600));
        cancel()
    });
    assert!(compile(root, &id, runtime, &json!({"main":"loop.tex"}))
        .unwrap_err()
        .contains("cancelled"));
    cancel_thread.join().unwrap();
    assert!(
        compile(root, &id, runtime, &json!({"main":"loop.tex","timeout":5}))
            .unwrap_err()
            .contains("timed out")
    );
    assert!(pdf(root, &id, token).is_ok());
}
#[test]
#[ignore = "requires an isolated TeX Live installation"]
fn long_thesis() {
    let env = std::env::var("RS_TEX").unwrap_or("/usr".into());
    let runtime = Path::new(&env);
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut tex = String::from("\\documentclass{report}\n\\usepackage{tikz}\n\\begin{document}\n");
    for i in 0..300 {
        tex.push_str(&format!("\\section{{Research question {i}}}\n\\begin{{tikzpicture}}\\draw (0,0) -- (1,1);\\end{{tikzpicture}}\\par\n"));
        for n in i * 14..(i + 1) * 14 {
            tex.push_str(&format!("A scientific result \\cite{{item{n}}}. "));
        }
        tex.push_str("\\newpage\n");
    }
    tex.push_str("\\bibliographystyle{plain}\n\\bibliography{results}\n\\end{document}\n");
    let id = create(root, "Thesis", "Report", &tex, None).unwrap();
    let bib = (0..4200)
        .map(|i| {
            format!(
                "@misc{{item{i},title={{A result {i}}},author={{Scientist, Ada}},year={{2025}}}}\n"
            )
        })
        .collect::<String>();
    save(root, &id, "results.bib", &bib, None).unwrap();
    let res = compile(
        root,
        &id,
        runtime,
        &json!({"main":"main.tex","timeout":180}),
    )
    .unwrap();
    let log = res["log"].as_str().unwrap();
    eprintln!(
        "Thesis {} ms, {}",
        res["duration"],
        log.lines()
            .rev()
            .find(|s| s.contains("Output written"))
            .unwrap_or("failed")
    );
    assert_eq!(
        res["ok"],
        true,
        "{}",
        &log[log.len().saturating_sub(1200)..]
    );
    assert!(log.contains("[300]"));
}

#[cfg(windows)]
#[test]
#[ignore = "runs with a provisioned Windows TeX runtime"]
fn windows_isolated_pdf() {
    let env = std::env::var("RS_TEX").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let src = r"\documentclass{article}
\begin{document}
\ifnum\pdfshellescape=0 Isolated\else\errmessage{Shell enabled}\fi
\input{parts/content}
\end{document}";
    let id = create(root, "Windows test", "Article", src, None).unwrap();
    save(
        root,
        &id,
        "parts/content.tex",
        "Hello from a nested file.",
        None,
    )
    .unwrap();
    let res = compile(
        root,
        &id,
        Path::new(&env),
        &json!({"main":"main.tex","draft":true}),
    )
    .unwrap();
    assert_eq!(res["ok"], true, "{}", res["log"]);
    let bytes = pdf(root, &id, res["manifest"]["token"].as_str().unwrap()).unwrap();
    assert!(bytes.starts_with(b"%PDF-"));
    assert!(!root
        .join(format!("publications/{id}/manuscript/main.pdf"))
        .exists());
}
