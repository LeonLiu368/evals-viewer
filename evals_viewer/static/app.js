// evals-viewer: reads data/ and blobs/, written by `evals-viewer build`.
// Routes:
//   #/                                       experiments
//   #/e/<exp>                                one experiment: runs, results by task
//   #/e/<exp>/t/<task>[/<run>/<trial>[/<tab>]]  one task's files beside a trial
//   #/e/<exp>/r/<run>                        one run
//   #/tasks?exp=…&<field>=…&q=…              every task
//   #/runs                                   every run
// Text from experiments (agent output above all) is untrusted: it is always set as text, never as HTML.
"use strict";

const app = document.getElementById("app");
const cache = new Map();
let SITE = null;

const STATUS = [["pass", "Pass"], ["partial", "Partial"], ["fail", "Fail"], ["error", "Error"], ["skipped", "Not run"]];
const STATUS_NAME = Object.fromEntries(STATUS);
const SERIES = ["#8a5a12", "#1d6b63", "#6a4c93", "#9b2f52", "#3f5f8a", "#2e7d4f"];
const GROUP_ORDER = ["About", "Prompt", "Documents", "Reference solution", "Verification", "Environment", "Task metadata", "Other files"];

// Task types. A type decides how a task's trials are shown; add one here and in evals_viewer/experiment.py TYPES.
const TYPES = {
  generic: { name: "General", tabs: [["summary", "Summary"], ["steps", "Steps"], ["artifacts", "Outputs"], ["logs", "Logs"]] },
  harbor: { name: "Harbor", tabs: [["summary", "Summary"], ["steps", "Steps"], ["artifacts", "Artifacts"], ["logs", "Verifier logs"]] },
};

// ---- helpers -------------------------------------------------------------------------------------

