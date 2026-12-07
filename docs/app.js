// Hanti NER annotáció ellenőrző felület.
// Betölti docs/data.json-t (minden cikk gépi NER-javaslata tokenenként), az
// annotátor Igen/Nem(/Részben) kiértékelését és megjegyzését localStorage-ban
// perzisztálja session között, JSON/TSV exportot tesz lehetővé, és a kiértékelt
// cikket GitHub pull requestként is be tudja küldeni.

const STORAGE_KEY = "hanti_annotation_state_v2";
const NER_OK_OPTIONS = ["", "IGEN", "NEM"];
const NER_GLOSS_OK_OPTIONS = ["", "IGEN", "RÉSZBEN", "NEM"];

const GH_OWNER = "sarossyb";
const GH_REPO = "hanti_check";
const GH_BASE_BRANCH = "main";
const GH_TOKEN_KEY = "hanti_gh_pat_v1";

let articles = [];       // from data.json
let state = loadState(); // { "<article>||<idx>": { ner_ok, ner_gloss_ok, comment } }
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

// Resolve the effective evaluation + review status for a token.
function resolveToken(articleName, token) {
  const key = stateKey(articleName, token.idx);
  const s = state[key];
  const ner_ok = (s && s.ner_ok) || "";
  const ner_gloss_ok = (s && s.ner_gloss_ok) || "";
  const comment = (s && s.comment) || "";
  const answered = (ner_ok ? 1 : 0) + (ner_gloss_ok ? 1 : 0);
  const status = answered === 2 ? "done" : answered === 1 ? "partial" : "untouched";
  return { ner_ok, ner_gloss_ok, comment, status };
}

function setTokenOverride(articleName, token, { ner_ok, ner_gloss_ok, comment }) {
  const key = stateKey(articleName, token.idx);
  const prev = state[key] || {};
  const next = {
    ner_ok: ner_ok !== undefined ? ner_ok : prev.ner_ok || "",
    ner_gloss_ok: ner_gloss_ok !== undefined ? ner_gloss_ok : prev.ner_gloss_ok || "",
    comment: comment !== undefined ? comment : prev.comment || "",
  };
  if (!next.ner_ok && !next.ner_gloss_ok && !next.comment) {
    delete state[key];
  } else {
    state[key] = next;
  }
  saveState();
}

function articleCounts(article) {
  const counts = { done: 0, partial: 0, untouched: 0 };
  for (const token of article.tokens) {
    counts[resolveToken(article.name, token).status]++;
  }
  return counts;
}

function renderProgressBar(container, counts) {
  const total = counts.done + counts.partial + counts.untouched || 1;
  container.innerHTML = "";
  for (const key of ["done", "partial", "untouched"]) {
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
  const total = { done: 0, partial: 0, untouched: 0 };
  for (const article of articles) {
    const c = articleCounts(article);
    total.done += c.done;
    total.partial += c.partial;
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
  setSubmitStatus("");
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
    `${currentArticle.name}: ${counts.done} kiértékelve / ` +
    `${counts.partial} részben / ${counts.untouched} érintetlen ` +
    `(összesen ${currentArticle.tokens.length} token)`;
  main.appendChild(progressLine);

  const table = document.createElement("table");
  table.className = "tokens";
  table.innerHTML = `
    <thead>
      <tr>
        <th>#</th><th>cirill</th><th>translit</th><th>ner_tag</th><th>ner_gloss</th>
        <th>tag ok</th><th>gloss ok</th><th>megjegyzés</th>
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
  tagTd.textContent = token.ner_tag;
  tr.appendChild(tagTd);

  const glossTd = document.createElement("td");
  glossTd.textContent = token.ner_gloss;
  tr.appendChild(glossTd);

  const nerOkTd = document.createElement("td");
  const nerOkSelect = document.createElement("select");
  nerOkSelect.className = "eval-select";
  for (const opt of NER_OK_OPTIONS) {
    const o = document.createElement("option");
    o.value = opt;
    o.textContent = opt || "—";
    nerOkSelect.appendChild(o);
  }
  nerOkSelect.value = resolveToken(article.name, token).ner_ok;
  nerOkSelect.addEventListener("change", () => {
    setTokenOverride(article.name, token, { ner_ok: nerOkSelect.value });
    rerenderRow();
  });
  nerOkTd.appendChild(nerOkSelect);
  tr.appendChild(nerOkTd);

  const glossOkTd = document.createElement("td");
  const glossOkSelect = document.createElement("select");
  glossOkSelect.className = "eval-select";
  for (const opt of NER_GLOSS_OK_OPTIONS) {
    const o = document.createElement("option");
    o.value = opt;
    o.textContent = opt || "—";
    glossOkSelect.appendChild(o);
  }
  glossOkSelect.value = resolveToken(article.name, token).ner_gloss_ok;
  glossOkSelect.addEventListener("change", () => {
    setTokenOverride(article.name, token, { ner_gloss_ok: glossOkSelect.value });
    rerenderRow();
  });
  glossOkTd.appendChild(glossOkSelect);
  tr.appendChild(glossOkTd);

  const commentTd = document.createElement("td");
  const commentBox = document.createElement("textarea");
  commentBox.className = "comment-box";
  commentBox.rows = 1;
  commentBox.value = resolveToken(article.name, token).comment;
  commentBox.addEventListener("input", () => {
    setTokenOverride(article.name, token, { comment: commentBox.value });
    rerenderRow();
  });
  commentTd.appendChild(commentBox);
  tr.appendChild(commentTd);

  rerenderRow();
  return tr;
}

function buildArticleReviewRows(article) {
  return article.tokens.map((token) => {
    const resolved = resolveToken(article.name, token);
    return {
      idx: token.idx,
      cirill: token.cirill,
      translit: token.translit,
      ner_tag: token.ner_tag,
      ner_gloss: token.ner_gloss,
      ner_ok: resolved.ner_ok,
      ner_cat_ok: resolved.ner_ok,
      ner_gloss_ok: resolved.ner_gloss_ok,
      comment: resolved.comment,
    };
  });
}

function buildExportRows() {
  const rows = [];
  for (const article of articles) {
    for (const row of buildArticleReviewRows(article)) {
      rows.push({ article: article.name, ...row });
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
  const header = ["article", "idx", "cirill", "translit", "ner_tag", "ner_gloss",
    "ner_ok", "ner_cat_ok", "ner_gloss_ok", "comment"];
  const lines = [header.join("\t")];
  for (const row of rows) {
    lines.push(header.map((h) => tsvEscape(row[h])).join("\t"));
  }
  download("annotation_export.tsv", lines.join("\n"), "text/tab-separated-values");
}

function resetCurrentArticle() {
  if (!currentArticle) return;
  if (!confirm(`Biztosan visszaállítod "${currentArticle.name}" összes kiértékelését?`)) return;
  for (const token of currentArticle.tokens) {
    delete state[stateKey(currentArticle.name, token.idx)];
  }
  saveState();
  refreshProgress();
  renderArticleView();
}

// --- GitHub submit -----------------------------------------------------

function getGithubToken() {
  return localStorage.getItem(GH_TOKEN_KEY) || "";
}
function setGithubToken(token) {
  localStorage.setItem(GH_TOKEN_KEY, token);
}
function clearGithubToken() {
  localStorage.removeItem(GH_TOKEN_KEY);
}

async function ghRequest(path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${getGithubToken()}`,
      Accept: "application/vnd.github+json",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body && body.message) message = body.message;
    } catch (e) {
      // ignore, keep the status-line message
    }
    throw new Error(message);
  }
  if (res.status === 204) return null;
  return res.json();
}

