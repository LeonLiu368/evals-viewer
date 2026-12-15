// evals-viewer. Reads data/ (summaries written by `evals-viewer build`) and bundle/ (task files, trial details).
// Hash routes:
//   #/                                  experiments
//   #/experiments/<id>                  leaderboard, pass@k, the task x run grid
//   #/tasks[?q=…&facet=…&exp=…]         every task, searchable and filterable by the bundle's facets
//   #/tasks/<task>[/<run>/<trial>[/<tab>]]  the task's files beside one trial
//   #/runs, #/runs/<id>                 runs: numbers, a breakdown by each facet, every trial
// Everything from a bundle (agent output above all) is untrusted: it is always added as text, never as HTML.
"use strict";

const app = document.getElementById("app");
const cache = new Map();
let SITE = null;

const STATUS = [["pass", "Pass"], ["partial", "Partial"], ["fail", "Fail"], ["error", "Error"], ["skipped", "Not run"]];
const STATUS_LABEL = Object.fromEntries(STATUS);
const GLYPH = { pass: "✓", partial: "~", fail: "✕", error: "!", skipped: "" };
const SERIES = ["#f5a524", "#2dd4bf", "#a394ff", "#f472b6", "#60a5fa", "#34d399", "#fb7185", "#facc15"];
const FILE_GROUP_ORDER = ["Overview", "Prompt", "Documents", "Reference solution", "Verification", "Environment", "Task metadata", "Files"];

// Task categories. A category decides how a task's definition and its trials are shown; add one here (and in
// evals_viewer/bundle.py CATEGORIES) to support a new kind of task.
const CATEGORIES = {
  harbor: {
    label: "Harbor task",
    trialTabs: [["summary", "Summary"], ["trajectory", "Trajectory"], ["artifacts", "Artifacts"], ["logs", "Verifier logs"]],
  },
};

// ---- helpers ----------------------------------------------------------------------------------

function h(tag, attrs, ...kids) {
  const el = document.createElementNS(tag === "svg" || attrs?.svg ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml", tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false || k === "svg") continue;
    if (k === "class") el.setAttribute("class", v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const s = (tag, attrs, ...kids) => h(tag, { ...attrs, svg: true }, ...kids);
const enc = encodeURIComponent;
const num = (v, d = 2) => (v === null || v === undefined ? "–" : Number(v).toFixed(d));
const pct = (v) => (v === null || v === undefined ? "–" : `${Math.round(v * 100)}%`);
const big = (n) => (n === null || n === undefined ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const money = (v) => (v ? `$${v < 1 ? v.toFixed(3) : v.toFixed(2)}` : "$0");
function dur(sec) {
  if (sec === null || sec === undefined) return "–";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60), r = Math.round(sec % 60);
  return m < 60 ? `${m}m ${r}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
const day = (iso) => (iso ? String(iso).slice(0, 16).replace("T", " ") : "");
function sizeLabel(n) {
  return n === null || n === undefined ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
}
async function getJSON(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path).then((r) => { if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r.json(); })
      .catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
}
async function fetchText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
async function fetchGzJSON(url) {
  if (cache.has(url)) return cache.get(url);
  const p = (async () => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) { // still gzipped: the host didn't decode it
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return JSON.parse(await new Response(stream).text());
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  })();
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}
function show(...nodes) {
  app.replaceChildren(...nodes.filter(Boolean));
}
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query || "") };
}
function terms(q) {
  return q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
}
const matches = (hay, q) => { const t = terms(q); return !t.length || t.some((x) => hay.includes(x)); };
function copyTSV(btn, header, rows) {
  const text = [header, ...rows].map((r) => r.map((v) => String(v ?? "").replace(/[\t\n]/g, " ")).join("\t")).join("\n");
  navigator.clipboard.writeText(text).then(() => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy TSV"; }, 1500); },
    () => { btn.textContent = "Couldn't copy"; });
}

// ---- components --------------------------------------------------------------------------------

const eyebrow = (role, text) => h("span", { class: `eyebrow role-${role}` }, text);
const runLink = (id, label) => h("a", { class: "l-run", href: `#/runs/${enc(id)}` }, label || id);
const taskLink = (id, label) => h("a", { class: "l-task", href: `#/tasks/${enc(id)}` }, label || id);
const expLink = (id, label) => h("a", { class: "l-exp", href: `#/experiments/${enc(id)}` }, label || id);

function stat(role, label, value, note, wide) {
  return h("div", { class: `stat role-${role}${wide ? " wide" : ""}` }, h("span", { class: "label" }, label),
    h("span", { class: "value" }, value), note ? h("span", { class: "note" }, note) : null);
}
function stack(counts) {
  const total = STATUS.reduce((n, [k]) => n + (counts[k] || 0), 0);
  return h("div", { class: "stack", role: "img", "aria-label": STATUS.map(([k, l]) => `${counts[k] || 0} ${l.toLowerCase()}`).join(", ") },
    total ? STATUS.map(([k]) => (counts[k] ? h("span", { class: `s-${k}`, style: `flex-grow:${counts[k]}` }) : null)) : null);
}
const legend = (counts) => h("ul", { class: "legend" }, STATUS.map(([k, l]) => h("li", { class: `s-${k}` }, `${counts[k] || 0} ${l.toLowerCase()}`)));
function square(status, attrs) {
  const st = status || "skipped";
  return h(attrs?.href ? "a" : "span", { class: `sq s-${st}${attrs?.current ? " current" : ""}`, title: attrs?.title || STATUS_LABEL[st],
    "aria-label": attrs?.title || STATUS_LABEL[st], href: attrs?.href, onclick: attrs?.onclick }, GLYPH[st]);
}
function facetText(v) {
  return Array.isArray(v) ? v.join(", ") : String(v);
}
// Facet values as chips. A short or yes/no value means little alone, so it gets its facet's label
// (always, with labeled=true).
function facetChips(facets, keys, labeled) {
  const list = (keys || Object.keys(facets || {})).filter((k) => facets?.[k] !== undefined && facets[k] !== null && facets[k] !== "");
  const label = (k) => SITE.facets.find((f) => f.key === k)?.label || k;
  const seen = new Set();
  return h("div", { class: "chips" }, list.flatMap((k) => (Array.isArray(facets[k]) ? facets[k] : [facets[k]]).map(String).filter((v) => !seen.has(v + k) && seen.add(v + k)).map((v) =>
    h("span", { class: "chip facet", title: label(k) }, labeled || v.length <= 3 || /^(yes|no|unknown|true|false)$/i.test(v) ? h("b", {}, `${label(k)} `) : null, v))));
}

// Pass@k: one line per run that has more than one attempt per task.
function passAtKChart(runs) {
  const series = runs.filter((r) => Object.keys(r.pass_at_k || {}).length > 1);
  if (!series.length) return null;
  const kmax = Math.max(...series.map((r) => Object.keys(r.pass_at_k).length));
  const W = 420, H = 210, L = 38, R = 12, T = 12, B = 28;
  const x = (k) => L + (kmax === 1 ? 0 : ((k - 1) / (kmax - 1)) * (W - L - R));
  const y = (v) => T + (1 - v) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "pass@k by run" },
    [0, 0.25, 0.5, 0.75, 1].map((v) => [s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      s("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, `${v * 100}%`)]),
    Array.from({ length: kmax }, (_, i) => s("text", { x: x(i + 1), y: H - 8, "text-anchor": "middle" }, `k=${i + 1}`)),
    series.map((r, i) => {
      const pts = Object.entries(r.pass_at_k).map(([k, v]) => [x(+k), y(v)]);
      const color = SERIES[i % SERIES.length];
      return [s("polyline", { points: pts.map((p) => p.join(",")).join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }),
        pts.map(([px, py], j) => s("circle", { cx: px, cy: py, r: 3.5, fill: color }, s("title", {}, `${r.label}: pass@${j + 1} ${pct(Object.values(r.pass_at_k)[j])}`)))];
    }));
  return h("section", { class: "panel accent role-run chart" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Pass@k")),
    h("div", { class: "panel-body" }, svg, h("div", { class: "series-legend" }, series.map((r, i) =>
      h("span", {}, h("i", { style: `background:${SERIES[i % SERIES.length]}` }), r.label)))));
}

// Markdown, enough for task instructions and reports. Built from text nodes; links only to http(s).
function inline(text) {
  const out = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("`")) out.push(h("code", {}, t.slice(1, -1)));
    else if (t.startsWith("**")) out.push(h("strong", {}, t.slice(2, -2)));
    else out.push(h("a", { href: m[2], rel: "noopener", target: "_blank" }, t.slice(1, t.indexOf("]"))));
    last = m.index + t.length;
  }
  out.push(text.slice(last));
  return out;
}
function markdown(src) {
  const nodes = [], lines = String(src).split("\n");
  const block = /^(#{1,6} |```|\s*([-*]|\d+\.) |\||>)/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      nodes.push(h("pre", { class: "code" }, code.join("\n")));
    } else if (/^#{1,6} /.test(line)) {
      nodes.push(h(`h${Math.min(line.indexOf(" "), 4)}`, {}, inline(line.replace(/^#+ /, ""))));
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      const ordered = /^\s*\d+\./.test(line), items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) items.push(h("li", {}, inline(lines[i].replace(/^\s*([-*]|\d+\.) /, ""))));
      i--;
      nodes.push(h(ordered ? "ol" : "ul", {}, items));
    } else if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) if (!/^\|[\s|:-]+\|?$/.test(lines[i])) rows.push(lines[i].replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      i--;
      if (rows.length) nodes.push(h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, rows[0].map((c) => h("th", {}, inline(c))))),
        h("tbody", {}, rows.slice(1).map((r) => h("tr", {}, r.map((c) => h("td", {}, inline(c)))))))));
    } else if (line.startsWith(">")) {
      nodes.push(h("p", { class: "muted" }, inline(line.replace(/^>\s?/, ""))));
    } else if (line.trim()) {
      const para = [line];
      for (; i + 1 < lines.length && lines[i + 1].trim() && !block.test(lines[i + 1]); i++) para.push(lines[i + 1]);
      nodes.push(h("p", {}, inline(para.join(" "))));
    }
  }
  return h("div", { class: "md" }, nodes);
}

// Overview sections and trial panels: kv | list | text | markdown | table (see docs/bundle-format.md).
function section(sec) {
  const title = sec.title ? h("div", { class: "section-title" }, sec.title) : null;
  let body;
  if (sec.kind === "kv") body = h("dl", { class: "kv" }, (sec.items || []).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))]));
  else if (sec.kind === "list") body = h("ul", { class: "md" }, (sec.items || []).map((x) => h("li", {}, String(x))));
  else if (sec.kind === "markdown") body = markdown(sec.text || "");
  else if (sec.kind === "table") {
    const tone = (cell) => (cell && typeof cell === "object" ? cell : { text: cell });
    body = h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, (sec.columns || []).map((c) => h("th", {}, c)))),
      h("tbody", {}, (sec.rows || []).map((r) => h("tr", {}, r.map((c) => {
        const cell = tone(c);
        return h("td", {}, cell.status ? h("span", { class: `chip status s-${cell.status}` }, cell.text ?? "") : String(cell.text ?? ""));
      }))))));
  } else body = h("p", {}, String(sec.text ?? ""));
  return h("div", { class: "overview-section" }, title, body);
}