const SAFE_URL = /^(https?:\/\/|#|mailto:|(data|blobs|vendor)\/|blob:)/i;
function h(tag, attrs, ...kids) {
  const svg = tag === "svg" || attrs?.svg;
  const el = document.createElementNS(svg ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1999/xhtml", tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false || k === "svg") continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if ((k === "href" || k === "src") && !SAFE_URL.test(String(v))) continue; // no javascript: or data: links from experiment files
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
const big = (n) => (!n ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const money = (v) => (v ? `$${v < 1 ? v.toFixed(3) : v.toFixed(2)}` : "$0");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function dur(sec) {
  if (sec === null || sec === undefined) return "–";
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m}m ${Math.round(sec % 60)}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
function day(iso) {
  if (!iso) return "";
  const d = new Date(String(iso).length === 10 ? `${iso}T12:00:00Z` : iso);
  return isNaN(d) ? String(iso) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
const clock = (iso) => (iso ? String(iso).slice(11, 19) : "");
const size = (n) => (n === null || n === undefined ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
// Data files change with every build; ask the server each time (a cheap check when nothing changed), so a
// browser never shows an old build. Files under blobs/ are named by their contents and can be cached.
const fresh = (url) => (url.startsWith("data/") ? { cache: "no-cache" } : {});
async function getJSON(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path, fresh(path)).then((r) => { if (!r.ok) throw new Error(`${path} (HTTP ${r.status})`); return r.json(); })
      .catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
}
async function getText(url) {
  const r = await fetch(url, fresh(url));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
async function getGz(url) {
  if (!cache.has(url)) {
    const p = (async () => {
      const r = await fetch(url, fresh(url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
        return JSON.parse(await new Response(stream).text());
      }
      return JSON.parse(new TextDecoder().decode(bytes));
    })();
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return cache.get(url);
}
const show = (...nodes) => app.replaceChildren(...nodes.filter(Boolean));
function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query || "") };
}
const terms = (q) => q.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
const matches = (hay, q) => { const t = terms(q); return !t.length || t.some((x) => hay.includes(x)); };
function copyTSV(btn, header, rows) {
  const text = [header, ...rows].map((r) => r.map((v) => String(v ?? "").replace(/[\t\n]/g, " ")).join("\t")).join("\n");
  navigator.clipboard.writeText(text).then(() => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy as TSV"; }, 1500); },
    () => { btn.textContent = "Couldn't copy"; });
}
const expURL = (e) => `#/e/${enc(e)}`;
const runURL = (e, r) => `#/e/${enc(e)}/r/${enc(r)}`;
const taskURL = (e, t, r, trial, tab) => `#/e/${enc(e)}/t/${enc(t)}${r ? `/${enc(r)}/${enc(trial)}${tab ? `/${tab}` : ""}` : ""}`;
const expTitle = (id) => { const e = SITE.experiments.find((x) => x.id === id); return e ? `${e.title}${e.draft ? " (draft)" : ""}` : id; };

// ---- small parts ---------------------------------------------------------------------------------

function figure(label, value, note, wide) {
  return h("div", { class: `figure${wide ? " wide" : ""}` }, h("span", { class: "label" }, label), h("span", { class: "value" }, value),
    note ? h("span", { class: "note" }, note) : null);
}
function resultsBar(counts) {
  return h("div", { class: "results-bar", role: "img", "aria-label": STATUS.map(([k, l]) => `${counts[k] || 0} ${l.toLowerCase()}`).join(", ") },
    STATUS.map(([k]) => (counts[k] ? h("span", { class: `s-${k}`, style: `flex-grow:${counts[k]}` }) : null)));
}
function key(counts) {
  return h("ul", { class: "key" }, STATUS.filter(([k]) => counts[k]).map(([k, l]) => h("li", { class: `s-${k}` }, `${counts[k]} ${l.toLowerCase()}`)));
}
function mark(status, attrs = {}) {
  const st = status || "skipped";
  const label = attrs.label || STATUS_NAME[st];
  return h(attrs.href ? "a" : "span", { class: `mark s-${st}${attrs.current ? " current" : ""}`, title: label, "aria-label": label,
    href: attrs.href, onclick: attrs.onclick });
}
// "Household type" -> "household type", but "SNAP answer" stays as it is.
const lowerFirst = (t) => (/^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
// A short value ("no", "3", "WY") means little on its own, so it gets its field's name in front.
const bare = (v) => v.length <= 3 || /^(yes|no|true|false|unknown|none|n\/a|-?[\d.,]+%?)$/i.test(v);
function fieldValues(fields, defs) {
  const out = [];
  for (const f of defs) {
    const v = fields?.[f.key];
    if (v === undefined || v === null || v === "") continue;
    for (const x of Array.isArray(v) ? v : [v]) {
      const text = String(x);
      out.push(h("span", {}, bare(text) ? h("span", { class: "field-name" }, `${lowerFirst(f.name)} `) : null, text));
    }
  }
  return h("span", { class: "values" }, out);
}
function scoreStrip(dims) {
  return h("div", { class: "scores" }, dims.map(([k, v]) => h("div", {}, h("span", { class: "label" }, k), h("span", { class: "value" }, num(v)))));
}
function originLine(origin) {
  const out = [];
  const add = origin?.added, chg = origin?.changed, draft = origin?.draft;
  if (draft) out.push(h("span", { class: "draft" }, "not merged: ", h("a", { href: draft.url }, `#${draft.number}`), draft.author ? ` by ${draft.author}` : ""));
  if (add?.pr) out.push(h("span", {}, "added in ", h("a", { href: add.pr.url }, `#${add.pr.number}`), add.pr.author ? ` by ${add.pr.author}` : "", `, ${day(add.date)}`));
  else if (add) out.push(h("span", {}, "added ", add.commit_url ? h("a", { href: add.commit_url }, add.sha.slice(0, 7)) : add.sha.slice(0, 7), `, ${day(add.date)}`));
  if (chg?.pr) out.push(h("span", {}, "updated in ", h("a", { href: chg.pr.url }, `#${chg.pr.number}`), `, ${day(chg.date)}`));
  else if (chg) out.push(h("span", {}, `updated ${day(chg.date)}`));
  return out;
}
function sourceLink(src) {
  if (!src) return null;
  return h("span", {}, "from ", src.url ? h("a", { href: src.url }, src.name || src.url) : src.name);
}

// Two columns when there's something for the second one, otherwise the first at full width.
function twoOrOne(a, b) {
  return b ? h("div", { class: "two" }, a, b) : a;
}
function passAtK(runs) {
  const series = runs.filter((r) => Object.keys(r.pass_at_k || {}).length > 1);
  if (!series.length) return null;
  const kmax = Math.max(...series.map((r) => Object.keys(r.pass_at_k).length));
  const W = 420, H = 200, L = 40, R = 12, T = 10, B = 26;
  const x = (k) => L + ((k - 1) / Math.max(kmax - 1, 1)) * (W - L - R);
  const y = (v) => T + (1 - v) * (H - T - B);
  return h("section", { class: "chart" }, h("div", { class: "section-head" }, h("h2", {}, "Pass@k")),
    s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Pass at k for each run" },
      [0, 0.5, 1].map((v) => [s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }), s("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, `${v * 100}%`)]),
      Array.from({ length: kmax }, (_, i) => s("text", { x: x(i + 1), y: H - 6, "text-anchor": "middle" }, `k=${i + 1}`)),
      series.map((r, i) => {
        const pts = Object.entries(r.pass_at_k).map(([k, v]) => [x(+k), y(v)]);
        const c = SERIES[i % SERIES.length];
        return [s("polyline", { points: pts.map((p) => p.join(",")).join(" "), fill: "none", stroke: c, "stroke-width": 2 }),
          pts.map(([px, py], j) => s("circle", { cx: px, cy: py, r: 3, fill: c }, s("title", {}, `${r.name}: pass@${j + 1} = ${pct(Object.values(r.pass_at_k)[j])}`)))];
      })),
    h("div", { class: "legend" }, series.map((r, i) => h("span", {}, h("i", { style: `background:${SERIES[i % SERIES.length]}` }), r.name))));
}

// Markdown for task instructions, READMEs and reports: built from text nodes; links only to http(s).
function inline(text) {
  const out = [], re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    out.push(t.startsWith("`") ? h("code", {}, t.slice(1, -1)) : t.startsWith("**") ? h("strong", {}, t.slice(2, -2))
      : h("a", { href: m[2], rel: "noopener" }, t.slice(1, t.indexOf("]"))));
    last = m.index + t.length;
  }
  out.push(text.slice(last));
  return out;
}
function markdown(src) {
  const nodes = [], lines = String(src).split("\n"), blockStart = /^(#{1,6} |```|\s*([-*]|\d+\.) |\||>)/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      nodes.push(h("pre", { class: "text" }, code.join("\n")));
    } else if (/^#{1,6} /.test(line)) {
      nodes.push(h(`h${Math.min(line.indexOf(" "), 3)}`, {}, inline(line.replace(/^#+ /, ""))));
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      const ordered = /^\s*\d+\./.test(line), items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) items.push(h("li", {}, inline(lines[i].replace(/^\s*([-*]|\d+\.) /, ""))));
      i--;
      nodes.push(h(ordered ? "ol" : "ul", {}, items));
    } else if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) if (!/^\|[\s|:-]+\|?$/.test(lines[i])) rows.push(lines[i].replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      i--;
      if (rows.length) nodes.push(h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, rows[0].map((c) => h("th", {}, inline(c))))),
        h("tbody", {}, rows.slice(1).map((r) => h("tr", {}, r.map((c) => h("td", {}, inline(c)))))))));
    } else if (line.startsWith(">")) {
      nodes.push(h("p", { class: "quiet" }, inline(line.replace(/^>\s?/, ""))));
    } else if (line.trim()) {
      const para = [line];
      for (; i + 1 < lines.length && lines[i + 1].trim() && !blockStart.test(lines[i + 1]); i++) para.push(lines[i + 1]);
      nodes.push(h("p", {}, inline(para.join(" "))));
    }
  }
  return h("div", { class: "prose" }, nodes);
}

// Panels a trial can carry (see docs/experiment-format.md): pairs | list | markdown | text | table.
function panel(p) {
  const title = p.title ? h("h3", {}, p.title) : null;
  let body;
  if (p.kind === "kv" || p.kind === "pairs") body = h("dl", { class: "pairs" }, (p.items || []).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))]));
  else if (p.kind === "list") body = h("ul", { class: "prose" }, (p.items || []).map((x) => h("li", {}, String(x))));
  else if (p.kind === "markdown") body = markdown(p.text || "");
  else if (p.kind === "table") {
    body = h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, (p.columns || []).map((c) => h("th", {}, c)))),
      h("tbody", {}, (p.rows || []).map((r) => h("tr", {}, r.map((c) => {
        const cell = c && typeof c === "object" ? c : { text: c };
        return h("td", {}, cell.status ? h("span", { class: `status s-${cell.status}` }, cell.text ?? "") : String(cell.text ?? ""));
      }))))));
  } else body = h("p", {}, String(p.text ?? ""));
  return h("section", {}, title, body);
}

// ---- experiments ---------------------------------------------------------------------------------