function base64EncodeUtf8(str) {
  return btoa(unescape(encodeURIComponent(str)));
}

async function submitArticleToGitHub(article) {
  const rows = buildArticleReviewRows(article);
  const content = JSON.stringify(rows, null, 1);
  const path = `docs/reviews/${article.name}.json`;
  const branch = `review/${article.name}-${Date.now()}`;

  const baseRef = await ghRequest(`/repos/${GH_OWNER}/${GH_REPO}/git/ref/heads/${GH_BASE_BRANCH}`);
  const baseSha = baseRef.object.sha;

  await ghRequest(`/repos/${GH_OWNER}/${GH_REPO}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseSha }),
  });

  let existingSha;
  try {
    const existing = await ghRequest(
      `/repos/${GH_OWNER}/${GH_REPO}/contents/${path}?ref=${encodeURIComponent(branch)}`
    );
    existingSha = existing.sha;
  } catch (e) {
    existingSha = undefined; // file doesn't exist yet on main - that's fine
  }

  await ghRequest(`/repos/${GH_OWNER}/${GH_REPO}/contents/${path}`, {
    method: "PUT",
    body: JSON.stringify({
      message: `Review: ${article.name}`,
      content: base64EncodeUtf8(content),
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });

  const pr = await ghRequest(`/repos/${GH_OWNER}/${GH_REPO}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: `Review: ${article.name}`,
      head: branch,
      base: GH_BASE_BRANCH,
      body: "Kiértékelt annotáció beküldve a böngészős ellenőrző eszközből.",
    }),
  });

  return pr.html_url;
}

function setSubmitStatus(text, kind) {
  const el = document.getElementById("submit-status");
  el.textContent = text;
  el.className = kind ? `submit-status ${kind}` : "submit-status";
}

async function handleSubmitClick() {
  if (!currentArticle) return;
  if (!getGithubToken()) {
    openGithubSettings();
    setSubmitStatus("Add meg a GitHub tokent a beküldéshez.", "error");
    return;
  }
  const btn = document.getElementById("submit-github");
  btn.disabled = true;
  setSubmitStatus("Küldés folyamatban…");
  try {
    const url = await submitArticleToGitHub(currentArticle);
    setSubmitStatus(`Kész: ${url}`, "success");
  } catch (e) {
    setSubmitStatus(`Hiba: ${e.message}`, "error");
  } finally {
    btn.disabled = false;
  }
}

function openGithubSettings() {
  document.getElementById("github-settings-panel").hidden = false;
}

function initGithubSettings() {
  const panel = document.getElementById("github-settings-panel");
  const input = document.getElementById("gh-token-input");
  const toggleBtn = document.getElementById("github-settings-btn");
  const saveBtn = document.getElementById("gh-token-save");
  const clearBtn = document.getElementById("gh-token-clear");

  input.value = getGithubToken();

  toggleBtn.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
  });
  saveBtn.addEventListener("click", () => {
    setGithubToken(input.value.trim());
    panel.hidden = true;
    setSubmitStatus("GitHub token elmentve ebben a böngészőben.");
  });
  clearBtn.addEventListener("click", () => {
    clearGithubToken();
    input.value = "";
    setSubmitStatus("GitHub token törölve.");
  });
}

async function init() {
  const res = await fetch("data.json");
  const data = await res.json();
  articles = data.articles;

  document.getElementById("export-json").addEventListener("click", exportJson);
  document.getElementById("export-tsv").addEventListener("click", exportTsv);
  document.getElementById("reset-article").addEventListener("click", resetCurrentArticle);
  document.getElementById("submit-github").addEventListener("click", handleSubmitClick);
  initGithubSettings();

  refreshProgress();
  renderArticleView();
}

init();