// ---- experiments --------------------------------------------------------------------------------

async function viewHome() {
  const exps = await getJSON("data/experiments.json");
  const c = SITE.counts;
  show(
    h("section", { class: "hero" }, eyebrow("exp", "Experiments"), h("h1", {}, SITE.title),
      SITE.description ? h("p", { class: "lead muted" }, SITE.description) : null,
      h("div", { class: "stats" }, stat("exp", "Experiments", c.experiments), stat("run", "Runs", c.runs),
        stat("task", "Tasks", c.tasks), stat("trial", "Trials", c.trials))),
    exps.length ? h("div", { class: "cards" }, exps.map((e) => h("a", { class: "exp-card", href: `#/experiments/${enc(e.id)}` },
      h("div", {}, h("h2", {}, e.title), h("div", { class: "mono muted small" }, e.id)),
      e.description ? h("p", { class: "desc" }, e.description) : null,
      h("div", { class: "figs" },
        h("div", { class: "fig exp" }, h("span", { class: "label" }, "Avg reward"), h("span", { class: "value" }, num(e.reward))),
        h("div", { class: "fig run" }, h("span", { class: "label" }, "Runs"), h("span", { class: "value" }, e.runs.length)),
        h("div", { class: "fig task" }, h("span", { class: "label" }, "Tasks"), h("span", { class: "value" }, e.tasks)),
        h("div", { class: "fig trial" }, h("span", { class: "label" }, "Trials"), h("span", { class: "value" }, `${e.finished}/${e.trials}`))),
      stack(e.counts), legend(e.counts)))) : h("p", { class: "muted" }, "No experiments in this bundle yet."));
}

