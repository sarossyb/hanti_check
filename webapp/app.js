// Hanti NER annotáció ellenőrző felület.
// Betölti webapp/data.json-t (minden cikk gépi NER-javaslata tokenenként),
// a javításokat localStorage-ban perzisztálja session között, és
// JSON/TSV exportot tesz lehetővé.

const STORAGE_KEY = "hanti_annotation_state_v1";
const TAG_OPTIONS = [
  "O",
  "B-PER", "I-PER",
  "B-LOC", "I-LOC",
  "B-ORG", "I-ORG",
  "B-CULT", "I-CULT",
];

let articles = [];       // from data.json
let state = loadState(); // { "<article>||<idx>": { tag, gloss, reviewed } }
let currentArticle = null;

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch (e) {
    return {};
  }
}

let saveTimer = null;
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, 150);
}

function stateKey(articleName, idx) {
  return `${articleName}||${idx}`;
}

// Resolve the effective (possibly edited) tag/gloss + review status for a token.
function resolveToken(articleName, token) {
  const key = stateKey(articleName, token.idx);
  const s = state[key];
  const tag = s && s.tag != null ? s.tag : token.ner_tag;
  const gloss = s && s.gloss != null ? s.gloss : token.ner_gloss;
  const differs = tag !== token.ner_tag || gloss !== token.ner_gloss;
  let status;
  if (differs) {
    status = "corrected";
  } else if (s && s.reviewed === "approved") {
    status = "approved";
  } else {
    status = "untouched";
  }
  return { tag, gloss, status };
}

function setTokenOverride(articleName, token, { tag, gloss, reviewed }) {
  const key = stateKey(articleName, token.idx);
  const prev = state[key] || {};
  const next = {
    tag: tag !== undefined ? tag : (prev.tag != null ? prev.tag : token.ner_tag),
    gloss: gloss !== undefined ? gloss : (prev.gloss != null ? prev.gloss : token.ner_gloss),
    reviewed: reviewed !== undefined ? reviewed : prev.reviewed || null,
  };
  // Any manual edit (vs. an approve click) should clear a stale "approved" flag
  // so the differs-from-suggestion check in resolveToken decides the status.
  if (reviewed === undefined && (tag !== undefined || gloss !== undefined)) {
    next.reviewed = null;
  }
  if (next.tag === token.ner_tag && next.gloss === token.ner_gloss && next.reviewed !== "approved") {
    delete state[key];
  } else {
    state[key] = next;
  }
  saveState();
}

function articleCounts(article) {
  const counts = { approved: 0, corrected: 0, untouched: 0 };
  for (const token of article.tokens) {
    counts[resolveToken(article.name, token).status]++;
  }
  return counts;
}

function renderProgressBar(container, counts) {
  const total = counts.approved + counts.corrected + counts.untouched || 1;
  container.innerHTML = "";
  for (const key of ["approved", "corrected", "untouched"]) {
    if (!counts[key]) continue;
    const seg = document.createElement("div");
    seg.className = `seg ${key}`;
    seg.style.width = `${(counts[key] / total) * 100}%`;
    seg.title = `${key}: ${counts[key]}`;
    container.appendChild(seg);
  }
}

function renderArticleList() {
  const list = document.getElementById("article-list");
  list.innerHTML = "";
  for (const article of articles) {
    const counts = articleCounts(article);
    const item = document.createElement("div");
    item.className = "article-item" + (article === currentArticle ? " selected" : "");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = `${article.name} (${article.tokens.length})`;
    const mini = document.createElement("div");
    mini.className = "mini-progress";
    item.appendChild(name);
    item.appendChild(mini);
    renderProgressBar(mini, counts);
    item.addEventListener("click", () => selectArticle(article));
    list.appendChild(item);
  }
}

function renderGlobalProgress() {
  const total = { approved: 0, corrected: 0, untouched: 0 };
  for (const article of articles) {
    const c = articleCounts(article);
    total.approved += c.approved;
    total.corrected += c.corrected;
    total.untouched += c.untouched;
  }
  renderProgressBar(document.getElementById("global-progress"), total);
}

function refreshProgress() {
  renderArticleList();
  renderGlobalProgress();
}

function selectArticle(article) {
  currentArticle = article;
  renderArticleList();
  renderArticleView();
}

function renderArticleView() {
  const main = document.getElementById("article-view");
  main.innerHTML = "";
  if (!currentArticle) {
    main.innerHTML = '<p class="hint">Válassz egy cikket a bal oldali listából.</p>';
    return;
  }

  const counts = articleCounts(currentArticle);
  const progressLine = document.createElement("div");
  progressLine.className = "article-progress";
  progressLine.textContent =
    `${currentArticle.name}: ${counts.approved} jóváhagyva / ` +
    `${counts.corrected} javítva / ${counts.untouched} érintetlen ` +
    `(összesen ${currentArticle.tokens.length} token)`;
  main.appendChild(progressLine);

  const table = document.createElement("table");
  table.className = "tokens";
  table.innerHTML = `
    <thead>
      <tr>
        <th>#</th><th>cirill</th><th>translit</th><th>kategória</th>
        <th>glossza</th><th>✓</th>
      </tr>
    </thead>`;
  const tbody = document.createElement("tbody");
  table.appendChild(tbody);

  for (const token of currentArticle.tokens) {
    tbody.appendChild(renderTokenRow(currentArticle, token));
  }

  main.appendChild(table);
}