function entry(e) {
  return h("article", { class: "entry" },
    h("div", {}, h("h2", {}, h("a", { href: expURL(e.id) }, e.title)),
      e.description ? h("p", { class: "desc" }, e.description.split("\n")[0]) : null,
      h("p", { class: "byline" }, h("span", {}, TYPES[e.type]?.name || e.type), sourceLink(e.source),
        h("span", {}, plural(e.task_count, "task")), h("span", {}, plural(e.runs.length, "run")), originLine(e.origin))),
    h("div", { class: "tally" }, h("div", {}, h("span", { class: "big" }, num(e.reward)), " mean reward"),
      e.best && e.runs.length > 1 ? h("div", { class: "quiet small" }, `best: ${e.best}`) : null,
      resultsBar(e.counts), key(e.counts)));
}

async function viewHome() {
  const exps = await getJSON("data/experiments.json");
  const merged = exps.filter((e) => !e.draft), drafts = exps.filter((e) => e.draft);
  show(
    h("section", { class: "page-head" }, h("h1", {}, SITE.title), SITE.description ? h("p", { class: "lede" }, SITE.description) : null,
      h("p", { class: "byline" }, h("span", {}, plural(exps.length, "experiment")), h("span", {}, plural(SITE.counts.runs, "run")),
        h("span", {}, `${SITE.counts.trials.toLocaleString()} trials`))),
    merged.length ? h("div", { class: "entries" }, merged.map(entry)) : null,
    drafts.length ? h("section", { class: "drafts" }, h("div", { class: "section-head" }, h("h2", {}, "Not merged yet"),
      h("span", { class: "aside" }, "from open pull requests, before review")), h("div", { class: "entries" }, drafts.map(entry))) : null,
    exps.length ? null : h("p", { class: "quiet" }, "No experiments yet. ", SITE.repo
      ? h("a", { href: `https://github.com/${SITE.repo}/blob/main/docs/publishing.md` }, "How to add one")
      : "docs/publishing.md says how to add one", "."));
}

async function viewExperiment(id) {
  const x = await getJSON(`data/e/${enc(id)}.json`);
  const board = x.leaderboard;
  const tokens = board.reduce((n, b) => n + (b.tokens || 0), 0);
  const dims = [...new Set(board.flatMap((b) => Object.keys(b.scores || {})))];
  show(
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), " / ", x.id),
      h("h1", {}, x.title), x.description ? h("p", { class: "lede" }, x.description) : null,
      h("p", { class: "byline" }, h("span", {}, `${TYPES[x.type]?.name || x.type} tasks`), sourceLink(x.source), originLine(x.origin)),
      x.draft ? h("p", { class: "notice draft-note" }, "This experiment is in an open pull request and hasn't been reviewed or merged. It may change.") : null),
    h("div", { class: "figures" },
      figure("Mean reward", num(x.reward), x.pass_rate !== null ? `${pct(x.pass_rate)} of trials pass` : null),
      h("div", { class: "figure wide" }, h("span", { class: "label" }, "Trials"),
        h("span", { class: "value" }, x.finished.toLocaleString(), h("small", {}, ` of ${x.trials.toLocaleString()} ran`)), resultsBar(x.counts), key(x.counts)),
      figure("Tasks", x.task_count, x.attempts > 1 ? `up to ${x.attempts} attempts each` : null),
      figure("Cost", money(x.cost_usd), tokens ? `${big(tokens)} tokens` : null)),
    twoOrOne(h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Runs"), h("span", { class: "aside" }, "ranked by mean reward")),
      h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Harness"), h("th", { class: "num" }, "Mean reward"),
        h("th", { class: "num" }, "Pass"), h("th", {}, "Trials"), dims.map((d) => h("th", { class: "num" }, d)), h("th", {}, "Date"))),
        h("tbody", {}, board.map((b) => h("tr", {},
          h("td", {}, h("a", { class: "run-link name", href: runURL(x.id, b.id) }, b.name), b.note ? h("div", { class: "sub" }, b.note) : null,
            b.model && b.model !== b.name ? h("div", { class: "sub mono" }, b.model) : null),
          h("td", {}, b.harness || "–"),
          h("td", { class: "num" }, h("span", { class: "bar" }, h("span", { style: `width:${Math.round((b.reward || 0) * 100)}%` })), num(b.reward)),
          h("td", { class: "num" }, pct(b.pass_rate)),
          h("td", { style: "min-width:120px" }, resultsBar(b.counts), h("div", { class: "sub" }, `${b.finished} of ${b.trials}`)),
          dims.map((d) => h("td", { class: "num" }, num(b.scores?.[d]))),
          h("td", { class: "small nowrap" }, day(b.date)))))))),
      passAtK(board)),
    gridSection(x, board));
}

