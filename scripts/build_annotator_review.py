#!/usr/bin/env python3
"""Build an annotator review workbook from *_gemini_translit_analysed.json files.

Produces annotator_review.xlsx (one sheet per article) with one row per token,
combining transliteration and NER output for human QA of the NER tagging.

Stdlib only: this environment has no pip/openpyxl, so XLSX is written directly
via zipfile + minimal OOXML (inlineStr cells, no shared-strings table needed).
"""
import difflib
import glob
import json
import re
import sys
import zipfile
from xml.sax.saxutils import escape

REPO_ROOT = __file__.rsplit("/scripts/", 1)[0]
JSON_GLOB = f"{REPO_ROOT}/khanty_yasang_*_gemini_translit_analysed.json"
OUTPUT_PATH = f"{REPO_ROOT}/annotator_review.xlsx"

FILENAME_RE = re.compile(r"khanty_yasang_(.+)_gemini_translit_analysed\.json$")
ENTITY_TAG_RE = re.compile(r"\[/?(?:LOC|PER|ORG|CULT)\]")
TOKEN_OR_BRACKET_RE = re.compile(r"\[[^\]]*\]|\S+")

HEADER = [
    "idx", "cirill", "translit", "ner_tag", "ner_gloss",
    "ner_ok", "ner_cat_ok", "ner_gloss_ok", "comment",
]

# Column letters (1-indexed via HEADER order) for the dropdown-validated columns.
DROPDOWN_COLUMNS = {
    "ner_ok": ("IGEN", "NEM"),
    "ner_cat_ok": ("IGEN", "NEM"),
    "ner_gloss_ok": ("IGEN", "RÉSZBEN", "NEM"),
}


def parse_ner_tokens(analysed_text):
    """Walk analysed_text, emitting (word, bio_tag, gloss) for each plain word."""
    result = []
    entity_type = None
    entity_started = False
    pending_gloss_target = None  # index into result to attach the next gloss to

    for piece in TOKEN_OR_BRACKET_RE.finditer(analysed_text):
        tok = piece.group(0)
        if tok.startswith("[") and tok.endswith("]"):
            inner = tok[1:-1]
            if inner in ("LOC", "PER", "ORG", "CULT"):
                entity_type = inner
                entity_started = True
            elif inner in ("/LOC", "/PER", "/ORG", "/CULT"):
                entity_type = None
                entity_started = False
            else:
                # a gloss immediately following a closing tag
                if pending_gloss_target is not None:
                    result[pending_gloss_target][2] = inner
                    pending_gloss_target = None
        else:
            if entity_type is not None:
                bio = ("B-" if entity_started else "I-") + entity_type
                if entity_started:
                    pending_gloss_target = len(result)
                entity_started = False
            else:
                bio = "O"
            result.append([tok, bio, ""])
    return result


def align_tagged_tokens(base_tokens, tagged_tokens, extra_cols):
    """Align (word, *extra) tagged_tokens onto base_tokens via diff; fill gaps
    with ALIGN_ERROR instead of mis-mapping."""
    tagged_words = [t[0] for t in tagged_tokens]
    matcher = difflib.SequenceMatcher(a=base_tokens, b=tagged_words, autojunk=False)
    out = [["ALIGN_ERROR"] * extra_cols for _ in base_tokens]
    for op, a0, a1, b0, b1 in matcher.get_opcodes():
        if op == "equal":
            for offset in range(a1 - a0):
                out[a0 + offset] = list(tagged_tokens[b0 + offset][1:])
    return out


def build_rows(article):
    text_tokens = article["text"].split()
    translit_tokens = article["transliterated"].split()

    ner_tagged = parse_ner_tokens(article.get("analysed_text", ""))
    ner_aligned = align_tagged_tokens(translit_tokens, ner_tagged, extra_cols=2)

    n = min(len(text_tokens), len(translit_tokens))
    rows = []
    for i in range(n):
        cirill = text_tokens[i]
        translit = translit_tokens[i]

        ner_tag, ner_gloss = ner_aligned[i] if i < len(ner_aligned) else ("ALIGN_ERROR", "")

        rows.append([
            str(i + 1), cirill, translit, ner_tag, ner_gloss, "", "", "", "",
        ])
    return rows


# ---- Minimal OOXML writer (inlineStr cells, no shared-strings table) ----

COL_LETTERS = [chr(ord("A") + i) for i in range(len(HEADER))]


def cell_xml(col_letter, row_num, value):
    ref = f"{col_letter}{row_num}"
    if value == "":
        return f'<c r="{ref}"/>'
    return f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{escape(str(value))}</t></is></c>'


def data_validation_xml(col_letter, last_row, options):
    """In-cell dropdown restricting col_letter rows 2..last_row to options."""
    formula = '"' + ",".join(options) + '"'
    sqref = f"{col_letter}2:{col_letter}{last_row}"
    return (
        f'<dataValidation type="list" allowBlank="1" showInputMessage="1" '
        f'showErrorMessage="1" sqref="{sqref}"><formula1>{escape(formula)}'
        f"</formula1></dataValidation>"
    )


def sheet_xml(rows):
    parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>']
    parts.append(
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    )
    parts.append('<sheetViews><sheetView><pane ySplit="1" topLeftCell="A2" '
                  'activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
    parts.append("<sheetData>")

    header_cells = "".join(cell_xml(COL_LETTERS[i], 1, h) for i, h in enumerate(HEADER))
    parts.append(f'<row r="1">{header_cells}</row>')

    for r, row in enumerate(rows, start=2):
        cells = "".join(cell_xml(COL_LETTERS[i], r, v) for i, v in enumerate(row))
        parts.append(f'<row r="{r}">{cells}</row>')

    parts.append("</sheetData>")

    last_row = len(rows) + 1
    validations = [
        data_validation_xml(COL_LETTERS[HEADER.index(col)], last_row, options)
        for col, options in DROPDOWN_COLUMNS.items()
    ]
    parts.append(f'<dataValidations count="{len(validations)}">')
    parts.extend(validations)
    parts.append("</dataValidations>")

    parts.append("</worksheet>")
    return "".join(parts)


def sanitize_sheet_name(name):
    return re.sub(r"[\[\]\*/\\?:]", "_", name)[:31]


def write_workbook(path, sheets):
    """sheets: list of (name, rows)"""
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + "".join(
            f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            for i in range(len(sheets))
        )
        + "</Types>"
    )

    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )

    workbook_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(
            f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>'
            for i in range(len(sheets))
        )
        + "</Relationships>"
    )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        + "".join(
            f'<sheet name="{escape(sanitize_sheet_name(name))}" sheetId="{i + 1}" r:id="rId{i + 1}"/>'
            for i, (name, _rows) in enumerate(sheets)
        )
        + "</sheets></workbook>"
    )

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", root_rels)
        z.writestr("xl/workbook.xml", workbook_xml)
        z.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        for i, (_name, rows) in enumerate(sheets):
            z.writestr(f"xl/worksheets/sheet{i + 1}.xml", sheet_xml(rows))


def main():
    json_paths = sorted(glob.glob(JSON_GLOB))
    if not json_paths:
        print(f"No input JSON files matched {JSON_GLOB}", file=sys.stderr)
        sys.exit(1)

    sheets = []
    for path in json_paths:
        m = FILENAME_RE.search(path)
        short_id = m.group(1) if m else path
        with open(path, encoding="utf-8") as f:
            article = json.load(f)
        rows = build_rows(article)
        sheets.append((short_id, rows))
        print(f"{short_id}: {len(rows)} tokens")

    write_workbook(OUTPUT_PATH, sheets)
    print(f"Wrote {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