async function viewExperiment(id) {
  const x = await getJSON(`data/experiments/${enc(id)}.json`);
  const board = x.leaderboard;
  const tokens = board.reduce((n, b) => n + (b.tokens || 0), 0);
  show(
    h("section", { class: "page-head" }, h("div", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), "/", h("span", {}, x.id)),
      eyebrow("exp", "Experiment"),
      h("div", { class: "row" }, h("h1", {}, x.title),
        h("a", { class: "btn", href: `#/tasks?exp=${enc(x.id)}` }, "Its tasks →")),
      x.description ? h("p", { class: "lead" }, x.description) : null,
      h("div", { class: "meta" }, h("span", {}, h("b", {}, board.length), ` run${board.length === 1 ? "" : "s"}`),
        x.created ? h("span", {}, "since ", h("b", {}, day(x.created))) : null, x.updated ? h("span", {}, "latest ", h("b", {}, day(x.updated))) : null)),
    h("div", { class: "stats" },
      stat("exp", "Avg reward", num(x.reward), x.pass_rate !== null ? `${pct(x.pass_rate)} pass` : null),
      h("div", { class: "stat role-trial wide" }, h("span", { class: "label" }, "Trials finished"),
        h("span", { class: "value" }, x.finished, h("small", {}, ` / ${x.trials}`)), stack(x.counts), legend(x.counts)),
      stat("task", "Tasks", x.tasks, x.attempts > 1 ? `up to ${x.attempts} attempts each` : null),
      stat("run", "Cost", money(x.cost_usd), tokens ? `${big(tokens)} tokens` : null)),
    h("div", { class: "board-wrap" },
      h("section", { class: "panel accent role-run" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Leaderboard"),
        h("span", { class: "muted small" }, "mean reward over each run's scored trials")),
        h("div", { class: "panel-body" }, h("ol", { class: "board" }, board.map((b) => h("li", {},
          h("div", { class: "b-who" }, runLink(b.id, b.label), b.note ? h("span", { class: "muted small" }, b.note) : null),
          h("span", { class: "b-score" }, num(b.reward)),
          h("div", { class: "b-bar" }, h("span", { style: `width:${Math.round((b.reward || 0) * 100)}%` })),
          h("div", { class: "b-sub" }, [`${pct(b.pass_rate)} pass`, `${b.finished}/${b.trials} trials`,
            b.attempts > 1 ? `pass@${b.attempts} ${pct(b.pass_at_k[b.attempts])}` : null, b.model && b.model !== b.label ? b.model : null,
            day(b.created)].filter(Boolean).map((x) => h("span", {}, x)))))))),
      passAtKChart(board) || scoresPanel(board)),
    gridSection(x, board));
}

function scoresPanel(board) {
  const dims = [...new Set(board.flatMap((b) => Object.keys(b.scores || {})))];
  if (!dims.length) return null;
  return h("section", { class: "panel accent role-run" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Scores by part")),
    h("div", { class: "panel-body" }, h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Run"), dims.map((d) => h("th", { class: "num" }, d)))),
      h("tbody", {}, board.map((b) => h("tr", {}, h("td", {}, runLink(b.id, b.label), b.note ? h("div", { class: "sub" }, b.note) : null), dims.map((d) => h("td", { class: "num" }, num(b.scores?.[d]))))))))));
}