function gridSection(x, board) {
  const defs = x.fields || [], keys = defs.map((f) => f.key);
  const search = h("input", { type: "search", class: "search", placeholder: "Search tasks (separate several with commas)", "aria-label": "Search tasks" });
  const shown = new Set(STATUS.map(([k]) => k));
  const checks = STATUS.map(([k, l]) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true,
    onchange: (e) => { if (e.target.checked) shown.add(k); else shown.delete(k); render(); } }), h("span", { class: `mark s-${k}` }), l));
  const views = [["all", "All tasks"], ["failed", "Any failed"], ["all_failed", "All failed"], ["error", "Any error"], ["differ", "Runs disagree"]];
  let view = "all";
  const viewBtns = views.map(([k, l]) => h("button", { type: "button", "aria-pressed": String(k === "all"),
    onclick: (e) => { view = k; viewBtns.forEach((b) => b.setAttribute("aria-pressed", "false")); e.currentTarget.setAttribute("aria-pressed", "true"); render(); } }, l));
  const cols = new Set(board.map((b) => b.id));
  const colLabel = h("span", {});
  const columns = h("details", { class: "menu" }, h("summary", { class: "btn" }, colLabel),
    h("div", { class: "menu-body" }, board.map((b) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true,
      onchange: (e) => { if (e.target.checked) cols.add(b.id); else cols.delete(b.id); render(); } }), b.name, b.note ? h("span", { class: "quiet small" }, ` (${b.note})`) : null))));
  const count = h("span", { class: "count", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy as TSV");
  const head = h("thead"), body = h("tbody");
  let visible = [];
  const failed = (c) => c.status === "fail" || c.status === "error";
  function keep(row, runs) {
    const cells = runs.flatMap((b) => row.cells[b.id] || []);
    if (view === "failed" && !cells.some(failed)) return false;
    if (view === "all_failed" && !(cells.length && cells.every(failed))) return false;
    if (view === "error" && !cells.some((c) => c.status === "error")) return false;
    if (view === "differ" && new Set(cells.map((c) => c.status === "pass")).size < 2) return false;
    if (shown.size < STATUS.length && !cells.some((c) => shown.has(c.status))) return false;
    const fields = keys.flatMap((k) => [].concat(row.fields?.[k] ?? []).map(String));
    return matches([row.task, row.title, ...fields].join(" ").toLowerCase(), search.value);
  }
  function render() {
    const runs = board.filter((b) => cols.has(b.id));
    colLabel.textContent = `Runs shown: ${runs.length} of ${board.length}`;
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), runs.map((b) => h("th", { class: "run-col" }, h("a", { href: runURL(x.id, b.id) }, b.name),
      b.note ? h("div", { class: "sub" }, b.note) : null))));
    visible = x.rows.filter((r) => keep(r, runs));
    count.textContent = `${visible.length} of ${x.rows.length} tasks`;
    body.replaceChildren(...visible.slice(0, 1000).map((row) => h("tr", {},
      h("td", { style: "min-width:260px" }, h("a", { class: "task-link name", href: taskURL(x.id, row.task) }, row.title),
        row.title !== row.task ? h("div", { class: "sub mono" }, row.task) : null, h("div", {}, fieldValues(row.fields, defs))),
      runs.map((b) => {
        const cells = row.cells[b.id] || [];
        if (!cells.length) return h("td", { class: "quiet" }, "–");
        const rw = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return h("td", {}, h("div", { class: "cell" }, h("span", { class: "marks" }, cells.map((c) => mark(c.status, {
          href: taskURL(x.id, row.task, b.id, c.id), label: `${STATUS_NAME[c.status]}${c.reward !== undefined ? `, reward ${num(c.reward)}` : ""}${c.note ? `, ${c.note}` : ""}` }))),
          rw.length ? h("span", { class: "r" }, num(rw.reduce((a, v) => a + v, 0) / rw.length)) : null));
      }))));
  }
  copy.addEventListener("click", () => {
    const runs = board.filter((b) => cols.has(b.id));
    copyTSV(copy, ["task", "title", ...keys, ...runs.flatMap((b) => [`${b.name} result`, `${b.name} reward`])],
      visible.map((r) => [r.task, r.title, ...keys.map((k) => [].concat(r.fields?.[k] ?? []).join(" ")), ...runs.flatMap((b) => {
        const cells = r.cells[b.id] || [], rw = cells.map((c) => c.reward).filter((v) => v !== undefined);
        return [cells.map((c) => c.status).join(" "), rw.length ? (rw.reduce((a, v) => a + v, 0) / rw.length).toFixed(4) : ""];
      })]));
  });
  search.addEventListener("input", render);
  render();
  return h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Results by task"), count),
    h("div", { class: "controls" }, search, columns, copy),
    h("div", { class: "controls" }, h("span", { class: "seg", role: "group", "aria-label": "Which tasks" }, viewBtns)),
    h("div", { class: "controls" }, h("span", { class: "label" }, "Show results:"), checks),
    h("div", { class: "table tall" }, h("table", {}, head, body)));
}

// ---- every task ------------------------------------------------------------------------------------

async function viewTasks(query) {
  const [tasks, runs] = await Promise.all([getJSON("data/tasks.json"), getJSON("data/runs.json")]);
  const runInfo = Object.fromEntries(runs.map((r) => [`${r.experiment}/${r.id}`, r]));
  const expSel = h("select", { "aria-label": "Experiment" }, h("option", { value: "" }, "All experiments"),
    SITE.experiments.map((e) => h("option", { value: e.id, selected: query.get("exp") === e.id }, e.title)));
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search tasks (separate several with commas)", "aria-label": "Search tasks" });
  const resultSel = h("select", { "aria-label": "Latest result" }, h("option", { value: "" }, "Any latest result"),
    STATUS.map(([k, l]) => h("option", { value: k, selected: query.get("result") === k }, `Latest result: ${l.toLowerCase()}`)));
  const fieldBox = h("span", { class: "controls" });
  const count = h("span", { class: "count", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy as TSV");
  const head = h("thead"), body = h("tbody");
  let selects = [], visible = [];
  const fieldsFor = (exp) => {
    const lists = exp ? [SITE.experiments.find((e) => e.id === exp)?.fields || []] : SITE.experiments.map((e) => e.fields || []);
    const seen = new Map();
    for (const list of lists) for (const f of list) if (!seen.has(f.key)) seen.set(f.key, f);
    return [...seen.values()];
  };
  function buildFieldSelects() {
    const pool = tasks.filter((t) => !expSel.value || t.experiment === expSel.value);
    selects = fieldsFor(expSel.value).map((f) => {
      const vals = [...new Set(pool.flatMap((t) => [].concat(t.fields?.[f.key] ?? []).map(String)))].sort();
      return h("select", { "aria-label": f.name, "data-key": f.key, onchange: render }, h("option", { value: "" }, `Any ${lowerFirst(f.name)}`),
        vals.map((v) => h("option", { value: v, selected: query.get(f.key) === v }, v)));
    }).filter((sel) => sel.options.length > 1);
    fieldBox.replaceChildren(...selects);
  }
  function latest(t) {
    const ids = Object.keys(t.results).sort((a, b) => String(runInfo[`${t.experiment}/${b}`]?.date || "").localeCompare(String(runInfo[`${t.experiment}/${a}`]?.date || "")));
    return ids.length ? t.results[ids[0]][0][0] : null;
  }
  function render() {
    for (const sel of [expSel, resultSel, ...selects]) sel.classList.toggle("set", Boolean(sel.value));
    visible = tasks.filter((t) => {
      if (expSel.value && t.experiment !== expSel.value) return false;
      for (const sel of selects) if (sel.value && ![].concat(t.fields?.[sel.dataset.key] ?? []).map(String).includes(sel.value)) return false;
      if (resultSel.value && latest(t) !== resultSel.value) return false;
      return matches([t.id, t.title, t.summary || "", t.experiment, ...Object.values(t.fields || {}).flat().map(String)].join(" ").toLowerCase(), search.value);
    });
    count.textContent = `${visible.length.toLocaleString()} of ${tasks.length.toLocaleString()} tasks`;
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), expSel.value ? null : h("th", {}, "Experiment"), h("th", {}, "Details"), h("th", {}, "Results")));
    body.replaceChildren(...visible.slice(0, 600).map((t) => {
      const defs = SITE.experiments.find((e) => e.id === t.experiment)?.fields || [];
      return h("tr", {},
        h("td", { style: "min-width:240px" }, h("a", { class: "task-link name", href: taskURL(t.experiment, t.id) }, t.title),
          t.summary ? h("div", { class: "sub" }, t.summary) : null),
        expSel.value ? null : h("td", {}, h("a", { class: "exp-link", href: expURL(t.experiment) }, expTitle(t.experiment))),
        h("td", {}, fieldValues(t.fields, defs)),
        h("td", {}, h("span", { class: "marks" }, Object.entries(t.results).flatMap(([rid, cells]) => cells.map(([st, rw, trial]) =>
          mark(st, { href: taskURL(t.experiment, t.id, rid, trial), label: `${runInfo[`${t.experiment}/${rid}`]?.name || rid}: ${STATUS_NAME[st]}${rw !== null && rw !== undefined ? `, reward ${num(rw)}` : ""}` }))))));
    }));
  }
  copy.addEventListener("click", () => copyTSV(copy, ["experiment", "task", "title"], visible.map((t) => [t.experiment, t.id, t.title])));
  expSel.addEventListener("change", () => { buildFieldSelects(); render(); });
  resultSel.addEventListener("change", render);
  search.addEventListener("input", render);
  buildFieldSelects();
  render();
  show(
    h("section", { class: "page-head" }, h("h1", {}, "Tasks")),
    h("section", {}, h("div", { class: "controls" }, search, copy),
      h("div", { class: "controls" }, expSel, fieldBox, resultSel, count),
      h("div", { class: "table tall" }, h("table", {}, head, body)),
      visible.length > 600 ? h("p", { class: "quiet small" }, "Showing the first 600. Narrow the search to see the rest.") : null));
}

