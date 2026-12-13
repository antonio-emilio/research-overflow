# Follow a finding from a paper to a manuscript

Use a copy of the [demo workspace](../examples/demo-workspace). All authors, papers, observations and decisions in it are fictional. The two shade trials deliberately disagree. The screenshots show a disposable copy as the review progresses.

## Check an argument

Open **Evidence & Reviews → Provenance**. Select the hypothesis *Shaded surfaces are cooler*. Inspect incoming support and contradiction, then select either source and choose **Open source**. The reader checks the attachment checksum. Use **Local graph** to see the relationships, or **Roadmap** to plan work. A support link records a researcher's judgment. It does not certify a claim.

![Evidence in the local Knowledge Graph](screenshots/evidence-graph.png)

![PDF and provenance side by side](screenshots/provenance.png)

Select a passage and choose **Quote as evidence**, or choose **Evidence / extract** beside a saved highlight. The original quotation belongs to the annotation. Put interpretation in the new entity or cell. Choose a relationship and create an entity, or link an existing target. The integrity panel flags absent IDs, changed attachment metadata and claims without direct support. Verify the PDF in the reader before relying on its contents.

## Run a review

Open **Systematic reviews**. In a new workspace, create a review first. Save your protocol and one quality question per line. Add records manually, select a completed library import with **Find BibTeX batches**, or import selected discovery results.

![Screening a fictional report](screenshots/screening.png)

Compare possible duplicates before screening. Title overlap is a suggestion. Check the DOI, authors, venue and full text. Filling missing metadata copies selected empty bibliographic fields and adds a note to the destination. It leaves both papers intact. A duplicate decision affects this review only. Record a replacement screening decision to revise it before full-text assessment.

Choose **Retrieve** to proceed to full text. Supply reasons for exclusions and unavailable reports. After inclusion, give reports from the same study the same study ID. Record quality responses independently of eligibility. Earlier decisions remain in the JSON report.

Open **PRISMA 2020** to inspect and export the flow. Counts use the latest decision per paper and stage. Every linked batch occurrence contributes a record. Repeated paper IDs and confirmed duplicates are counted once as removals. Skipped BibTeX entries with no library ID stay in the import journal and are outside these counts. Each retained library item represents one report. Unresolved decisions stay pending. A distinct study count requires IDs on all included reports.

![Review flow calculated from demo records](screenshots/prisma.png)

The combined flow is an adaptation of the [PRISMA 2020 flow diagram](https://www.prisma-statement.org/prisma-2020-flow-diagram) by Page et al. under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It uses a simplified layout and shows pending decisions. Check source classifications and any update-specific requirements before publication.

## Extract and write

Choose **Open extraction matrix**. Follow a row title to the PDF. From an annotation, select **Extract into matrix**, choose the matrix and destination column, and confirm the source checkbox before saving. A diamond identifies linked cells. Open a cell and choose **Source** to revisit the passage. Check units and conditions before using a numeric mean.

![Extraction matrix](screenshots/matrix.png)

In LaTeX Studio, open **Linked research** and choose **Insert evidence and synthesis**. Insert a claim title, matrix table or review count figure into an open source file. These are static insertions. Review changes and reinsert after updates. Open the linked item in the manuscript references to inspect its evidence. Use the citation tools separately. Commit the workspace and create a research snapshot to preserve this state.

## Discover papers

![Discovery with a fictional offline fixture](screenshots/discovery.png)

Enable online search in **Discovery**. Use Crossref for keywords, a title, author, venue or bare DOI. Use an [arXiv API expression](https://info.arxiv.org/help/api/user-manual.html) such as `all:canopy AND cat:physics.ao-ph` for preprints. [Crossref metadata](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) may omit abstracts, references or citations. Search results are limited to the first 20 per request. Use database exports for exhaustive reviews. New results are relative to the previous saved result set for the same expression and mode.

Only explicit search requests send the expression to the chosen provider. Providers can see network information including IP address. No workspace files are uploaded. Saved searches work offline. Switching away disables new online searches. Requests time out after 20 seconds and are spaced at least four seconds apart. Retry manually after provider errors. If a library import succeeds but the review save fails, recover the batch through **Find BibTeX batches**.

## Workspace files

The optional `science` object in `knowledge/graph.json` uses schema version 1. Older workspaces start empty. It stores entities, reviews, matrices, search histories and audit entries. Edges use the existing graph store. Matrix cell keys combine paper and column IDs with a slash. Review batches preserve repeated IDs. Decisions are chronological entries keyed by paper and stage. Original annotations and PDF checksums remain in the library. Back up the entire workspace before switching versions.

Graph metadata has a 16 MiB limit. Saved results and abstracts consume this budget and may be included in Git history. Check permissions before sharing. CSV and LaTeX exports follow visible matrix filters. JSON retains source IDs. Keep the workspace alongside exports to resolve them.