function gridSection(x, board) {
  const facetKeys = SITE.facets.map((f) => f.key);
  const search = h("input", { type: "search", class: "search", placeholder: "Search tasks, comma-separated: id, title, facet values…", "aria-label": "Search tasks" });
  const active = new Set(STATUS.map(([k]) => k));
  const statusBtns = STATUS.map(([k, l]) => h("button", { type: "button", class: `toggle status s-${k}`, "aria-pressed": "true",
    onclick: (e) => { if (active.has(k)) active.delete(k); else active.add(k); e.currentTarget.setAttribute("aria-pressed", String(active.has(k))); render(); } },
    h("span", { class: "dot" }), l));
  const views = { all: "All", any_error: "Any error", any_failed: "Any failed", all_failed: "All failed", differ: "Runs disagree" };
  let view = "all";
  const viewBtns = Object.entries(views).map(([k, l]) => h("button", { type: "button", class: "toggle", "aria-pressed": String(k === "all"),
    onclick: (e) => { view = k; viewBtns.forEach((b) => b.setAttribute("aria-pressed", "false")); e.currentTarget.setAttribute("aria-pressed", "true"); render(); } }, l));
  const shown = new Set(board.map((b) => b.id));
  const colLabel = h("span", {});
  const columns = h("details", { class: "menu" }, h("summary", { class: "btn" }, colLabel),
    h("div", { class: "menu-body" }, board.map((b) => h("label", {}, h("input", { type: "checkbox", checked: true,
      onchange: (e) => { if (e.target.checked) shown.add(b.id); else shown.delete(b.id); render(); } }), b.label,
      b.note ? h("span", { class: "muted small" }, b.note) : null))));
  const count = h("span", { class: "count", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy TSV");
  const head = h("thead"), body = h("tbody");
  let visible = [];
  const failed = (c) => c.status === "fail" || c.status === "error";
  function keep(row, cols) {
    const cells = cols.flatMap((b) => row.cells[b.id] || []);
    if (view === "any_error" && !cells.some((c) => c.status === "error")) return false;
    if (view === "any_failed" && !cells.some(failed)) return false;
    if (view === "all_failed" && !(cells.length && cells.every(failed))) return false;
    if (view === "differ" && new Set(cells.map((c) => c.status === "pass")).size < 2) return false;
    if (active.size < STATUS.length && !cells.some((c) => active.has(c.status))) return false;
    const hay = [row.task, row.title, ...facetKeys.map((k) => facetText(row.facets?.[k] ?? ""))].join(" ").toLowerCase();
    return matches(hay, search.value);
  }
  function render() {
    const cols = board.filter((b) => shown.has(b.id));
    colLabel.textContent = `Columns ${cols.length}/${board.length}`;
    head.replaceChildren(h("tr", {}, h("th", { class: "num" }, "#"), h("th", {}, "Task"),
      cols.map((b) => h("th", { class: "run-col" }, h("a", { href: `#/runs/${enc(b.id)}` }, b.label), h("div", { class: "muted" }, b.note || day(b.created))))));
    visible = x.rows.filter((r) => keep(r, cols));
    count.textContent = `${visible.length} of ${x.rows.length} tasks`;
    body.replaceChildren(...visible.slice(0, 1000).map((row, i) => h("tr", {},
      h("td", { class: "num muted" }, i + 1),
      h("td", {}, h("div", { class: "title" }, taskLink(row.task, row.task)), row.title !== row.task ? h("div", { class: "sub" }, row.title) : null,
        h("div", { style: "margin-top:4px" }, facetChips(row.facets, facetKeys))),
      cols.map((b) => {
        const cells = row.cells[b.id] || [];
        if (!cells.length) return h("td", { class: "muted" }, "–");
        const rewards = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return h("td", {}, h("div", { class: "cell" }, h("span", { class: "sqs" }, cells.map((c) => square(c.status, {
          href: `#/tasks/${enc(row.task)}/${enc(b.id)}/${enc(c.id)}`, title: `${STATUS_LABEL[c.status]}${c.reward !== undefined ? ` · ${num(c.reward)}` : ""}${c.note ? ` · ${c.note}` : ""}` }))),
          rewards.length ? h("span", { class: "r" }, num(rewards.reduce((a, v) => a + v, 0) / rewards.length)) : null));
      }))));
  }
  copy.addEventListener("click", () => {
    const cols = board.filter((b) => shown.has(b.id));
    copyTSV(copy, ["task", "title", ...facetKeys, ...cols.flatMap((b) => [`${b.label} statuses`, `${b.label} mean reward`])],
      visible.map((r) => [r.task, r.title, ...facetKeys.map((k) => facetText(r.facets?.[k] ?? "")), ...cols.flatMap((b) => {
        const cells = r.cells[b.id] || [], rw = cells.map((c) => c.reward).filter((v) => v !== undefined);
        return [cells.map((c) => c.status).join(" "), rw.length ? (rw.reduce((a, v) => a + v, 0) / rw.length).toFixed(4) : ""];
      })]));
  });
  search.addEventListener("input", render);
  render();
  return h("section", { class: "role-task" }, h("div", { class: "toolbar" }, h("h2", {}, "Tasks × runs"), h("span", { class: "spacer" }), count),
    h("div", { class: "toolbar" }, search, columns, copy),
    h("div", { class: "toolbar" }, h("span", { class: "toolbar-label" }, "Trials"), statusBtns),
    h("div", { class: "toolbar" }, h("span", { class: "toolbar-label" }, "Show"), viewBtns),
    h("div", { class: "table-wrap tall" }, h("table", {}, head, body)));
}

// ---- tasks --------------------------------------------------------------------------------------

function facetList() {
  if (SITE.facets.length) return SITE.facets;
  return [];
}

async function viewTasks(query) {
  const idx = await getJSON("data/tasks.json");
  const all = idx.tasks, runs = idx.runs;
  const facets = facetList();
  const values = (key) => [...new Set(all.flatMap((t) => { const v = t.facets?.[key]; return v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]; }))].sort();
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search, comma-separated: task id, title, any facet value…", "aria-label": "Search tasks" });
  const selects = facets.map((f) => {
    const sel = h("select", { "aria-label": f.label, "data-key": f.key }, h("option", { value: "" }, `${f.label}: any`),
      values(f.key).map((v) => h("option", { value: v, selected: query.get(f.key) === v }, v)));
    return sel;
  });
  const expSel = h("select", { "aria-label": "Experiment" }, h("option", { value: "" }, "Experiment: any"),
    SITE.experiments.map((e) => h("option", { value: e.id, selected: query.get("exp") === e.id }, e.title)));
  const resultSel = h("select", { "aria-label": "Latest result" }, h("option", { value: "" }, "Latest result: any"),
    STATUS.map(([k, l]) => h("option", { value: k, selected: query.get("result") === k }, `Latest result: ${l.toLowerCase()}`)));
  const count = h("span", { class: "count", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy TSV");
  const body = h("tbody");
  let visible = [];
  const expOf = (rid) => runs[rid]?.experiment;
  function latest(t, exp) {
    const ids = Object.keys(t.results).filter((r) => !exp || expOf(r) === exp).sort((a, b) => String(runs[b]?.created || "").localeCompare(String(runs[a]?.created || "")));
    return ids.length ? t.results[ids[0]][0] : null;
  }
  function render() {
    for (const sel of [...selects, expSel, resultSel]) sel.classList.toggle("active", Boolean(sel.value));
    visible = all.filter((t) => {
      for (const sel of selects) {
        if (!sel.value) continue;
        const v = t.facets?.[sel.dataset.key];
        if (!(Array.isArray(v) ? v.map(String).includes(sel.value) : String(v) === sel.value)) return false;
      }
      if (expSel.value && !Object.keys(t.results).some((r) => expOf(r) === expSel.value)) return false;
      if (resultSel.value) { const c = latest(t, expSel.value); if (!c || c[0] !== resultSel.value) return false; }
      const hay = [t.id, t.title, t.summary || "", ...Object.values(t.facets || {}).map(facetText)].join(" ").toLowerCase();
      return matches(hay, search.value);
    });
    count.textContent = `${visible.length} of ${all.length} tasks`;
    const byExp = SITE.experiments;
    body.replaceChildren(...visible.slice(0, 600).map((t) => h("tr", {},
      h("td", {}, h("div", { class: "title" }, taskLink(t.id)), t.title !== t.id ? h("div", { class: "sub" }, t.title) : null),
      h("td", {}, facetChips(t.facets, facets.map((f) => f.key))),
      h("td", {}, h("div", { class: "sqs", style: "gap:10px" }, byExp.map((e) => {
        const ids = Object.keys(t.results).filter((r) => expOf(r) === e.id);
        return ids.length ? h("span", { class: "sqs", title: e.title }, ids.flatMap((r) => t.results[r].map(([st, rw, trial]) =>
          square(st, { href: `#/tasks/${enc(t.id)}/${enc(r)}/${enc(trial)}`, title: `${e.title} · ${runs[r]?.label || r} · ${STATUS_LABEL[st]}${rw !== null && rw !== undefined ? ` ${num(rw)}` : ""}` })))) : null;
      }))))));
  }
  copy.addEventListener("click", () => copyTSV(copy, ["task", "title", ...facets.map((f) => f.key)],
    visible.map((t) => [t.id, t.title, ...facets.map((f) => facetText(t.facets?.[f.key] ?? ""))])));
  search.addEventListener("input", render);
  for (const sel of [...selects, expSel, resultSel]) sel.addEventListener("change", render);
  render();
  show(
    h("section", { class: "page-head role-task" }, eyebrow("task", "Tasks"), h("h1", {}, "Tasks"),
      h("p", { class: "lead" }, `Every task in this bundle with its results: one square per trial, grouped by experiment. Open a task to see its files beside any trial.`)),
    h("section", { class: "role-task" }, h("div", { class: "toolbar" }, search),
      h("div", { class: "toolbar" }, selects, expSel, resultSel),
      h("div", { class: "toolbar" }, count, h("span", { class: "spacer" }), copy),
      h("div", { class: "table-wrap tall" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Task"), h("th", {}, "Facets"), h("th", {}, "Results"))), body)),
      visible.length > 600 ? h("p", { class: "muted small" }, "Showing the first 600; narrow the search to see the rest.") : null));
}

// ---- one task ------------------------------------------------------------------------------------

let pdfjsReady = null;
function loadPdfjs() {
  if (!pdfjsReady) {
    pdfjsReady = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "vendor/pdfjs/pdf.min.js";
      sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js"; resolve(window.pdfjsLib); };
      sc.onerror = () => { pdfjsReady = null; reject(new Error("couldn't load the PDF renderer")); };
      document.head.append(sc);
    });
  }
  return pdfjsReady;
}
function pdfView(url, name, bar) {
  const pages = h("div", { class: "pdf-pages" }, h("p", { class: "muted" }, "Rendering…"));
  let mode = "rendered", doc = null;
  const btns = [["rendered", "Rendered"], ["text", "Text"]].map(([k, l]) => h("button", { type: "button", class: "toggle", "aria-pressed": String(k === mode),
    onclick: () => { mode = k; btns.forEach((b, i) => b.setAttribute("aria-pressed", String((i ? "text" : "rendered") === mode))); draw(); } }, l));
  bar.append(...btns);
  async function draw() {
    if (!doc) return;
    const out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if (mode === "text") {
        const content = await page.getTextContent();
        let y = null; const parts = [];
        for (const it of content.items) { const iy = Math.round(it.transform[5]); if (y !== null && Math.abs(iy - y) > 2) parts.push("\n"); else if (parts.length) parts.push(" "); parts.push(it.str); y = iy; }
        out.push(h("pre", { class: "code" }, `— page ${n} —\n${parts.join("").replace(/ +/g, " ")}`));
      } else {
        const vp = page.getViewport({ scale: 1.6 });
        const canvas = h("canvas", { class: "pdf-page", width: Math.floor(vp.width), height: Math.floor(vp.height), "aria-label": `${name}, page ${n}` });
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
        out.push(canvas);
      }
    }
    pages.replaceChildren(...out);
  }
  loadPdfjs().then((lib) => lib.getDocument(url).promise).then((d) => { doc = d; return draw(); })
    .catch((e) => pages.replaceChildren(h("p", { class: "alert bad" }, `Couldn't render the PDF (${e.message}). `, h("a", { href: url }, "Open it directly"))));
  return pages;
}

function fileView(t, f) {
  const bar = h("div", { class: "viewer-bar" }, h("span", { class: "path" }, f ? f.path : "overview"), f?.size ? h("span", { class: "muted small" }, sizeLabel(f.size)) : null, h("span", { class: "spacer" }));
  const body = h("div", { class: "viewer-body" });
  if (!f) {
    body.append(t.summary ? h("p", { class: "lead" }, t.summary) : null, h("div", { class: "overview" }, (t.overview || []).map(section)));
    return [bar, body];
  }
  if (!f.blob) { body.append(h("p", { class: "alert info" }, "This file is too large to include in the bundle.")); return [bar, body]; }
  const url = `bundle/blobs/${enc(f.blob)}`;
  bar.append(h("a", { class: "muted small", href: url, target: "_blank", rel: "noopener" }, "raw ↗"));
  if (f.kind === "pdf") { body.append(pdfView(url, f.path, bar)); return [bar, body]; }
  if (f.kind === "image") { body.append(h("img", { src: url, alt: f.path, style: "max-width:100%;border-radius:8px" })); return [bar, body]; }
  body.append(h("p", { class: "muted" }, "Loading…"));
  let raw = f.kind !== "markdown";
  const toggles = f.kind === "markdown" ? [["Rendered", false], ["Raw", true]].map(([l, v]) => h("button", { type: "button", class: "toggle", "aria-pressed": String(raw === v),
    onclick: () => { raw = v; toggles.forEach((b, i) => b.setAttribute("aria-pressed", String(raw === Boolean(i)))); render(); } }, l)) : [];
  bar.append(...toggles);
  let text = "";
  const render = () => body.replaceChildren(raw ? h("pre", { class: "code" }, text) : markdown(text));
  fetchText(url).then((tx) => { text = tx; render(); }, (e) => body.replaceChildren(h("p", { class: "alert bad" }, `Couldn't load ${f.path}: ${e.message}`)));
  return [bar, body];
}

const taskState = { task: null, file: undefined };
function definitionPane(t) {
  const tree = h("nav", { class: "tree", "aria-label": "Task files" });
  const viewer = h("div", { class: "viewer" });
  const groups = new Map();
  if ((t.overview || []).length || t.summary) groups.set("Overview", [null]);
  for (const f of t.files || []) { if (!groups.has(f.group)) groups.set(f.group, []); groups.get(f.group).push(f); }
  const order = [...groups.keys()].sort((a, b) => (FILE_GROUP_ORDER.indexOf(a) + 1 || 99) - (FILE_GROUP_ORDER.indexOf(b) + 1 || 99));
  const prefix = (g, files) => { // drop the folder every file of a group shares, so names stay short
    const paths = files.filter(Boolean).map((f) => f.path);
    if (paths.length < 2) return paths.length ? paths[0].slice(0, paths[0].lastIndexOf("/") + 1) : "";
    let p = paths[0].slice(0, paths[0].lastIndexOf("/") + 1);
    while (p && !paths.every((x) => x.startsWith(p))) p = p.slice(0, p.slice(0, -1).lastIndexOf("/") + 1);
    return p;
  };
  function open(f) {
    taskState.file = f ? f.path : null;
    for (const b of tree.querySelectorAll("button")) b.setAttribute("aria-current", String(b.dataset.path === (f ? f.path : "")));
    viewer.replaceChildren(...fileView(t, f));
  }
  for (const g of order) {
    const files = groups.get(g), pre = prefix(g, files);
    tree.append(h("div", { class: "tree-group" }, h("div", { class: "tree-label" }, g), files.map((f) => f
      ? h("button", { type: "button", "data-path": f.path, title: f.path, onclick: () => open(f) }, h("span", {}, f.path.slice(pre.length) || f.path), h("span", {}, sizeLabel(f.size)))
      : h("button", { type: "button", "data-path": "", onclick: () => open(null) }, h("span", {}, "summary & details"), h("span", {})))));
  }
  const pick = t.files?.find((f) => f.path === taskState.file) || (taskState.file === null ? null : t.files?.find((f) => f.path === t.default_file) || (groups.has("Overview") ? null : t.files?.[0]));
  open(pick || null);
  return h("section", { class: "panel accent role-task" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Task definition"),
    h("span", { class: "chip role" }, CATEGORIES[t.category]?.label || t.category)), h("div", { class: "def-body" }, tree, viewer));
}

function timeline(d) {
  const phases = (d.phases || []).filter((p) => p.started_at && p.finished_at);
  if (!phases.length) return null;
  const start = Date.parse(d.started_at || phases[0].started_at), end = Date.parse(d.finished_at || phases[phases.length - 1].finished_at);
  const span = Math.max(end - start, 1);
  return h("div", { class: "timeline" },
    h("ul", { class: "phase-list" }, phases.map((p) => h("li", { class: `p-${p.key || "other"}` }, h("span", {}, p.label), h("span", { class: "mono muted" }, dur(p.seconds))))),
    h("div", { class: "track" }, phases.map((p) => h("span", { class: `p-${p.key || "other"}`, title: `${p.label} ${dur(p.seconds)}`,
      style: `left:${((Date.parse(p.started_at) - start) / span) * 100}%;width:${Math.max(((Date.parse(p.finished_at) - Date.parse(p.started_at)) / span) * 100, 0.6)}%` }))),
    h("p", { class: "mono muted small" }, `${day(d.started_at)} → ${day(d.finished_at)} · ${dur((end - start) / 1000)}`));
}

function stepsView(d) {
  if (!d.steps?.length) return h("p", { class: "muted" }, "This trial has no recorded steps.");
  return h("ol", { class: "steps" }, d.steps.map((st, i) => {
    const kind = ["agent", "user", "system"].includes(st.source) ? st.source : "system";
    const parts = [];
    if (st.analysis || st.plan) {
      parts.push(h("div", { class: "thought" }, st.analysis ? [h("span", { class: "k analysis" }, "Analysis"), h("span", {}, st.analysis)] : null,
        st.plan ? [h("span", { class: "k plan" }, "Plan"), h("span", {}, st.plan)] : null));
    } else if (st.message) {
      const long = st.message.length > 700;
      const pre = h("pre", { class: "code" }, st.message);
      parts.push(long ? h("details", {}, h("summary", {}, `${i === 0 && kind === "user" ? "Task prompt" : "Message"} · ${st.message.length.toLocaleString()} characters`), pre) : pre);
    }
    if (st.reasoning) parts.push(h("details", {}, h("summary", {}, "Reasoning"), h("pre", { class: "code" }, st.reasoning)));
    for (const c of st.calls || []) {
      const keys = c.args && (c.args.keystrokes ?? c.args.command ?? c.args.cmd);
      parts.push(h("pre", { class: "cmd" }, keys !== undefined ? String(keys).replace(/\n$/, "") : `${c.name}(${JSON.stringify(c.args)})`));
    }
    for (const o of st.output || []) {
      parts.push(o.length > 1500 ? h("details", {}, h("summary", {}, `Output · ${o.length.toLocaleString()} characters`), h("pre", { class: "out" }, o)) : h("pre", { class: "out" }, o));
    }
    if (st.done) parts.push(h("span", { class: "chip status s-pass done" }, "marked done"));
    return h("li", { class: `step ${kind}` }, h("div", { class: "step-head" }, h("span", { class: "who" }, st.source || "step"), `step ${st.id ?? i + 1}`,
      st.model ? h("span", {}, st.model) : null,
      st.tokens?.prompt_tokens || st.tokens?.completion_tokens ? h("span", { class: "mono" }, `${big(st.tokens.prompt_tokens)} in · ${big(st.tokens.completion_tokens)} out`) : null,
      st.time ? h("span", { class: "mono spacer" }, String(st.time).slice(11, 19)) : null), parts);
  }));
}

function filesView(files, empty) {
  if (!files?.length) return h("p", { class: "muted" }, empty);
  return h("div", { class: "overview" }, files.map((f) => h("div", {}, h("div", { class: "toolbar" }, h("span", { class: "mono", style: "color:var(--trial-ink)" }, f.path),
    h("span", { class: "muted small" }, sizeLabel(f.size))),
    f.text !== undefined ? h("pre", { class: "code scroll" }, f.text || "(empty)") : h("p", { class: "muted small" }, f.binary ? "binary file" : "too large to include"))));
}

async function trialPane(t, trials, cur, tab) {
  const cat = CATEGORIES[t.category] || CATEGORIES.harbor;
  const tabs = cat.trialTabs.map(([k]) => k).includes(tab) ? tab : "summary";
  const d = cur.detail ? await fetchGzJSON(`bundle/runs/${enc(cur.run)}/trials/${enc(cur.id)}.json.gz`).catch(() => null) : null;
  // One row per experiment (violet), its runs (amber) with a square per attempt.
  const byExp = new Map();
  for (const tr of trials) {
    if (!byExp.has(tr.experiment)) byExp.set(tr.experiment, new Map());
    const runs = byExp.get(tr.experiment);
    if (!runs.has(tr.run)) runs.set(tr.run, []);
    runs.get(tr.run).push(tr);
  }
  const expTitle = (id) => SITE.experiments.find((e) => e.id === id)?.title || id;
  const picker = h("div", { class: "picker" }, [...byExp.entries()].map(([eid, runs]) => h("div", { class: "picker-row" },
    h("a", { class: "picker-exp l-exp", href: `#/experiments/${enc(eid)}`, title: expTitle(eid) }, expTitle(eid)),
    [...runs.entries()].map(([rid, list]) => {
      const name = list[0].runLabel + (list[0].runNote ? ` · ${list[0].runNote}` : "");
      return h("span", { class: "picker-group", title: name }, h("span", { class: "lbl" }, name),
        list.map((tr) => square(tr.status, { href: `#/tasks/${enc(t.id)}/${enc(rid)}/${enc(tr.id)}/${tabs}`,
          current: tr.run === cur.run && tr.id === cur.id, title: `${name} · ${STATUS_LABEL[tr.status]}${tr.reward !== undefined ? ` ${num(tr.reward)}` : ""}`,
          onclick: () => { keepScroll = true; } })));
    }))));
  const tok = cur.tokens ? (cur.tokens.input || 0) + (cur.tokens.output || 0) : null;
  const stats = h("div", { class: "trial-stats" },
    h("span", { class: `chip status s-${cur.status}` }, STATUS_LABEL[cur.status]),
    h("span", {}, "reward ", h("b", {}, num(cur.reward))),
    tok ? h("span", {}, h("b", {}, big(tok)), " tokens") : null,
    cur.cost_usd ? h("span", {}, h("b", {}, money(cur.cost_usd))) : null,
    cur.seconds ? h("span", {}, "agent ", h("b", {}, dur(cur.seconds))) : null,
    cur.turns ? h("span", {}, h("b", {}, cur.turns), " steps") : null);
  const counts = { trajectory: d?.steps?.length, artifacts: d?.artifacts?.length, logs: d?.logs?.length };
  const base = `#/tasks/${enc(t.id)}/${enc(cur.run)}/${enc(cur.id)}`;
  const tabBar = h("div", { class: "tabs", role: "tablist" }, cat.trialTabs.map(([k, l]) => h("a", { role: "tab", href: `${base}/${k}`, "aria-selected": String(k === tabs), onclick: () => { keepScroll = true; } },
    l, counts[k] ? h("span", { class: "n" }, counts[k]) : null)));
  let body;
  if (!d) body = h("p", { class: "muted" }, cur.status === "skipped" ? "This task wasn't run in this run." : "No details were kept for this trial.");
  else if (tabs === "trajectory") body = stepsView(d);
  else if (tabs === "artifacts") body = filesView(d.artifacts, "The agent left no artifacts.");
  else if (tabs === "logs") body = filesView(d.logs, "No verifier logs.");
  else {
    const scores = Object.entries(d.rewards || cur.scores || {}).filter(([, v]) => typeof v === "number");
    body = h("div", { class: "overview" },
      d.exception ? h("div", { class: "alert bad" }, h("b", {}, d.exception.type), ": ", d.exception.message?.split("\n")[0] || "",
        d.exception.traceback ? h("details", {}, h("summary", {}, "Traceback"), h("pre", { class: "code" }, d.exception.traceback)) : null) : null,
      timeline(d),
      scores.length ? h("div", { class: "scores" }, scores.map(([k, v]) => h("div", { class: "score" }, h("div", { class: "label" }, k), h("div", { class: "value" }, num(v))))) : null,
      (d.panels || []).map(section),
      d.agent ? h("p", { class: "muted small" }, `${d.agent.name || ""} ${d.agent.version || ""}${d.agent.model_info ? ` · ${d.agent.model_info.name}` : ""}`) : null);
  }
  return h("section", { class: "panel accent role-trial" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Trial"),
    runLink(cur.run, cur.runLabel), cur.runNote ? h("span", { class: "muted small" }, cur.runNote) : null, h("span", { class: "mono muted small" }, cur.id)),
    h("div", { class: "trial-head" }, picker, stats), tabBar, h("div", { class: "trial-body" }, body));
}

let keepScroll = false;
async function viewTask(id, runId, trialId, tab) {
  const [t, idx] = await Promise.all([getJSON(`bundle/tasks/${enc(id)}/task.json`), getJSON("data/tasks.json")]);
  if (taskState.task !== id) { taskState.task = id; taskState.file = undefined; }
  const row = idx.tasks.find((x) => x.id === id) || { results: {} };
  const runs = idx.runs;
  const runIds = Object.keys(row.results).sort((a, b) => String(runs[b]?.created || "").localeCompare(String(runs[a]?.created || "")));
  const runRows = await Promise.all(runIds.map((r) => getJSON(`data/runs/${enc(r)}.json`).catch(() => null)));
  const trials = runRows.filter(Boolean).flatMap((r) => r.trial_rows.filter((x) => x.task === id)
    .map((x) => ({ ...x, run: r.id, runLabel: r.label, runNote: r.note, experiment: r.experiment })));
  const cur = trials.find((x) => x.run === runId && x.id === trialId) || trials.find((x) => x.run === runId) || trials[0];
  const right = cur ? await trialPane(t, trials, cur, tab) : h("section", { class: "panel accent role-trial" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Trial")),
    h("div", { class: "trial-body" }, h("p", { class: "muted" }, "No run has tried this task yet.")));
  show(
    h("section", { class: "page-head" }, h("div", { class: "crumbs" }, h("a", { href: "#/tasks" }, "Tasks"), "/", h("span", { class: "mono" }, t.id)),
      eyebrow("task", CATEGORIES[t.category]?.label || "Task"), h("h1", { class: "mono-title" }, t.id),
      t.title !== t.id || t.summary ? h("p", { class: "lead" }, t.title !== t.id ? t.title : "", t.title !== t.id && t.summary ? " — " : "", t.summary || "") : null,
      facetChips(t.facets, SITE.facets.length ? SITE.facets.map((f) => f.key) : null, true)),
    h("div", { class: "split" }, definitionPane(t), right));
}

// ---- runs --------------------------------------------------------------------------------------------

async function viewRuns() {
  const runs = await getJSON("data/runs.json");
  const exps = Object.fromEntries(SITE.experiments.map((e) => [e.id, e.title]));
  show(
    h("section", { class: "page-head" }, eyebrow("run", "Runs"), h("h1", {}, "Runs"),
      h("p", { class: "lead" }, "Every run, newest first. A run is one model and harness over a set of tasks, possibly several attempts each.")),
    h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Experiment"), h("th", { class: "num" }, "Reward"),
      h("th", {}, "Trials"), h("th", { class: "num" }, "Tokens"), h("th", { class: "num" }, "Cost"), h("th", {}, "Started"))),
      h("tbody", {}, runs.map((r) => h("tr", {},
        h("td", {}, h("div", { class: "title" }, runLink(r.id, r.label)), h("div", { class: "sub mono" }, r.id), r.note ? h("div", { class: "sub" }, r.note) : null),
        h("td", {}, expLink(r.experiment, exps[r.experiment] || r.experiment)),
        h("td", { class: "num role-run" }, h("span", { class: "bar-inline" }, h("span", { style: `width:${Math.round((r.reward || 0) * 100)}%;background:var(--run)` })), num(r.reward)),
        h("td", { style: "min-width:200px" }, stack(r.counts), h("div", { class: "sub mono" }, `${r.finished}/${r.trials} · ${pct(r.pass_rate)} pass`)),
        h("td", { class: "num" }, big(r.tokens)), h("td", { class: "num" }, money(r.cost_usd)), h("td", { class: "mono small" }, day(r.created))))))));
}