// ---- one task --------------------------------------------------------------------------------------

let pdfjs = null;
function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "vendor/pdfjs/pdf.min.js";
      sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js"; resolve(window.pdfjsLib); };
      sc.onerror = () => { pdfjs = null; reject(new Error("the PDF renderer didn't load")); };
      document.head.append(sc);
    });
  }
  return pdfjs;
}
function pdfView(url, name, bar) {
  const pages = h("div", { class: "pdf-pages" }, h("p", { class: "quiet" }, "Drawing the PDF…"));
  let asText = false, doc = null;
  const btns = [["Page", false], ["Text", true]].map(([l, v]) => h("button", { type: "button", "aria-pressed": String(asText === v),
    onclick: () => { asText = v; btns.forEach((b, i) => b.setAttribute("aria-pressed", String(Boolean(i) === asText))); draw(); } }, l));
  bar.append(h("span", { class: "seg" }, btns));
  async function draw() {
    if (!doc) return;
    const out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if (asText) {
        const content = await page.getTextContent();
        let y = null; const parts = [];
        for (const it of content.items) { const iy = Math.round(it.transform[5]); if (y !== null && Math.abs(iy - y) > 2) parts.push("\n"); else if (parts.length) parts.push(" "); parts.push(it.str); y = iy; }
        out.push(h("pre", { class: "text" }, `Page ${n}\n\n${parts.join("").replace(/ +/g, " ")}`));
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
    .catch((e) => pages.replaceChildren(h("p", { class: "notice s-fail" }, `Couldn't draw this PDF (${e.message}). `, h("a", { href: url }, "Download it"))));
  return pages;
}

function fileView(t, f) {
  const bar = h("div", { class: "viewer-bar" }, h("span", { class: "path" }, f ? f.path : "About this task"), f ? h("span", { class: "quiet" }, size(f.size)) : null);
  const right = h("span", { class: "right" });
  bar.append(right);
  const body = h("div", { class: "viewer-body" });
  if (!f) {
    const readme = t.files.find((x) => x.path === "README.md" && x.blob);
    body.append(...[h("h2", {}, t.title), t.summary ? h("p", {}, t.summary) : null,
      Object.keys(t.fields || {}).length ? h("dl", { class: "pairs" }, Object.entries(t.fields).flatMap(([k, v]) =>
        [h("dt", {}, (SITE.experiments.find((e) => e.id === t.experiment)?.fields || []).find((x) => x.key === k)?.name || k), h("dd", {}, [].concat(v).join(", "))])) : null].filter(Boolean));
    if (t.prompt) body.append(h("h3", {}, "Prompt"), markdown(t.prompt));
    if (t.reference) body.append(h("h3", {}, "Reference answer"), markdown(t.reference));
    if (readme) getText(`blobs/${enc(readme.blob)}`).then((tx) => body.append(markdown(tx)), () => null);
    return [bar, body];
  }
  if (!f.blob) { body.append(h("p", { class: "notice" }, "This file is over 5 MB, so it isn't included.")); return [bar, body]; }
  const url = `blobs/${enc(f.blob)}`;
  if (f.kind === "pdf") { body.append(pdfView(url, f.path, right)); right.append(h("a", { href: url, download: f.path.split("/").pop() }, "Download")); return [bar, body]; }
  if (f.kind === "image") { body.append(h("img", { src: url, alt: f.path, style: "max-width:100%" })); return [bar, body]; }
  let raw = f.kind !== "markdown", text = "";
  const render = () => body.replaceChildren(raw ? h("pre", { class: "text" }, text) : markdown(text));
  if (f.kind === "markdown") {
    const btns = [["Formatted", false], ["Source", true]].map(([l, v]) => h("button", { type: "button", "aria-pressed": String(raw === v),
      onclick: () => { raw = v; btns.forEach((b, i) => b.setAttribute("aria-pressed", String(raw === Boolean(i)))); render(); } }, l));
    right.append(h("span", { class: "seg" }, btns));
  }
  right.append(h("a", { href: url, target: "_blank", rel: "noopener" }, "Open raw"));
  body.append(h("p", { class: "quiet" }, "Loading…"));
  getText(url).then((tx) => { text = tx; render(); }, (e) => body.replaceChildren(h("p", { class: "notice s-fail" }, `Couldn't load ${f.path}: ${e.message}`)));
  return [bar, body];
}

const fileState = { key: null, path: undefined };
function filesPane(t) {
  const list = h("nav", { class: "file-list", "aria-label": "Task files" });
  const viewer = h("div", { class: "viewer" });
  const groups = new Map([["About", [null]]]);
  for (const f of t.files) { if (!groups.has(f.group)) groups.set(f.group, []); groups.get(f.group).push(f); }
  const order = [...groups.keys()].sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 50) - (GROUP_ORDER.indexOf(b) + 1 || 50));
  const common = (files) => { // the folder every file in a group shares, dropped so names stay short
    const paths = files.filter(Boolean).map((f) => f.path);
    if (!paths.length) return "";
    let p = paths[0].slice(0, paths[0].lastIndexOf("/") + 1);
    while (p && !paths.every((x) => x.startsWith(p))) p = p.slice(0, p.slice(0, -1).lastIndexOf("/") + 1);
    return paths.length === 1 ? p : p;
  };
  function open(f) {
    fileState.path = f ? f.path : null;
    for (const b of list.querySelectorAll("button")) b.setAttribute("aria-current", String(b.dataset.path === (f ? f.path : "")));
    viewer.replaceChildren(...fileView(t, f));
  }
  for (const g of order) {
    const files = groups.get(g), pre = common(files);
    list.append(h("div", { class: "file-group" }, h("h3", {}, g), files.map((f) => f
      ? h("button", { type: "button", "data-path": f.path, title: f.path, onclick: () => open(f) }, h("span", {}, f.path.slice(pre.length) || f.path), h("span", {}, size(f.size)))
      : h("button", { type: "button", "data-path": "", onclick: () => open(null) }, h("span", {}, "Overview"), h("span", {})))));
  }
  const pick = t.files.find((f) => f.path === fileState.path)
    || (fileState.path === null ? null : t.files.find((f) => f.group === "Prompt") || t.files.find((f) => f.path === "instruction.md"));
  open(pick || null);
  return h("section", { class: "pane" }, h("div", { class: "pane-head" }, h("span", { class: "kind task" }, "Task"), h("h2", {}, t.files.length ? "Files" : "The task")),
    h("div", { class: `files${t.files.length ? "" : " no-files"}` }, t.files.length ? list : null, viewer));
}

