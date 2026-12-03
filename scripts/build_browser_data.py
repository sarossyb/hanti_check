#!/usr/bin/env python3
"""Extract token data from all annotator_review*.xlsx files into webapp/data.json.

Reads every sheet (one per article) of every annotator_review*.xlsx workbook in
the repo root and flattens the idx/cirill/translit/ner_tag/ner_gloss columns
(the machine-suggested annotation) into a single JSON file the browser QA tool
(webapp/) can fetch directly, without needing a server-side xlsx parser.

Stdlib only, same approach as build_annotator_review.py: unzip the OOXML
container and read the worksheet XML with xml.etree.
"""
import glob
import json
import re
import zipfile
from xml.etree import ElementTree

REPO_ROOT = __file__.rsplit("/scripts/", 1)[0]
XLSX_GLOB = f"{REPO_ROOT}/annotator_review*.xlsx"
OUTPUT_PATH = f"{REPO_ROOT}/webapp/data.json"

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
COLS = ["idx", "cirill", "translit", "ner_tag", "ner_gloss"]


def col_index(cell_ref):
    """'C123' -> 2 (0-indexed column)."""
    letters = re.match(r"[A-Z]+", cell_ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - ord("A") + 1)
    return n - 1


def cell_text(c_elem):
    is_elem = c_elem.find(f"{NS}is")
    if is_elem is None:
        return ""
    t_elem = is_elem.find(f"{NS}t")
    return t_elem.text or "" if t_elem is not None else ""


def read_sheet_rows(sheet_xml_bytes):
    root = ElementTree.fromstring(sheet_xml_bytes)
    sheet_data = root.find(f"{NS}sheetData")
    rows = []
    for row_elem in sheet_data.findall(f"{NS}row"):
        row = ["" for _ in COLS]
        for c_elem in row_elem.findall(f"{NS}c"):
            idx = col_index(c_elem.get("r"))
            if idx < len(COLS):
                row[idx] = cell_text(c_elem)
        rows.append(row)
    return rows


def read_workbook(path):
    """Yield (sheet_name, tokens) for every sheet in an xlsx file."""
    with zipfile.ZipFile(path) as z:
        workbook_xml = z.read("xl/workbook.xml")
        rels_xml = z.read("xl/_rels/workbook.xml.rels")

        wb_root = ElementTree.fromstring(workbook_xml)
        sheets = [
            (s.get("name"), s.get(f"{{http://schemas.openxmlformats.org/officeDocument/2006/relationships}}id"))
            for s in wb_root.find(f"{NS}sheets").findall(f"{NS}sheet")
        ]

        rels_root = ElementTree.fromstring(rels_xml)
        rel_ns = "{http://schemas.openxmlformats.org/package/2006/relationships}"
        rid_to_target = {
            rel.get("Id"): rel.get("Target") for rel in rels_root.findall(f"{rel_ns}Relationship")
        }

        for name, rid in sheets:
            target = rid_to_target[rid]
            sheet_path = target if target.startswith("xl/") else f"xl/{target}"
            rows = read_sheet_rows(z.read(sheet_path))
            header, *data_rows = rows
            tokens = []
            for r in data_rows:
                if not any(r):
                    continue
                tokens.append(dict(zip(COLS, r)))
            yield name, tokens


def main():
    articles = []
    seen_names = set()
    for path in sorted(glob.glob(XLSX_GLOB)):
        for name, tokens in read_workbook(path):
            if name in seen_names:
                print(f"warning: duplicate sheet name {name!r} in {path}, skipping")
                continue
            seen_names.add(name)
            articles.append({"name": name, "tokens": tokens})

    articles.sort(key=lambda a: a["name"])

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump({"articles": articles}, f, ensure_ascii=False, indent=1)

    print(f"wrote {len(articles)} articles, "
          f"{sum(len(a['tokens']) for a in articles)} tokens -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