async function viewRun(id) {
  const r = await getJSON(`data/runs/${enc(id)}.json`);
  const exp = SITE.experiments.find((e) => e.id === r.experiment);
  const dims = Object.entries(r.scores || {});
  const search = h("input", { type: "search", class: "search", placeholder: "Search trials: task id or note", "aria-label": "Search trials" });
  const statusSel = h("select", { "aria-label": "Status" }, h("option", { value: "" }, "Status: any"), STATUS.map(([k, l]) => h("option", { value: k }, l)));
  const body = h("tbody");
  const render = () => {
    statusSel.classList.toggle("active", Boolean(statusSel.value));
    const rows = r.trial_rows.filter((t) => (!statusSel.value || t.status === statusSel.value) && matches(`${t.task} ${t.id} ${t.note || ""} ${t.error || ""}`.toLowerCase(), search.value));
    body.replaceChildren(...rows.slice(0, 1000).map((t) => h("tr", {},
      h("td", {}, square(t.status, { href: `#/tasks/${enc(t.task)}/${enc(r.id)}/${enc(t.id)}` })),
      h("td", {}, taskLink(t.task), t.id !== t.task ? h("div", { class: "sub mono" }, t.id) : null),
      h("td", { class: "num" }, num(t.reward)), h("td", { class: "num" }, t.turns ?? "–"), h("td", { class: "num" }, dur(t.seconds)),
      h("td", { class: "num" }, big(t.tokens ? (t.tokens.input || 0) + (t.tokens.output || 0) : null)),
      h("td", {}, t.error ? h("span", { class: "chip status s-error" }, t.error) : t.note ? h("span", { class: "chip" }, t.note) : null))));
  };
  search.addEventListener("input", render);
  statusSel.addEventListener("change", render);
  render();
  const report = r.report ? h("section", { class: "panel accent role-run" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Report")),
    h("div", { class: "panel-body" }, h("p", { class: "muted" }, "Loading…"))) : null;
  if (report) fetchText(`bundle/runs/${enc(r.id)}/report.md`).then((tx) => report.lastChild.replaceChildren(markdown(tx)), () => report.lastChild.replaceChildren(h("p", { class: "muted" }, "Report not found.")));
  show(
    h("section", { class: "page-head" }, h("div", { class: "crumbs" }, h("a", { href: "#/runs" }, "Runs"), "/", h("span", { class: "mono" }, r.id)),
      eyebrow("run", "Run"), h("h1", {}, r.label), r.note ? h("p", { class: "lead" }, r.note) : null,
      h("div", { class: "meta" }, exp ? h("span", {}, "in ", expLink(exp.id, exp.title)) : null, r.model ? h("span", {}, "model ", h("b", {}, r.model)) : null,
        r.agent ? h("span", {}, "agent ", h("b", {}, r.agent)) : null, r.created ? h("span", {}, "started ", h("b", {}, day(r.created))) : null,
        (r.links || []).map((l) => h("a", { href: l.url, rel: "noopener" }, l.label)))),
    h("div", { class: "stats" },
      stat("run", "Mean reward", num(r.reward), `${pct(r.pass_rate)} pass`),
      h("div", { class: "stat role-trial wide" }, h("span", { class: "label" }, "Trials"), h("span", { class: "value" }, r.finished, h("small", {}, ` / ${r.trials}`)), stack(r.counts), legend(r.counts)),
      stat("task", "Tasks", r.tasks, r.attempts > 1 ? `${r.attempts} attempts each` : null),
      stat("trial", "Median", r.median_seconds !== null ? dur(r.median_seconds) : "–", r.median_turns !== null ? `${r.median_turns} steps` : null),
      stat("run", "Cost", money(r.cost_usd), r.tokens ? `${big(r.tokens)} tokens` : null)),
    dims.length || Object.keys(r.pass_at_k || {}).length > 1 ? h("div", { class: "board-wrap" },
      dims.length ? h("section", { class: "panel accent role-run" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, "Scores by part")),
        h("div", { class: "panel-body" }, h("div", { class: "scores" }, dims.map(([k, v]) => h("div", { class: "score", style: "border-left-color:var(--run)" }, h("div", { class: "label" }, k), h("div", { class: "value" }, num(v))))))) : null,
      passAtKChart([r])) : null,
    r.breakdown.length ? h("section", {}, h("h2", {}, "By facet"), h("div", { class: "breakdowns" }, r.breakdown.map((b) =>
      h("section", { class: "panel accent role-task" }, h("div", { class: "panel-head" }, h("span", { class: "panel-title" }, b.label)),
        h("div", { class: "table-wrap", style: "border:0;border-radius:0" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Value"), h("th", { class: "num" }, "Trials"), h("th", {}, "Reward"), h("th", {}, "Results"))),
          h("tbody", {}, b.rows.map((row) => h("tr", {}, h("td", {}, h("a", { class: "l-task", href: `#/tasks?${enc(b.key)}=${enc(row.value)}&exp=${enc(r.experiment)}` }, row.value)),
            h("td", { class: "num" }, row.trials), h("td", { class: "mono" }, h("span", { class: "bar-inline" }, h("span", { style: `width:${Math.round((row.reward || 0) * 100)}%` })), num(row.reward)),
            h("td", { style: "min-width:120px" }, stack(row.counts))))))))))) : null,
    report,
    h("section", { class: "role-trial" }, h("div", { class: "toolbar" }, h("h2", {}, "Trials"), h("span", { class: "spacer" }), search, statusSel),
      h("div", { class: "table-wrap tall" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "Task"), h("th", { class: "num" }, "Reward"),
        h("th", { class: "num" }, "Steps"), h("th", { class: "num" }, "Agent time"), h("th", { class: "num" }, "Tokens"), h("th", {}, "Note"))), body))));
}