function timeline(d) {
  const phases = (d.phases || []).filter((p) => p.started_at && p.finished_at);
  if (!phases.length) return null;
  const start = Date.parse(d.started_at || phases[0].started_at), end = Date.parse(d.finished_at || phases[phases.length - 1].finished_at);
  const span = Math.max(end - start, 1);
  return h("section", { class: "timeline" }, h("h3", {}, "Timeline"),
    h("ol", {}, phases.map((p) => h("li", { class: `p-${p.key || "other"}` }, h("span", {}, p.label), h("span", { class: "num quiet" }, dur(p.seconds))))),
    h("div", { class: "track" }, phases.map((p) => h("span", { class: `p-${p.key || "other"}`, title: `${p.label}: ${dur(p.seconds)}`,
      style: `left:${((Date.parse(p.started_at) - start) / span) * 100}%;width:${Math.max(((Date.parse(p.finished_at) - Date.parse(p.started_at)) / span) * 100, 0.6)}%` }))),
    h("p", { class: "quiet small" }, `${day(d.started_at)}, ${clock(d.started_at)} to ${clock(d.finished_at)} UTC (${dur((end - start) / 1000)})`));
}

function stepsView(d) {
  if (!d.steps?.length) return h("p", { class: "quiet" }, "No steps were recorded for this trial.");
  return h("ol", { class: "steps" }, d.steps.map((st, i) => {
    const who = ["agent", "user", "system"].includes(st.source) ? st.source : "system";
    const body = [];
    if (st.analysis || st.plan) {
      body.push(h("div", { class: "thought" }, st.analysis ? h("p", {}, h("b", {}, "Analysis"), st.analysis) : null, st.plan ? h("p", {}, h("b", {}, "Plan"), st.plan) : null));
    } else if (st.message) {
      const pre = h("pre", { class: "text" }, st.message);
      body.push(st.message.length > 700 ? h("details", {}, h("summary", {}, `${i === 0 && who === "user" ? "Prompt" : "Message"} (${st.message.length.toLocaleString()} characters)`), pre) : pre);
    }
    if (st.reasoning) body.push(h("details", {}, h("summary", {}, "Reasoning"), h("pre", { class: "text" }, st.reasoning)));
    for (const c of st.calls || []) {
      const keys = c.args && (c.args.keystrokes ?? c.args.command ?? c.args.cmd);
      body.push(h("pre", { class: "cmd" }, keys !== undefined ? String(keys).replace(/\n$/, "") : `${c.name}(${JSON.stringify(c.args)})`));
    }
    for (const o of st.output || []) body.push(o.length > 1500 ? h("details", {}, h("summary", {}, `Output (${o.length.toLocaleString()} characters)`), h("pre", { class: "out" }, o)) : h("pre", { class: "out" }, o));
    if (st.done) body.push(h("p", { class: "quiet small" }, "The agent marked the task done here."));
    const tok = st.tokens?.prompt_tokens || st.tokens?.completion_tokens ? `${big(st.tokens.prompt_tokens)} in, ${big(st.tokens.completion_tokens)} out` : null;
    return h("li", { class: `step ${who}` }, h("div", { class: "step-who" }, h("b", {}, who === "user" ? "Prompt" : who === "agent" ? "Agent" : "System"),
      `step ${st.id ?? i + 1}`, st.time ? h("div", {}, clock(st.time)) : null, tok ? h("div", {}, tok) : null), h("div", { class: "step-body" }, body));
  }));
}

function filesList(files, empty) {
  if (!files?.length) return h("p", { class: "quiet" }, empty);
  return h("div", { style: "display:grid;gap:16px" }, files.map((f) => h("section", {}, h("p", { class: "mono" }, f.path, " ", h("span", { class: "quiet" }, size(f.size))),
    f.text !== undefined ? h("pre", { class: "text short" }, f.text || "(empty)") : h("p", { class: "quiet small" }, f.binary ? "A binary file." : "Too large to include."))));
}

