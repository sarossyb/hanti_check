# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

This is primarily a data repository (no build system) for a Khanty-language
corpus/annotation project. Khanty is an endangered Uralic language spoken in the
Khanty-Mansi Autonomous Okrug (Western Siberia, Russia); all source text is Cyrillic
Khanty scraped from the news site **khanty-yasang.ru**. The one piece of code,
`scripts/build_annotator_review.py`, turns the per-article analysis JSON into an
annotator-facing QA spreadsheet (see below) — otherwise work here is reading,
extending, or cross-checking the data files.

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