// ---- routing ------------------------------------------------------------------------------------------

function markNav(section) {
  for (const a of document.querySelectorAll(".topbar nav a")) {
    if (a.dataset.section === section) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

async function route() {
  const { parts, query } = parseHash();
  try {
    if (parts[0] === "experiments" && parts[1]) { markNav("experiments"); await viewExperiment(parts[1]); }
    else if (parts[0] === "tasks" && parts[1]) { markNav("tasks"); await viewTask(parts[1], parts[2], parts[3], parts[4]); }
    else if (parts[0] === "tasks") { markNav("tasks"); await viewTasks(query); }
    else if (parts[0] === "runs" && parts[1]) { markNav("runs"); await viewRun(parts[1]); }
    else if (parts[0] === "runs") { markNav("runs"); await viewRuns(); }
    else { markNav("experiments"); await viewHome(); }
    if (!keepScroll) window.scrollTo(0, 0);
    keepScroll = false;
  } catch (err) {
    show(h("p", { class: "alert bad" }, `Couldn't load this page: ${err.message}`), h("p", {}, h("a", { href: "#/" }, "Back to experiments")));
  }
}

(async function start() {
  try {
    SITE = await getJSON("data/site.json");
  } catch (err) {
    show(h("p", { class: "alert bad" }, `No data/site.json: build the site with \`evals-viewer build\` (${err.message}).`));
    return;
  }
  document.title = SITE.title;
  document.getElementById("site-title").textContent = SITE.title;
  document.getElementById("count-experiments").textContent = SITE.counts.experiments;
  document.getElementById("count-tasks").textContent = SITE.counts.tasks;
  document.getElementById("count-runs").textContent = SITE.counts.runs;
  document.getElementById("site-links").replaceChildren(...(SITE.links || []).map((l) => h("a", { href: l.url, rel: "noopener" }, l.label)));
  document.getElementById("generated").textContent = `generated ${day(SITE.generated)} UTC`;
  window.addEventListener("hashchange", route);
  route();
})();