async function trialPane(t, trials, cur, tab) {
  const type = TYPES[t.type] || TYPES.harbor;
  const tabNow = type.tabs.some(([k]) => k === tab) ? tab : "summary";
  const d = cur.detail ? await getGz(`data/e/${enc(t.experiment)}/r/${enc(cur.run)}/trials/${enc(cur.id)}.json.gz`).catch(() => null) : null;
  const byRun = new Map();
  for (const tr of trials) { if (!byRun.has(tr.run)) byRun.set(tr.run, []); byRun.get(tr.run).push(tr); }
  const picker = h("div", { class: "picker" }, h("div", { class: "picker-runs" }, [...byRun.entries()].map(([rid, list]) =>
    h("span", { class: `picker-run${rid === cur.run ? " current" : ""}`, title: list[0].runNote || "" }, list[0].runName,
      h("span", { class: "marks" }, list.map((tr) => mark(tr.status, { href: taskURL(t.experiment, t.id, rid, tr.id, tabNow), current: tr.run === cur.run && tr.id === cur.id,
        label: `${list[0].runName}: ${STATUS_NAME[tr.status]}${tr.reward !== undefined ? `, reward ${num(tr.reward)}` : ""}`, onclick: () => { keepScroll = true; } })))))));
  const tok = cur.tokens ? (cur.tokens.input || 0) + (cur.tokens.output || 0) : null;
  const numbers = h("div", { class: "trial-numbers" }, h("span", { class: `status s-${cur.status}` }, STATUS_NAME[cur.status]),
    h("span", {}, "reward ", h("b", {}, num(cur.reward))), cur.turns ? h("span", {}, h("b", {}, cur.turns), " steps") : null,
    cur.seconds ? h("span", {}, "agent time ", h("b", {}, dur(cur.seconds))) : null, tok ? h("span", {}, h("b", {}, big(tok)), " tokens") : null,
    cur.cost_usd ? h("span", {}, h("b", {}, money(cur.cost_usd))) : null);
  const counts = { steps: d?.steps?.length, artifacts: d?.artifacts?.length, logs: d?.logs?.length };
  const tabs = h("div", { class: "tabs", role: "tablist" }, type.tabs.map(([k, l]) => h("a", { role: "tab", href: taskURL(t.experiment, t.id, cur.run, cur.id, k),
    "aria-selected": String(k === tabNow), onclick: () => { keepScroll = true; } }, l, counts[k] ? h("span", { class: "n" }, counts[k]) : null)));
  let body;
  if (!d) body = h("p", { class: "quiet" }, cur.status === "skipped" ? "This run didn't get to this task." : "No details were kept for this trial.");
  else if (tabNow === "steps") body = stepsView(d);
  else if (tabNow === "artifacts") body = filesList(d.artifacts, "No files were kept from this trial.");
  else if (tabNow === "logs") body = filesList(d.logs, "No logs were kept for this trial.");
  else {
    const rewards = Object.entries(d.rewards || {}).filter(([, v]) => typeof v === "number");
    body = h("div", { style: "display:grid;gap:22px" },
      d.exception ? h("div", { class: "notice s-fail" }, h("b", {}, d.exception.type), `: ${(d.exception.message || "").split("\n")[0]}`,
        d.exception.traceback ? h("details", {}, h("summary", {}, "Traceback"), h("pre", { class: "text" }, d.exception.traceback)) : null) : null,
      timeline(d),
      rewards.length ? h("section", {}, h("h3", {}, "Verifier rewards"), h("dl", { class: "pairs" }, rewards.flatMap(([k, v]) => [h("dt", {}, k), h("dd", { class: "num" }, num(v))]))) : null,
      (d.panels || []).map(panel),
      d.agent ? h("p", { class: "quiet small" }, [d.agent.name, d.agent.version, d.agent.model_info?.name].filter(Boolean).join(" · ")) : null);
  }
  return h("section", { class: "pane" }, h("div", { class: "pane-head" }, h("span", { class: "kind trial" }, "Trial"),
    h("h2", {}, h("a", { class: "run-link", href: runURL(t.experiment, cur.run) }, cur.runName)), cur.runNote && !cur.runName.includes(cur.runNote) ? h("span", { class: "quiet small" }, cur.runNote) : null),
    h("div", { class: "trial-top" }, picker, numbers), tabs, h("div", { class: "trial-body" }, body));
}

let keepScroll = false;
async function viewTask(exp, id, runId, trialId, tab) {
  const [t, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/t/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  if (fileState.key !== `${exp}/${id}`) { fileState.key = `${exp}/${id}`; fileState.path = undefined; }
  const runs = await Promise.all(x.leaderboard.map((b) => getJSON(`data/e/${enc(exp)}/r/${enc(b.id)}.json`).catch(() => null)));
  // Runs that share a name (the same model run twice) are told apart by their note, or failing that their date.
  const named = runs.filter(Boolean).reduce((m, r) => m.set(r.name, (m.get(r.name) || 0) + 1), new Map());
  const label = (r) => (named.get(r.name) > 1 ? `${r.name} (${r.note || day(r.date)})` : r.name);
  const trials = runs.filter(Boolean).flatMap((r) => r.trial_rows.filter((tr) => tr.task === id).map((tr) => ({ ...tr, run: r.id, runName: label(r), runNote: r.note })));
  const cur = trials.find((tr) => tr.run === runId && tr.id === trialId) || trials.find((tr) => tr.run === runId) || trials[0];
  const right = cur ? await trialPane(t, trials, cur, tab)
    : h("section", { class: "pane" }, h("div", { class: "pane-head" }, h("span", { class: "kind trial" }, "Trial")), h("div", { class: "trial-body" }, h("p", { class: "quiet" }, "No run has tried this task yet.")));
  show(
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), " / ", h("a", { href: expURL(exp) }, x.title), " / ", t.id),
      h("h1", {}, t.title), t.summary ? h("p", { class: "lede" }, t.summary) : null,
      h("p", { class: "byline" }, h("span", { class: "mono" }, t.id), fieldValues(t.fields, x.fields || []))),
    h("div", { class: "task-split" }, filesPane(t), right));
}

// ---- runs --------------------------------------------------------------------------------------------

async function viewRuns() {
  const runs = await getJSON("data/runs.json");
  show(
    h("section", { class: "page-head" }, h("h1", {}, "Runs")),
    h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Experiment"), h("th", {}, "Harness"),
      h("th", { class: "num" }, "Mean reward"), h("th", {}, "Results"), h("th", { class: "num" }, "Tokens"), h("th", { class: "num" }, "Cost"), h("th", {}, "Date"))),
      h("tbody", {}, runs.map((r) => h("tr", {},
        h("td", {}, h("a", { class: "run-link name", href: runURL(r.experiment, r.id) }, r.name), r.note ? h("div", { class: "sub" }, r.note) : null),
        h("td", {}, h("a", { class: "exp-link", href: expURL(r.experiment) }, expTitle(r.experiment))),
        h("td", {}, r.harness || "–"),
        h("td", { class: "num" }, h("span", { class: "bar" }, h("span", { style: `width:${Math.round((r.reward || 0) * 100)}%` })), num(r.reward)),
        h("td", { style: "min-width:150px" }, resultsBar(r.counts), h("div", { class: "sub" }, `${r.finished} of ${r.trials} ran, ${pct(r.pass_rate)} pass`)),
        h("td", { class: "num" }, big(r.tokens)), h("td", { class: "num" }, money(r.cost_usd)), h("td", { class: "small nowrap" }, day(r.date))))))));
}