function renderTokenRow(article, token) {
  const tr = document.createElement("tr");

  const rerenderRow = () => {
    const resolved = resolveToken(article.name, token);
    tr.className = `status-${resolved.status}`;
    approveBtn.classList.toggle("active", resolved.status === "approved");
    approveBtn.textContent = resolved.status === "approved" ? "✓ jóváhagyva" : "✓ jóváhagy";
    glossBox.disabled = !resolved.tag.startsWith("B-");
    refreshProgress();
  };

  const idxTd = document.createElement("td");
  idxTd.className = "idx-col";
  idxTd.textContent = token.idx;
  tr.appendChild(idxTd);

  const cirillTd = document.createElement("td");
  cirillTd.className = "cirill-col";
  cirillTd.textContent = token.cirill;
  tr.appendChild(cirillTd);

  const translitTd = document.createElement("td");
  translitTd.textContent = token.translit;
  tr.appendChild(translitTd);

  const tagTd = document.createElement("td");
  const tagSelect = document.createElement("select");
  tagSelect.className = "tag-select";
  for (const opt of TAG_OPTIONS) {
    const o = document.createElement("option");
    o.value = opt;
    o.textContent = opt;
    tagSelect.appendChild(o);
  }
  tagSelect.value = resolveToken(article.name, token).tag;
  tagSelect.addEventListener("change", () => {
    setTokenOverride(article.name, token, { tag: tagSelect.value });
    rerenderRow();
  });
  tagTd.appendChild(tagSelect);
  tr.appendChild(tagTd);

  const glossTd = document.createElement("td");
  const glossBox = document.createElement("textarea");
  glossBox.className = "gloss-box";
  glossBox.rows = 1;
  glossBox.value = resolveToken(article.name, token).gloss;
  glossBox.addEventListener("input", () => {
    setTokenOverride(article.name, token, { gloss: glossBox.value });
    rerenderRow();
  });
  glossTd.appendChild(glossBox);
  tr.appendChild(glossTd);

  const approveTd = document.createElement("td");
  const approveBtn = document.createElement("button");
  approveBtn.className = "approve-btn";
  approveBtn.addEventListener("click", () => {
    const resolved = resolveToken(article.name, token);
    setTokenOverride(article.name, token, {
      reviewed: resolved.status === "approved" ? null : "approved",
    });
    rerenderRow();
  });
  approveTd.appendChild(approveBtn);
  tr.appendChild(approveTd);

  rerenderRow();
  return tr;
}

function buildExportRows() {
  const rows = [];
  for (const article of articles) {
    for (const token of article.tokens) {
      const resolved = resolveToken(article.name, token);
      rows.push({
        article: article.name,
        idx: token.idx,
        cirill: token.cirill,
        translit: token.translit,
        ner_tag: resolved.tag,
        ner_gloss: resolved.gloss,
        review_status: resolved.status,
      });
    }
  }
  return rows;
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportJson() {
  const rows = buildExportRows();
  download("annotation_export.json", JSON.stringify(rows, null, 1), "application/json");
}

function tsvEscape(value) {
  return String(value ?? "").replace(/\t/g, " ").replace(/\r?\n/g, " ");
}

function exportTsv() {
  const rows = buildExportRows();
  const header = ["article", "idx", "cirill", "translit", "ner_tag", "ner_gloss", "review_status"];
  const lines = [header.join("\t")];
  for (const row of rows) {
    lines.push(header.map((h) => tsvEscape(row[h])).join("\t"));
  }
  download("annotation_export.tsv", lines.join("\n"), "text/tab-separated-values");
}

function resetCurrentArticle() {
  if (!currentArticle) return;
  if (!confirm(`Biztosan visszaállítod "${currentArticle.name}" összes javítását az eredeti javaslatra?`)) return;
  for (const token of currentArticle.tokens) {
    delete state[stateKey(currentArticle.name, token.idx)];
  }
  saveState();
  refreshProgress();
  renderArticleView();
}

async function init() {
  const res = await fetch("data.json");
  const data = await res.json();
  articles = data.articles;

  document.getElementById("export-json").addEventListener("click", exportJson);
  document.getElementById("export-tsv").addEventListener("click", exportTsv);
  document.getElementById("reset-article").addEventListener("click", resetCurrentArticle);

  refreshProgress();
  renderArticleView();
}

init();
