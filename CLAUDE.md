# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

This is primarily a data repository (no build system) for a Khanty-language
corpus/annotation project. Khanty is an endangered Uralic language spoken in the
Khanty-Mansi Autonomous Okrug (Western Siberia, Russia); all source text is Cyrillic
Khanty scraped from the news site **khanty-yasang.ru**. There are two small
pipeline scripts and a browser-based QA tool, otherwise work here is reading,
extending, or cross-checking the data files:
- `scripts/build_annotator_review.py` turns the per-article analysis JSON into an
  annotator-facing QA spreadsheet (see below).
- `scripts/build_browser_data.py` flattens that spreadsheet into `docs/data.json`
  for a static browser-based annotation-review tool published via GitHub Pages
  from `docs/` (`index.html`/`app.js`/`style.css`). `instructions_browser.txt`
  (Hungarian) was the original spec for this tool, but its "edit the tag/gloss
  directly" review model has since been superseded — the tool now evaluates
  tokens the same way `annotator_review.xlsx` does (Igen/Nem/Részben + comment,
  see below), and lets an annotator submit a reviewed article as a GitHub pull
  request straight from the page.

## Commands

- Regenerate the annotator review workbook after adding/editing any
  `khanty_yasang_*_gemini_translit_analysed.json` file:
  ```
  python3 scripts/build_annotator_review.py
  ```
  Writes `annotator_review.xlsx` in the repo root (one sheet per article). It's
  generated output, not hand-edited — just re-run the script instead of patching it
  directly. The script is stdlib-only (no `pip`/`openpyxl` available in this
  environment); it reads and writes XLSX via raw OOXML/`zipfile`.

- Regenerate the browser QA tool's data after the workbook above changes (or after
  splitting/renaming copies of it per annotator, e.g. `annotator_review_0.xlsx`,
  `_1`, `_2`):
  ```
  python3 scripts/build_browser_data.py
  ```
  Reads every `annotator_review*.xlsx` in the repo root and writes
  `docs/data.json`, the data file the GitHub Pages app at `docs/` fetches. Run
  this after `build_annotator_review.py` whenever articles change, since
  `docs/data.json` is also generated output. Same stdlib-only OOXML/`zipfile`
  approach as `build_annotator_review.py`.

## Files and their formats

- `khanty_yasang_*_gemini_translit_analysed.json` — one article per file. Each is a
  flat JSON object:
  - `title`, `url`, `date` (`D.M.YYYY`) — source metadata from khanty-yasang.ru.
  - `text` — original Cyrillic Khanty article text.
  - `transliterated` — the same text transliterated into Latin phonetic script
    (produced via Gemini; filenames carry the `gemini_translit` tag for this reason).
  - `summary` — an English summary of the article.
  - `analysed_text` — the transliterated text with inline NER annotation using
    bracket tags `[LOC]...[/LOC]`, `[ORG]...[/ORG]`, `[PER]...[/PER]`, `[CULT]...[/CULT]`
    immediately followed by a bracketed gloss in square brackets explaining the
    entity, e.g. `[ORG] duma mirχɔt [/ORG][The legislative assembly/parliament of
    the Khanty-Mansi Autonomous Okrug.]`.
  - Filename pattern: `khanty_yasang_<rovat>_<id(s)>_gemini_translit_analysed.json`,
    where `<rovat>` is the site section (e.g. `politika` = politics, `rovat` = a
    generic section listing) and `<id(s)>` are one or two numeric identifiers from
    the source site/URL.

- `annotator_review.xlsx` — **generated**, not hand-written. Output of
  `scripts/build_annotator_review.py`: one sheet per article, one row per token,
  columns `idx, cirill, translit, ner_tag, ner_gloss, ner_ok, ner_cat_ok, ner_gloss_ok, comment`. `ner_tag` is BIO-encoded (`B-ORG`/`I-ORG`/
  `O`/…) with the gloss attached only to each entity's first token.
  `ner_ok` and `ner_cat_ok` have both two options: "IGEN" and "NEM"
  `ner_gloss_ok` has three options: "IGEN", "RÉSZBEN", "NEM".
  `comment` is left blank for annotators to fill in

- `docs/data.json` — **generated**, not hand-written. Output of
  `scripts/build_browser_data.py`: `{"articles": [{"name", "tokens": [...]}]}`,
  one entry per `annotator_review*.xlsx` sheet with each token's
  `idx, cirill, translit, ner_tag, ner_gloss` (the machine suggestion only — the
  annotator-input columns are reviewed in the browser tool instead of the xlsx).

- `docs/index.html`, `docs/app.js`, `docs/style.css` — the static browser-based
  annotation-review tool published via GitHub Pages (served directly from
  `docs/`, no build step). Loads `docs/data.json` and shows one read-only row per
  token (`ner_tag`/`ner_gloss` as suggested); the annotator evaluates each one
  with the same fields as `annotator_review.xlsx` — a combined tag-correctness
  select (`ner_ok`, written to both `ner_ok`/`ner_cat_ok`), a gloss-correctness
  select (`ner_gloss_ok`), and a free-text `comment` box. Evaluations persist
  across sessions in `localStorage` (key `hanti_annotation_state_v2` in
  `docs/app.js`); per-article and global progress bars track
  done/partial/untouched tokens (done = both selects answered); JSON/TSV export
  emits the full xlsx column set.
  - **Submitting to GitHub**: the "Küldés PR-ként" button in `docs/app.js`
    (`submitArticleToGitHub`) uses the GitHub REST API directly from the browser
    to create a branch, commit the current article's evaluated rows to
    `docs/reviews/<article>.json`, and open a pull request against `main` on
    `sarossyb/hanti_check`. This requires a GitHub personal access token, which
    each annotator pastes into the "GitHub beállítások" panel; it's stored only
    in that browser's `localStorage` (`hanti_gh_pat_v1`) and sent only to
    `api.github.com` — there is no server to hold a shared credential. Token
    should be a fine-grained PAT scoped to just this repo with Contents + Pull
    requests read/write.
  - `docs/reviews/<article>.json` files are **generated by submission**, not
    hand-written — each is one PR's worth of reviewed rows for one article, in
    the same column shape as `annotator_review.xlsx`. They accumulate per
    submission (new branch/PR each time, not reconciled against prior
    submissions) until someone merges them and folds the results back into the
    source data.

## Working with these files

- `.xlsx` is OOXML zip containers — if Python packages like
  `openpyxl`/`python-docx` aren't installed and can't be installed (no `pip`/`pip3`
  in this environment as of writing), inspect them directly by unzipping and parsing
  the XML, e.g.:
  ```
  unzip -o file.xlsx -d /tmp/extract   # text is in xl/sharedStrings.xml + xl/worksheets/sheet1.xml
  unzip -o file.docx -d /tmp/extract   # text is in word/document.xml, inside <w:t> tags
  ```
- When adding new analysed articles, follow the existing JSON schema and filename
  convention exactly so the files stay consistent with one another, then re-run
  `scripts/build_annotator_review.py`.