async function viewRun(exp, id) {
  const [r, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/r/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  const search = h("input", { type: "search", class: "search", placeholder: "Search trials by task or note", "aria-label": "Search trials" });
  const statusSel = h("select", { "aria-label": "Result" }, h("option", { value: "" }, "Any result"), STATUS.map(([k, l]) => h("option", { value: k }, l)));
  const body = h("tbody");
  const titles = Object.fromEntries(x.rows.map((row) => [row.task, row.title]));
  const render = () => {
    statusSel.classList.toggle("set", Boolean(statusSel.value));
    const rows = r.trial_rows.filter((t) => (!statusSel.value || t.status === statusSel.value) && matches(`${t.task} ${titles[t.task] || ""} ${t.note || ""} ${t.error || ""}`.toLowerCase(), search.value));
    body.replaceChildren(...rows.slice(0, 1000).map((t) => h("tr", {},
      h("td", {}, mark(t.status, { href: taskURL(exp, t.task, r.id, t.id) })),
      h("td", {}, h("a", { class: "task-link", href: taskURL(exp, t.task, r.id, t.id) }, titles[t.task] || t.task), titles[t.task] && titles[t.task] !== t.task ? h("div", { class: "sub mono" }, t.task) : null),
      h("td", { class: "num" }, num(t.reward)), h("td", { class: "num" }, t.turns ?? "–"), h("td", { class: "num" }, dur(t.seconds)),
      h("td", { class: "num" }, big(t.tokens ? (t.tokens.input || 0) + (t.tokens.output || 0) : null)),
      h("td", { class: "small" }, t.error || t.note || ""))));
  };
  search.addEventListener("input", render);
  statusSel.addEventListener("change", render);
  render();
  const report = r.report ? h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Report")), h("p", { class: "quiet" }, "Loading…")) : null;
  if (report) getText(`data/e/${enc(exp)}/r/${enc(id)}/report.md`).then((tx) => report.lastChild.replaceWith(markdown(tx)), () => report.lastChild.replaceWith(h("p", { class: "quiet" }, "The report is missing.")));
  const dims = Object.entries(r.scores || {});
  show(
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), " / ", h("a", { href: expURL(exp) }, x.title), " / ", r.id),
      h("h1", {}, r.name), r.note ? h("p", { class: "lede" }, r.note) : null,
      h("p", { class: "byline" }, r.model ? h("span", { class: "mono" }, r.model) : null, r.harness ? h("span", {}, r.harness) : null,
        r.date ? h("span", {}, day(r.date)) : null, (r.links || []).map((l) => h("a", { href: l.url }, l.label)))),
    h("div", { class: "figures" },
      figure("Mean reward", num(r.reward), r.pass_rate !== null ? `${pct(r.pass_rate)} of trials pass` : null),
      h("div", { class: "figure wide" }, h("span", { class: "label" }, "Trials"), h("span", { class: "value" }, r.finished, h("small", {}, ` of ${r.trials} ran`)), resultsBar(r.counts), key(r.counts)),
      figure("Median agent time", dur(r.median_seconds), r.median_turns !== null ? `${r.median_turns} steps` : null),
      figure("Cost", money(r.cost_usd), r.tokens ? `${big(r.tokens)} tokens` : null)),
    dims.length ? h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Score parts"), h("span", { class: "aside" }, "mean over trials")), scoreStrip(dims)) : null,
    passAtK([r]),
    r.by_field.length ? h("div", { class: "group-tables" }, r.by_field.map((g) => h("section", {}, h("div", { class: "section-head" }, h("h2", {}, `By ${lowerFirst(g.name)}`)),
      h("div", { class: "table" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, g.name), h("th", { class: "num" }, "Trials"), h("th", { class: "num" }, "Mean reward"), h("th", {}, "Results"))),
        h("tbody", {}, g.rows.map((row) => h("tr", {}, h("td", {}, h("a", { href: `#/tasks?exp=${enc(exp)}&${enc(g.key)}=${enc(row.value)}` }, row.value)),
          h("td", { class: "num" }, row.trials), h("td", { class: "num" }, h("span", { class: "bar" }, h("span", { style: `width:${Math.round((row.reward || 0) * 100)}%` })), num(row.reward)),
          h("td", { style: "min-width:110px" }, resultsBar(row.counts)))))))))) : null,
    report,
    h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Trials"), h("span", { class: "aside" }, `${r.trial_rows.length}`)),
      h("div", { class: "controls" }, search, statusSel),
      h("div", { class: "table tall" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "Task"), h("th", { class: "num" }, "Reward"),
        h("th", { class: "num" }, "Steps"), h("th", { class: "num" }, "Agent time"), h("th", { class: "num" }, "Tokens"), h("th", {}, "Note"))), body))));
}

// ---- routing ------------------------------------------------------------------------------------------

function markNav(section) {
  for (const a of document.querySelectorAll(".masthead nav a")) {
    if (a.dataset.section === section) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

async function navigate() {
  const { parts, query } = route();
  try {
    if (parts[0] === "e" && parts[1] && parts[2] === "t" && parts[3]) { markNav("experiments"); await viewTask(parts[1], parts[3], parts[4], parts[5], parts[6]); }
    else if (parts[0] === "e" && parts[1] && parts[2] === "r" && parts[3]) { markNav("runs"); await viewRun(parts[1], parts[3]); }
    else if (parts[0] === "e" && parts[1]) { markNav("experiments"); await viewExperiment(parts[1]); }
    else if (parts[0] === "tasks") { markNav("tasks"); await viewTasks(query); }
    else if (parts[0] === "runs") { markNav("runs"); await viewRuns(); }
    else { markNav("experiments"); await viewHome(); }
    if (!keepScroll) window.scrollTo(0, 0);
    keepScroll = false;
  } catch (err) {
    show(h("p", { class: "notice s-fail" }, `This page couldn't load: ${err.message}`), h("p", {}, h("a", { href: "#/" }, "Back to the experiments")));
  }
}

(async function start() {
  try {
    SITE = await getJSON("data/site.json");
  } catch (err) {
    show(h("p", { class: "notice s-fail" }, `There's no data/site.json here. Build the site with evals-viewer build. (${err.message})`));
    return;
  }
  document.title = SITE.title;
  document.getElementById("site-title").textContent = SITE.title;
  const links = [...(SITE.links || [])];
  if (SITE.repo) links.push({ label: "Source and pull requests", url: `https://github.com/${SITE.repo}` });
  document.getElementById("site-links").replaceChildren(...links.map((l) => h("a", { href: l.url }, l.label)));
  document.getElementById("colophon").replaceChildren(`Built ${day(SITE.generated)} with `, h("a", { href: "https://github.com/LeonLiu368/evals-viewer" }, "evals-viewer"), ".");
  window.addEventListener("hashchange", navigate);
  navigate();
})();
