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
// A trial with no grade that did run (it has steps) is "not graded", not "not run".
const statusName = (t) => (t.status === "skipped" && (t.detail || t.turns) ? "Not graded" : STATUS_NAME[t.status]);
const SERIES = ["#a1620a", "#127a6b", "#6d4fc2", "#b3305b", "#3a64b0", "#1d8a4b", "#c2410c", "#0e7490", "#a21caf", "#65730f"];
const GROUP_ORDER = ["About", "Prompt", "Documents", "Reference solution", "Verification", "Environment", "Task metadata", "Other files"];

// Task types. A type decides how a task's trials are shown; add one here and in evals_viewer/experiment.py TYPES.
const TYPES = {
  generic: { name: "General", tabs: [["summary", "Summary"], ["steps", "Trajectory"], ["artifacts", "Outputs"], ["logs", "Logs"]] },
  harbor: { name: "Harbor", tabs: [["summary", "Summary"], ["steps", "Trajectory"], ["artifacts", "Artifacts"], ["logs", "Verifier logs"]] },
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
const money = (v) => (v ? `$${v < 1 ? v.toFixed(3) : v.toFixed(2)}` : "–");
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
// Runs that share a name (the same model run twice) are told apart by their note, or failing that their date.
function runLabels(runs) {
  const named = runs.reduce((m, r) => m.set(r.name, (m.get(r.name) || 0) + 1), new Map());
  return (r) => (named.get(r.name) > 1 ? `${r.name} (${r.note || day(r.date)})` : r.name);
}
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
// Filters live in the address, so a filtered view survives a reload or the back button and can be shared.
function keepQuery(base, values) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v) q.set(k, v);
  const hash = `${base}${q.toString() ? `?${q}` : ""}`;
  if (location.hash !== hash) history.replaceState(null, "", hash);
}
const expURL = (e) => `#/e/${enc(e)}`;
const runURL = (e, r) => `#/e/${enc(e)}/r/${enc(r)}`;
const taskURL = (e, t, r, trial, tab) => `#/e/${enc(e)}/t/${enc(t)}${r ? `/${enc(r)}/${enc(trial)}${tab ? `/${tab}` : ""}` : ""}`;
const expTitle = (id) => SITE.experiments.find((x) => x.id === id)?.title || id;

// ---- small parts ---------------------------------------------------------------------------------

function resultsBar(counts) {
  return h("div", { class: "results-bar", role: "img", "aria-label": STATUS.map(([k, l]) => `${counts[k] || 0} ${l.toLowerCase()}`).join(", ") },
    STATUS.map(([k]) => (counts[k] ? h("span", { class: `s-${k}`, style: `flex-grow:${counts[k]}` }) : null)));
}
function key(counts) {
  return h("ul", { class: "key" }, STATUS.filter(([k]) => counts[k]).map(([k, l]) => h("li", { class: `s-${k}` }, `${counts[k]} ${l.toLowerCase()}`)));
}
// Line icons, 24×24, drawn with the current text colour.
const ICONS = {
  expand: "M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6",
  collapse: "M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5",
  experiment: "M9 3h6M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3M7.5 14h9",
  tasks: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  runs: "M7 4.5v15l12-7.5z",
  tag: "M3.5 3.5h7.6l9.4 9.4-7.6 7.6-9.4-9.4zM8 8h.01",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  tokens: "M4 9h16M4 15h16M10 3 8 21M16 3l-2 18",
  cost: "M12 3v18M16.5 7.5C16 6 14.3 5 12 5 9.5 5 7.5 6.3 7.5 8.3c0 4.4 9 2.4 9 7 0 2-2 3.4-4.5 3.4-2.5 0-4.3-1.1-4.8-2.8",
  score: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v1.5A3.5 3.5 0 0 1 16.6 10M7 5H4v1.5A3.5 3.5 0 0 0 7.4 10",
  trials: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  pr: "M6 8.5v7M6 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM6 15.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM18 15.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM18 15.5V9a3 3 0 0 0-3-3h-4M13 3.5 10.5 6 13 8.5",
  file: "M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8zM14 3v5h5",
  filter: "M3.5 5h17l-6.5 7.5V19l-4 2v-8.5z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5 16 16",
  model: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  calendar: "M4 6.5h16V20H4zM4 10.5h16M8.5 3.5v5M15.5 3.5v5",
  steps: "M4 17l5-5-5-5M12 19h8",
  source: "M9 18l-6-6 6-6M15 6l6 6-6 6",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  auto: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0",
  message: "M4.5 5.5h15v10h-9l-4.5 3.5v-3.5H4.5z",
  tool: "M14.7 6.3a4 4 0 0 0-5.4 5.1L3.5 17.2l3.3 3.3 5.8-5.8a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  system: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8",
  oracle: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.3 12.3l2.5 2.5 4.9-5.1",
  nop: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.7 5.7l12.6 12.6",
};
const GITHUB_MARK = "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z";
function icon(name, cls = "") {
  return s("svg", { class: `icon ${cls}`, viewBox: "0 0 24 24", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 1.8,
    "stroke-linecap": "round", "stroke-linejoin": "round" }, s("path", { d: ICONS[name] || "" }));
}
// A result square with a symbol in it, so it reads without colour too: ✓ pass, ◐ partial, ✕ fail, ! error, empty for not run.
const GLYPH = {
  pass: [["path", { d: "M4.2 8.4l2.4 2.4L11.8 5.6" }]],
  partial: [["circle", { cx: 8, cy: 8, r: 4.6, "stroke-width": 1.6 }], ["path", { d: "M8 3.4a4.6 4.6 0 0 1 0 9.2z", fill: "currentColor", stroke: "none" }]],
  fail: [["path", { d: "M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" }]],
  error: [["path", { d: "M8 4v4.8M8 11.6v.1" }]],
  skipped: [],
};
function mark(status, attrs = {}) {
  const st = status || "skipped";
  const label = attrs.label || STATUS_NAME[st];
  return h(attrs.href ? "a" : "span", { class: `mark s-${st}${attrs.current ? " current" : ""}`, title: label, "aria-label": label,
    href: attrs.href, onclick: attrs.onclick },
    s("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" },
      (GLYPH[st] || []).map(([tag, a]) => s(tag, a))));
}
// Scores are coloured by how good they are: red below 0.3, amber below 0.7, green above.
const band = (v) => (v === null || v === undefined ? "" : v >= 0.7 ? "hi" : v >= 0.3 ? "mid" : "lo");
const score = (v, d = 2) => h("span", { class: `score ${band(v)}` }, num(v, d));
// "676/800 (216F) (3E)": how many ran out of how many, then failures and errors in their colours.
function trialsText(counts, finished, trials) {
  return h("span", { class: "trials-text", title: STATUS.map(([k, l]) => `${counts[k] || 0} ${l.toLowerCase()}`).join(", ") },
    `${finished.toLocaleString()}/${trials.toLocaleString()}`,
    counts.fail ? h("span", { class: "t-fail" }, ` (${counts.fail.toLocaleString()}F)`) : null,
    counts.error ? h("span", { class: "t-error" }, ` (${counts.error.toLocaleString()}E)`) : null);
}
function chip(text, cls = "", iconName = "tag", href = null) {
  return h(href ? "a" : "span", { class: `chip ${cls}`, href }, iconName ? icon(iconName) : null, text);
}
const HUES = [262, 168, 32, 340, 212, 130, 12, 290];
function avatar(name) {
  if (!name) return null;
  const hue = HUES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  return h("span", { class: "who" }, h("span", { class: "avatar", style: `--hue:${hue}`, "aria-hidden": "true" }, name.charAt(0).toUpperCase()), name);
}
// Who made a model, from its id ("openai/gpt-5", "anthropic/claude-…", "qwen/qwen3-4b"), shown as the maker's logo
// (logos.js). A maker without a logo gets a small grey tile with the model's initial.
const MAKERS = [
  [/^openai\/|^(gpt|o[1-9]|codex|chatgpt)\b/i, "OpenAI", "openai"],
  [/^anthropic\/|claude/i, "Anthropic", "anthropic"],
  [/gemini/i, "Google", "gemini"],
  [/^google\/|gemma/i, "Google", "google"],
  [/^(qwen|alibaba)\/|qwen|qwq/i, "Qwen", "qwen"],
  [/^meta(-llama)?\/|llama/i, "Meta", "meta"],
  [/^deepseek(-ai)?\/|deepseek/i, "DeepSeek", "deepseek"],
  [/^mistralai\/|mistral|mixtral|codestral|devstral/i, "Mistral", "mistral"],
  [/^x-?ai\/|grok/i, "xAI", "xai"],
  [/kimi/i, "Moonshot", "kimi"],
  [/^(moonshotai|moonshot)\//i, "Moonshot", "moonshot"],
  [/^(z-ai|zhipuai|thudm)\/|glm/i, "Zhipu", "zhipu"],
  [/^nvidia\/|nemotron/i, "NVIDIA", "nvidia"],
  [/^microsoft\/|phi-?\d/i, "Microsoft", "microsoft"],
  [/^cursor\/|composer/i, "Cursor", "cursor"],
  [/^cohere\/|command-?[ra]/i, "Cohere", "cohere"],
];
function maker(model) {
  const m = String(model || "");
  const hit = MAKERS.find(([re]) => re.test(m));
  if (hit && typeof LOGOS !== "undefined" && LOGOS[hit[2]]) return { name: hit[1], logo: LOGOS[hit[2]] };
  return { name: hit ? hit[1] : m.includes("/") ? m.split("/")[0] : null, letter: (m.split("/").pop() || "?").charAt(0).toUpperCase() };
}
function modelTile(model, cls = "") {
  const mk = maker(model);
  if (mk.logo) {
    return s("svg", { class: `model-logo ${cls}`, viewBox: "0 0 24 24", fill: "currentColor", "fill-rule": "evenodd", role: "img", "aria-label": mk.name },
      s("title", {}, mk.name), s("path", { d: mk.logo }));
  }
  return h("span", { class: `model-tile plain ${cls}`, title: mk.name || null, "aria-hidden": "true" }, mk.letter);
}
// A run's icon: the oracle and nop baselines have their own, everything else its model's maker.
const runIcon = (r, cls = "") => (r.baseline ? icon(r.baseline, `model-logo baseline ${cls}`) : modelTile(r.model || r.name, cls));
// Long ids wrap after "/" and "-" rather than mid-word.
const breakable = (text) => String(text).split(/(?<=[/-])/).flatMap((part, i) => (i ? [h("wbr", {}), part] : [part]));
// A run's model with its icon: the model id when there is one, else the run's name.
function modelName(r, { href, text } = {}) {
  const label = text || (r.baseline ? r.name : r.model || r.name);
  return h("span", { class: `model-name${r.baseline ? " baseline" : ""}` }, runIcon(r),
    h(href ? "a" : "span", { class: "model-text", href, title: r.model || r.name }, breakable(label)));
}
// True when a run's name says nothing its model id doesn't ("qwen3-4b" for "local/qwen3-4b").
const namesModel = (r) => !r.model || Boolean(r.baseline) || [r.model, r.model.split("/").pop()].some((m) => m.toLowerCase() === String(r.name || "").toLowerCase());
const modelChip = (model) => h("span", { class: "chip model" }, modelTile(model), model);
// "2" -> "v2"; a version that isn't a number is shown as it is.
const vtag = (v) => (v === null || v === undefined ? "" : /^\d/.test(String(v)) ? `v${v}` : String(v));
// A stat card: a small label with an icon, a big number, then a few quiet lines.
function card(label, iconName, value, ...lines) {
  return h("div", { class: "card" }, h("div", { class: "card-label" }, icon(iconName), label), h("div", { class: "card-value" }, value),
    lines.filter(Boolean).map((l) => (l instanceof Node && l.classList?.contains("results-bar") ? l : h("div", { class: "card-line" }, l))));
}
const cards = (...items) => h("div", { class: "cards" }, items.filter(Boolean));
// A panel: a title on the left and its controls on the right, then a table.
function panelBox(title, controls, ...body) {
  return h("section", { class: "panel" }, h("div", { class: "panel-head" }, title, controls ? h("div", { class: "toolbar" }, controls) : null), body);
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
      out.push(h("span", {}, bare(text) && !f.many ? h("span", { class: "field-name" }, `${lowerFirst(f.name)} `) : null, text));
    }
  }
  return h("span", { class: "values" }, out);
}

// Two columns when there's something for the second one, otherwise the first at full width.
function twoOrOne(a, b) {
  return b ? h("div", { class: "two" }, a, b) : a;
}
// Pass@k, worked out in the page from each task's attempts: the chance that at least one of k attempts passes
// (the unbiased estimate of Chen et al. 2021). The whole curve is taken over one set of tasks, those with the
// most attempts, so it never dips because the tasks changed between k and k+1.
const comb = (n, k) => { let v = 1; for (let i = 1; i <= k; i++) v = (v * (n - k + i)) / i; return v; };
function passCurve(outcomes) {
  const tasks = [...outcomes.values()].filter((a) => a.length);
  const K = Math.max(0, ...tasks.map((a) => a.length));
  const pool = tasks.filter((a) => a.length >= K);
  return Array.from({ length: K }, (_, i) => {
    const k = i + 1;
    const v = pool.reduce((sum, a) => { const n = a.length, c = a.filter(Boolean).length; return sum + (n - c < k ? 1 : 1 - comb(n - c, k) / comb(n, k)); }, 0);
    return { k, value: v / pool.length, tasks: pool.length, of: tasks.length };
  });
}
// Percentages to one decimal below 10%, so 1.3% and 0.4% don't both read "1%".
const pctFine = (v) => (v === null || v === undefined ? "–" : v > 0 && v < 0.1 ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100)}%`);
// One series per model: runs of the same model, harness and settings are attempts at the same tasks, so they
// pool (Oddish-style); a run without a model is its own series. When the tasks have a `seed` field, the seeds of
// one task (every other field the same) are attempts at it too. The oracle and nop baselines are left out.
const seedless = (defs) => (defs || []).some((f) => f.key === "seed")
  ? (row) => JSON.stringify(Object.entries(row.fields || {}).filter(([k]) => k !== "seed").sort(([a], [b]) => (a < b ? -1 : 1)))
  : (row) => row.task;
function passSeries(runs, rows, label, defs) {
  const problem = seedless(defs);
  const groups = new Map();
  for (const r of runs.filter((b) => !b.baseline)) {
    const key = r.model ? `${r.model}|${r.harness || ""}|${JSON.stringify(r.settings || {})}` : `run:${r.id}`;
    if (!groups.has(key)) groups.set(key, { runs: [], outcomes: new Map() });
    groups.get(key).runs.push(r);
  }
  for (const g of groups.values()) {
    for (const row of rows) {
      const tries = g.runs.flatMap((r) => (row.cells?.[r.id] || [])).filter((c) => c.status !== "skipped").map((c) => c.status === "pass");
      if (tries.length) g.outcomes.set(problem(row), [...(g.outcomes.get(problem(row)) || []), ...tries]);
    }
  }
  return [...groups.values()].map((g, i) => ({ run: g.runs[0], runs: g.runs, color: SERIES[i % SERIES.length], dashed: i >= SERIES.length,
    name: g.runs.length > 1 ? g.runs[0].model.split("/").pop() : label(g.runs[0]), points: passCurve(g.outcomes) }))
    .filter((sr) => sr.points.length);
}
function passAtK(series, { curveOnly = false, seeds = false } = {}) {
  if (!series.length) return null;
  const K = Math.max(...series.map((sr) => sr.points.length));
  if (K === 1 && curveOnly) return null;
  const legend = h("div", { class: "pk-legend" }, series.map((sr) => {
    const first = sr.points[0], last = sr.points[sr.points.length - 1];
    return h("div", { class: "pk-item", "data-series": sr.name }, h("i", { class: sr.dashed ? "dashed" : null, style: `background:${sr.color};color:${sr.color}` }), runIcon(sr.run),
      h("span", { class: "pk-name", title: sr.runs.map((r) => r.name).join(", ") }, sr.name,
        sr.runs.length > 1 ? h("span", { class: "quiet" }, ` · ${sr.runs.length} runs`) : null),
      h("span", { class: "pk-vals mono-cell" }, `${pctFine(first.value)}`, last.k > 1 ? h("span", { class: "quiet" }, ` → ${pctFine(last.value)} @${last.k}`) : null));
  }));
  if (K === 1) {
    // One attempt per task so far: the pass@1 bars, until repeat attempts draw the curve.
    return panelBox(h("h2", {}, "Pass@k"), null, h("p", { class: "panel-sub" }, "One attempt per task so far, so only pass@1. Run a model again on the same tasks to draw its curve."),
      h("div", { class: "pk-bars" }, series.map((sr) => h("div", { class: "pk-bar-row" }, h("span", { class: "model-name" }, runIcon(sr.run), h("span", { class: "pk-name" }, sr.name)),
        h("span", { class: "pk-track" }, h("span", { class: "pk-fill", style: `width:${(sr.points[0].value * 100).toFixed(1)}%;background:${sr.color}` })),
        h("span", { class: "mono-cell pk-val" }, pctFine(sr.points[0].value)), h("span", { class: "quiet small" }, plural(sr.points[0].tasks, "task"))))));
  }
  const W = 640, H = 280, L = 44, R = 16, T = 14, B = 30;
  const logx = K > 10;
  const x = (k) => L + (logx ? Math.log2(k) / Math.log2(K) : (k - 1) / (K - 1)) * (W - L - R);
  // The y axis reaches the next step above the best value, so low scores still show their shape.
  const top = [0.05, 0.1, 0.25, 0.5, 1].find((m) => m >= Math.max(...series.flatMap((sr) => sr.points.map((pt) => pt.value))) * 1.08) || 1;
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const STEP = { 0.05: 0.01, 0.1: 0.02, 0.25: 0.05, 0.5: 0.1, 1: 0.25 };
  const ticks = logx ? [...new Set([...Array.from({ length: Math.floor(Math.log2(K)) + 1 }, (_, i) => 2 ** i), K])] : Array.from({ length: K }, (_, i) => i + 1);
  const cross = s("line", { class: "pk-cross", y1: T, y2: H - B, x1: -10, x2: -10 });
  const tip = h("div", { class: "pk-tip", hidden: true });
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Pass at k for k from 1 to ${K}` },
    Array.from({ length: Math.round(top / STEP[top]) + 1 }, (_, i) => i * STEP[top]).map((v) => [s("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, `${+(v * 100).toFixed(2)}%`)]),
    ticks.map((k) => s("text", { x: x(k), y: H - 8, "text-anchor": "middle" }, String(k))),
    cross,
    series.map((sr) => {
      const pts = sr.points.map((p) => [x(p.k), y(p.value)]);
      return s("g", { "data-series": sr.name }, s("polyline", { points: pts.map((pt) => pt.join(",")).join(" "), fill: "none", stroke: sr.color, "stroke-width": 2.2, "stroke-linejoin": "round",
        "stroke-dasharray": sr.dashed ? "6 4" : null }),
        pts.map(([px, py]) => s("circle", { cx: px, cy: py, r: 3.6, fill: sr.color, class: "pk-dot" })));
    }));
  const plot = h("div", { class: "pk-plot" }, svg, tip, h("div", { class: "pk-axis quiet small" }, "k attempts"));
  // Hover: a line at the nearest k and each series' value there.
  plot.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect(), vx = ((e.clientX - box.left) / box.width) * W;
    if (vx < L - 10 || vx > W - R + 10) { tip.hidden = true; cross.setAttribute("x1", -10); cross.setAttribute("x2", -10); return; }
    const kk = Array.from({ length: K }, (_, i) => i + 1).reduce((b, c) => (Math.abs(x(c) - vx) < Math.abs(x(b) - vx) ? c : b), 1);
    cross.setAttribute("x1", x(kk)); cross.setAttribute("x2", x(kk));
    tip.replaceChildren(h("div", { class: "pk-tip-k" }, `pass@${kk}`), ...series.map((sr) => {
      const p = sr.points[kk - 1];
      return h("div", { class: "pk-tip-row" }, h("i", { style: `background:${sr.color}` }), h("span", {}, sr.name),
        h("span", { class: "mono-cell" }, p ? pctFine(p.value) : "–"), p ? h("span", { class: "quiet" }, plural(p.tasks, "task")) : null);
    }));
    tip.hidden = false;
    const left = (x(kk) / W) * box.width;
    tip.style.left = `${Math.min(Math.max(left + 12, 0), box.width - tip.offsetWidth)}px`;
    if (left + 12 + tip.offsetWidth > box.width) tip.style.left = `${Math.max(left - 12 - tip.offsetWidth, 0)}px`;
  });
  // Pointing at a model in the legend brings its line forward.
  legend.addEventListener("pointerover", (e) => {
    const on = e.target.closest(".pk-item")?.dataset.series;
    svg.querySelectorAll("g[data-series]").forEach((g) => g.classList.toggle("dim", Boolean(on) && g.dataset.series !== on));
  });
  legend.addEventListener("pointerleave", () => svg.querySelectorAll("g.dim").forEach((g) => g.classList.remove("dim")));
  plot.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("x1", -10); cross.setAttribute("x2", -10); });
  return panelBox(h("h2", {}, "Pass@k"), null, h("p", { class: "panel-sub" }, `Chance at least one of k attempts passes${seeds ? " (a task's seeds count as attempts)" : ""}, each model over its tasks with ${series.every((sr) => sr.points.length === K) ? `${K} attempts` : "its most attempts"}${series.some((sr) => sr.points[0].tasks < sr.points[0].of) ? ` (${series.map((sr) => `${sr.points[0].tasks} of ${sr.points[0].of}`).join(", ")})` : ""}.`),
    h("div", { class: "pk" }, plot, legend));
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
  const nodes = [], lines = String(src).split("\n"), blockStart = /^(#{1,6} |\s*```|\s*([-*]|\d+\.) |\||>)/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const indent = line.match(/^\s*/)[0].length, code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i].slice(Math.min(indent, lines[i].match(/^\s*/)[0].length)));
      nodes.push(h("pre", { class: "text" }, code.join("\n")));
    } else if (/^#{1,6} /.test(line)) {
      nodes.push(h(`h${Math.min(line.indexOf(" "), 3)}`, {}, inline(line.replace(/^#+ /, ""))));
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      const ordered = /^\s*\d+\./.test(line), items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) {
        let text = lines[i].replace(/^\s*([-*]|\d+\.) /, "");
        // a wrapped item carries on in indented lines
        while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !/^\s*([-*]|\d+\.) |^\s*```/.test(lines[i + 1])) text += ` ${lines[++i].trim()}`;
        items.push(h("li", {}, inline(text)));
      }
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

function rewardCell(v) {
  return h("td", { class: "num" }, score(v));
}
const prOf = (origin) => origin?.draft || origin?.changed?.pr || origin?.added?.pr;
const whenOf = (origin) => origin?.draft?.updated_at || origin?.changed?.date || origin?.added?.date;
const authorOf = (origin) => prOf(origin)?.author;
// An experiment from an open pull request is tagged with that pull request, linked to it.
const prChip = (origin) => { const pr = origin?.draft; return pr ? chip(`PR #${pr.number}`, "draft", "pr", pr.url) : null; };

async function viewHome(query) {
  const exps = await getJSON("data/experiments.json");
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search experiments", "aria-label": "Search experiments" });
  const types = [...new Set(exps.map((e) => e.type))];
  const typeSel = types.length > 1 ? filterSelect("Type", [["", "All types"], ...types.map((t) => [t, TYPES[t]?.name || t])], query.get("type"), () => render()) : null;
  const stateSel = exps.some((e) => e.draft) && exps.some((e) => !e.draft)
    ? filterSelect("State", [["", "Merged and open PRs"], ["merged", "Merged"], ["draft", "Open PRs"]], query.get("state"), () => render()) : null;
  const anyCost = exps.some((e) => e.cost_usd), anyTok = exps.some((e) => e.tokens);
  const sub = h("p", { class: "panel-sub" });
  const body = h("tbody");
  function render() {
    const rows = exps.filter((e) => (!typeSel?.value || e.type === typeSel.value)
      && (!stateSel?.value || (stateSel.value === "draft") === e.draft)
      && matches([e.id, e.title, e.description || "", authorOf(e.origin) || ""].join(" ").toLowerCase(), search.value));
    keepQuery("#/", { q: search.value, type: typeSel?.value, state: stateSel?.value });
    sub.textContent = `Showing ${rows.length} of ${exps.length}`;
    body.replaceChildren(...rows.map((e) => {
      return h("tr", {},
        h("td", { class: "wide" }, h("div", { class: "title-line" }, h("a", { class: "name", href: expURL(e.id), title: e.title }, e.title),
          chip(TYPES[e.type]?.name || e.type, "type", "tag"), e.draft ? prChip(e.origin) : null)),
        h("td", { class: "nowrap" }, avatar(authorOf(e.origin)) || h("span", { class: "quiet" }, "–")),
        h("td", { class: "nowrap small" }, day(whenOf(e.origin) || e.last_run)),
        h("td", { class: "num" }, e.task_count.toLocaleString()),
        h("td", { class: "num" }, e.runs.length),
        h("td", { class: "mono-cell" }, trialsText(e.counts, e.finished, e.trials)),
        anyTok ? h("td", { class: "num mono-cell" }, big(e.tokens)) : null,
        anyCost ? h("td", { class: "num mono-cell" }, money(e.cost_usd)) : null,
        h("td", { class: "num mono-cell" }, score(e.best_reward)));
    }));
  }
  search.addEventListener("input", render);
  render();
  show(panelBox(h("h1", {}, "Experiments"), [search, typeSel, stateSel],
    sub,
    exps.length ? h("div", { class: "table" }, h("table", { class: "list" },
      h("thead", {}, h("tr", {}, h("th", {}, "Experiment"), h("th", {}, "Author"), h("th", {}, "Updated"), h("th", { class: "num" }, "Tasks"),
        h("th", { class: "num" }, "Runs"), h("th", {}, "Trials"), anyTok ? h("th", { class: "num" }, "Tokens") : null, anyCost ? h("th", { class: "num" }, "Cost") : null,
        h("th", { class: "num", title: "Mean reward of the best run" }, "Best score"))), body))
      : h("p", { class: "quiet" }, "No experiments yet. ", SITE.repo
        ? h("a", { href: `https://github.com/${SITE.repo}/blob/main/docs/publishing.md` }, "How to add one")
        : "See docs/publishing.md", ".")));
}

// Score parts that add nothing beside the mean reward (the same number under another name) are left out.
function extraDims(rows, reward = (b) => b.reward) {
  const dims = [...new Set(rows.flatMap((b) => Object.keys(b.scores || {})))];
  return dims.filter((d) => rows.some((b) => b.scores?.[d] !== undefined && b.scores?.[d] !== null && Math.abs(b.scores[d] - (reward(b) ?? NaN)) > 0.005));
}

// The top of a page: where it sits, its title, chips, a byline and a description.
function pageHead({ crumbs = [], title, chips = [], meta = [], lede }) {
  return h("section", { class: "page-head" },
    crumbs.length ? h("p", { class: "crumbs" }, crumbs.flatMap((c, i) => [i ? " / " : null, c])) : null,
    h("h1", {}, title),
    chips.filter(Boolean).length ? h("div", { class: "chips" }, chips) : null,
    meta.filter(Boolean).length ? h("p", { class: "byline" }, meta.filter(Boolean).map((m) => h("span", {}, m))) : null,
    lede ? h("p", { class: "lede" }, lede) : null);
}
function originMeta(origin) {
  const pr = prOf(origin), out = [];
  if (pr?.author) out.push(h("span", { class: "by" }, "by ", avatar(pr.author)));
  if (origin?.draft) out.push(h("span", {}, "updated ", day(origin.draft.updated_at)));
  else if (origin?.added) out.push(h("span", {}, "added ", day(origin.added.date)), origin.changed ? h("span", {}, "updated ", day(origin.changed.date)) : null);
  if (pr && !origin.draft) out.push(h("a", { href: pr.url }, icon("pr"), `#${pr.number}`)); // a draft has it as a chip
  else if (origin?.added?.commit_url) out.push(h("a", { href: origin.added.commit_url }, origin.added.sha.slice(0, 7)));
  return out;
}

async function viewExperiment(id, query) {
  const x = await getJSON(`data/e/${enc(id)}.json`);
  const board = x.leaderboard;
  const label = runLabels(board);
  const tokens = board.reduce((n, b) => n + (b.tokens || 0), 0);
  const dims = extraDims(board);
  const anyCost = board.some((b) => b.cost_usd);
  const best = board.find((b) => !b.baseline && b.reward !== null) || null;
  show(
    pageHead({ crumbs: [h("a", { href: "#/" }, "Experiments")], title: x.title,
      chips: [chip(TYPES[x.type]?.name || x.type, "type"), x.source ? chip(x.source.name || x.source.url, "source", "source", x.source.url) : null,
        x.draft ? prChip(x.origin) : null],
      meta: originMeta(x.origin), lede: x.description }),
    cards(
      card("Best score", "score", score(x.best_reward), best ? label(best) : board.length ? "baselines only" : null, best?.pass_rate !== null && best ? `${pct(best.pass_rate)} pass` : null),
      card("Trials", "trials", x.finished.toLocaleString(), x.finished !== x.trials ? `of ${x.trials.toLocaleString()} · ${(x.trials - x.finished).toLocaleString()} not run` : "all ran", resultsBar(x.counts)),
      card("Tasks", "tasks", x.task_count.toLocaleString(), plural(board.length, "run"), x.attempts > 1 ? `up to ${x.attempts} attempts` : null),
      tokens ? card("Tokens", "tokens", big(tokens), x.median_turns !== null ? `median ${x.median_turns} steps` : null, x.median_seconds ? `median ${dur(x.median_seconds)}` : null) : null,
      anyCost ? card("Cost", "cost", money(x.cost_usd)) : null,
      card("Last run", "calendar", day(x.last_run) || "–", x.first_run && x.first_run !== x.last_run ? `first ${day(x.first_run)}` : null)),
    twoOrOne(panelBox(h("h2", {}, "Runs"), null,
      h("div", { class: "table" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Harness"), h("th", {}, "Trials"),
        h("th", { class: "num" }, "Pass"), dims.map((d) => h("th", { class: "num" }, d)), tokens ? h("th", { class: "num" }, "Tokens") : null, anyCost ? h("th", { class: "num" }, "Cost") : null,
        h("th", {}, "Date"), h("th", { class: "num" }, "Score"))),
        h("tbody", {}, board.map((b) => h("tr", {},
          h("td", { class: "wide" }, h("span", { class: "model-name" }, runIcon(b), h("a", { class: "name", href: runURL(x.id, b.id) }, b.name)), b.note ? h("span", { class: "quiet small" }, ` ${b.note}`) : null,
            namesModel(b) ? null : h("div", { class: "sub mono" }, b.model)),
          h("td", { class: "nowrap" }, b.harness || "–"),
          h("td", { class: "mono-cell" }, trialsText(b.counts, b.finished, b.trials)),
          h("td", { class: "num" }, pct(b.pass_rate)),
          dims.map((d) => h("td", { class: "num mono-cell" }, num(b.scores?.[d]))),
          tokens ? h("td", { class: "num mono-cell" }, big(b.tokens)) : null,
          anyCost ? h("td", { class: "num mono-cell" }, money(b.cost_usd)) : null,
          h("td", { class: "small nowrap" }, day(b.date)),
          h("td", { class: "num mono-cell" }, score(b.reward)))))))),
      null),
    passAtK(passSeries(board, x.rows, label, x.fields), { seeds: (x.fields || []).some((f) => f.key === "seed") }),
    gridSection(x, board, query));
}

// A filter dropdown: the first option is "everything", and the box is marked while anything else is picked.
function filterSelect(label, options, value, onchange) {
  const sel = h("select", { "aria-label": label, onchange: () => { sel.classList.toggle("set", Boolean(sel.value)); onchange(); } },
    options.map(([v, l]) => h("option", { value: v, selected: v === (value || "") }, l)));
  sel.classList.toggle("set", Boolean(sel.value));
  return sel;
}

// "Models only": hides the oracle and nop baselines, and the tasks that only they ran, until pressed again.
function modelsOnlyButton(on, onchange) {
  const btn = h("button", { type: "button", class: "btn toggle", "aria-pressed": String(on),
    title: "Hide the oracle and nop runs, and tasks only they ran",
    onclick: () => { btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true")); onchange(); } }, "Models only");
  btn.isOn = () => btn.getAttribute("aria-pressed") === "true";
  return btn;
}

// Field filters sit in one "Filters" menu, so the toolbar stays a single row however many fields there are.
function filtersMenu(selects, onclear) {
  const label = h("span", {});
  const clear = h("button", { type: "button", class: "btn", onclick: () => { selects.forEach((sel) => { sel.value = ""; sel.classList.remove("set"); }); onclear(); } }, "Clear");
  const menu = h("details", { class: "menu" }, h("summary", { class: "btn" }, label),
    h("div", { class: "menu-body fields" }, selects.map((sel) => h("label", {}, h("span", {}, sel.getAttribute("aria-label")), sel)), clear));
  const update = () => {
    const n = selects.filter((sel) => sel.value).length;
    label.textContent = n ? `Filters (${n})` : "Filters";
    menu.querySelector("summary").classList.toggle("set", n > 0);
  };
  update();
  return { menu, update };
}

function gridSection(x, allRuns, query) {
  const rank = (b) => (b.baseline === "nop" ? 0 : b.baseline === "oracle" ? 1 : 2);
  const board = [...allRuns].sort((a, b) => rank(a) - rank(b));
  const defs = x.fields || [], keys = defs.map((f) => f.key);
  const label = runLabels(board);
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search tasks", "aria-label": "Search tasks" });
  const VIEWS = [["", "All results"], ["pass", "Any pass"], ["partial", "Any partial"], ["fail", "Any fail"], ["all_fail", "All fail"],
    ["error", "Any error"], ["skipped", "Any not run"], ["differ", "Runs differ"]];
  const viewSel = filterSelect("Results", VIEWS, query.get("result"), () => render());
  // Task versions. A task's current version is its own `version`, or else the newest one its trials ran on.
  const ranOn = (row) => Object.values(row.cells).flat().map((c) => c.task_version).filter((v) => v !== undefined && v !== null).map(String);
  const newest = (vs) => [...vs].sort(natural).pop();
  const currentOf = (row) => (row.version !== undefined && row.version !== null ? String(row.version) : newest(ranOn(row)));
  const versions = [...new Set(x.rows.flatMap((r) => [currentOf(r), ...ranOn(r)]).filter(Boolean))].sort(natural).reverse();
  const versionSel = versions.length > 1 ? filterSelect("Task version", [["", "All versions"], ["latest", "Latest version"], ...versions.map((v) => [v, vtag(v)])],
    query.get("version"), () => render()) : null;
  const cellsOf = (row, b) => {
    const cells = row.cells[b.id] || [], v = versionSel?.value;
    if (!v) return cells;
    const want = v === "latest" ? currentOf(row) : v;
    return cells.filter((c) => String(c.task_version ?? "") === String(want ?? ""));
  };
  const fieldSels = defs.map((f) => {
    const vals = [...new Set(x.rows.flatMap((r) => [].concat(r.fields?.[f.key] ?? []).map(String)))].sort(natural);
    if (vals.length < 2 || vals.length > 60) return null;
    const sel = filterSelect(f.name, [["", "Any"], ...vals.map((v) => [v, v])], query.get(f.key), () => render());
    sel.dataset.key = f.key;
    return sel;
  }).filter(Boolean);
  const filters = fieldSels.length ? filtersMenu(fieldSels, () => render()) : null;
  const cols = new Set(board.map((b) => b.id));
  const colLabel = h("span", {});
  const columns = board.length > 1 ? h("details", { class: "menu" }, h("summary", { class: "btn" }, colLabel),
    h("div", { class: "menu-body" }, board.map((b) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true, "data-baseline": b.baseline || null,
      onchange: (e) => { if (e.target.checked) cols.add(b.id); else cols.delete(b.id); render(); } }), runIcon(b), label(b))))) : null;
  const modelsOnly = board.some((b) => b.baseline) && board.some((b) => !b.baseline)
    ? modelsOnlyButton(query.get("models") === "1", () => render()) : null;
  const shownRuns = () => board.filter((b) => cols.has(b.id) && !(modelsOnly?.isOn() && b.baseline));
  const count = h("p", { class: "panel-sub", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy as TSV");
  const head = h("thead"), body = h("tbody");
  const more = h("p", { class: "quiet small" });
  let visible = [];
  function keep(row, runs) {
    const cells = runs.map((b) => cellsOf(row, b));
    const all = cells.flat(), view = viewSel.value;
    if (modelsOnly?.isOn() && !all.length) return false;
    if (versionSel?.value && versionSel.value !== "latest" && !all.length) return false;
    const statuses = cells.map((c) => (c.length ? c.map((t) => t.status).sort().join() : "skipped"));
    if (view === "all_fail" && !(all.length && all.every((c) => c.status === "fail"))) return false;
    else if (view === "differ" && new Set(statuses).size < 2) return false;
    else if (view === "skipped" && !statuses.some((v) => v.includes("skipped"))) return false;
    else if (["pass", "partial", "fail", "error"].includes(view) && !all.some((c) => c.status === view)) return false;
    for (const sel of fieldSels) if (sel.value && ![].concat(row.fields?.[sel.dataset.key] ?? []).map(String).includes(sel.value)) return false;
    const fields = keys.flatMap((k) => [].concat(row.fields?.[k] ?? []).map(String));
    return matches([row.task, row.title, ...fields].join(" ").toLowerCase(), search.value);
  }
  // Under the task's name: its version, and a warning when the results shown are all from an older one.
  function versionLine(row, runs) {
    if (!versionSel) return null;
    const cur = currentOf(row);
    const shown = [...new Set(runs.flatMap((b) => cellsOf(row, b)).map((c) => c.task_version).filter(Boolean).map(String))].sort(natural);
    if (shown.length && cur && !shown.includes(cur)) {
      return h("div", { class: "version-line" }, h("span", { class: "version-warn", title: `These results are from ${shown.map(vtag).join(", ")}; the task is now ${vtag(cur)}` },
        `Newer task version · ${vtag(shown[shown.length - 1])} of ${vtag(cur)}`));
    }
    return cur ? h("div", { class: "version-line" }, h("span", { class: "version-tag" }, vtag(cur)),
      shown.length > 1 ? h("span", { class: "quiet" }, ` results on ${shown.map(vtag).join(", ")}`) : null) : null;
  }
  // A column per run: the model and its maker's tile, then the harness (and the run's name, when it says more).
  function runHead(b, runs) {
    const who = (o) => `${o.model || o.name}|${o.harness || ""}|${namesModel(o) ? "" : o.name}`;
    const twin = runs.filter((o) => who(o) === who(b)).length > 1;
    const sub = [b.harness, namesModel(b) ? null : b.name, twin ? b.note || day(b.date) : null].filter(Boolean);
    if (b.baseline) return h("th", { class: "run-col baseline", title: `${b.name}${b.harness ? ` · ${b.harness}` : ""}${b.note ? ` · ${b.note}` : ""}` }, modelName(b, { href: runURL(x.id, b.id) }));
    return h("th", { class: "run-col", title: label(b) }, modelName(b, { href: runURL(x.id, b.id) }),
      sub.length ? h("div", { class: "sub" }, sub.join(" · ")) : null);
  }
  function render() {
    const runs = shownRuns();
    columns?.querySelectorAll("input[data-baseline]").forEach((box) => { box.disabled = Boolean(modelsOnly?.isOn()); });
    colLabel.textContent = `Runs ${runs.length}/${board.length}`;
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), runs.map((b) => runHead(b, runs))));
    visible = x.rows.filter((r) => keep(r, runs));
    filters?.update();
    keepQuery(expURL(x.id), { q: search.value, result: viewSel.value, version: versionSel?.value, models: modelsOnly?.isOn() ? "1" : "",
      ...Object.fromEntries(fieldSels.map((sel) => [sel.dataset.key, sel.value])) });
    count.textContent = `Showing ${visible.length.toLocaleString()} of ${x.rows.length.toLocaleString()}`;
    more.textContent = visible.length > 1000 ? `First 1,000 shown` : "";
    body.replaceChildren(...visible.slice(0, 1000).map((row) => h("tr", {},
      h("td", { class: "wide" }, h("a", { class: "task-link name", href: taskURL(x.id, row.task) }, row.title),
        h("div", { class: "sub" }, row.title !== row.task ? h("span", { class: "mono" }, row.task) : null, fieldValues(row.fields, defs)),
        versionLine(row, runs)),
      runs.map((b) => {
        const cells = cellsOf(row, b);
        if (!cells.length) return h("td", { class: "quiet center" }, "–");
        const rw = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return h("td", { class: "center" }, h("div", { class: "cell" }, h("span", { class: "marks" }, cells.map((c) => mark(c.status, {
          href: taskURL(x.id, row.task, b.id, c.id), label: `${statusName(c)}${c.reward !== undefined && c.reward !== null ? `, reward ${num(c.reward)}` : ""}${c.task_version ? `, task ${vtag(c.task_version)}` : ""}${c.note ? `, ${c.note}` : ""}` }))),
          rw.length ? h("span", { class: "r" }, score(rw.reduce((a, v) => a + v, 0) / rw.length)) : null));
      }))));
  }
  copy.addEventListener("click", () => {
    const runs = shownRuns();
    copyTSV(copy, ["task", "title", ...(versionSel ? ["version"] : []), ...keys, ...runs.flatMap((b) => [`${label(b)} result`, `${label(b)} reward`])],
      visible.map((r) => [r.task, r.title, ...(versionSel ? [currentOf(r) || ""] : []), ...keys.map((k) => [].concat(r.fields?.[k] ?? []).join(" ")), ...runs.flatMap((b) => {
        const cells = cellsOf(r, b), rw = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return [cells.map((c) => c.status).join(" "), rw.length ? (rw.reduce((a, v) => a + v, 0) / rw.length).toFixed(4) : ""];
      })]));
  });
  search.addEventListener("input", render);
  render();
  return panelBox(h("h2", {}, "Tasks"), [search, viewSel, versionSel, filters?.menu, columns, modelsOnly, copy], count,
    h("div", { class: "table tall" }, h("table", { class: "list grid" }, head, body)), more);
}

// ---- every task ------------------------------------------------------------------------------------

async function viewTasks(query) {
  const [tasks, runs] = await Promise.all([getJSON("data/tasks.json"), getJSON("data/runs.json")]);
  const runInfo = Object.fromEntries(runs.map((r) => [`${r.experiment}/${r.id}`, r]));
  const labels = Object.fromEntries(SITE.experiments.map((e) => [e.id, runLabels(runs.filter((r) => r.experiment === e.id))]));
  const runName = (exp, rid) => (runInfo[`${exp}/${rid}`] ? labels[exp](runInfo[`${exp}/${rid}`]) : rid);
  const expSel = filterSelect("Experiment", [["", "All experiments"], ...SITE.experiments.map((e) => [e.id, expTitle(e.id)])], query.get("exp"), () => { buildFieldSelects(); render(); });
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search tasks", "aria-label": "Search tasks" });
  const resultSel = filterSelect("Latest result", [["", "Any result"], ...STATUS.map(([k, l]) => [k, `Latest: ${l.toLowerCase()}`])], query.get("result"), () => render());
  const fieldBox = h("span", { class: "toolbar-group" });
  const isBaseline = (exp, rid) => Boolean(runInfo[`${exp}/${rid}`]?.baseline);
  const modelsOnly = runs.some((r) => r.baseline) ? modelsOnlyButton(query.get("models") === "1", () => render()) : null;
  // A task's results, without the baselines' while "Models only" is on.
  const resultsOf = (t) => Object.entries(t.results).filter(([rid]) => !(modelsOnly?.isOn() && isBaseline(t.experiment, rid)));
  let filters = null;
  const count = h("p", { class: "panel-sub", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy as TSV");
  const head = h("thead"), body = h("tbody");
  const more = h("p", { class: "quiet small" });
  let selects = [], visible = [];
  const fieldsFor = (exp) => {
    const lists = exp ? [SITE.experiments.find((e) => e.id === exp)?.fields || []] : SITE.experiments.map((e) => e.fields || []);
    const seen = new Map();
    for (const list of lists) for (const f of list) if (!seen.has(f.key)) seen.set(f.key, f);
    return [...seen.values()];
  };
  function buildFieldSelects() {
    const pool = tasks.filter((t) => !expSel.value || t.experiment === expSel.value);
    const was = Object.fromEntries(selects.map((sel) => [sel.dataset.key, sel.value]));
    selects = fieldsFor(expSel.value).map((f) => {
      const vals = [...new Set(pool.flatMap((t) => [].concat(t.fields?.[f.key] ?? []).map(String)))].sort(natural);
      if (vals.length < 2 || vals.length > 60) return null;
      const sel = filterSelect(f.name, [["", "Any"], ...vals.map((v) => [v, v])], was[f.key] ?? query.get(f.key), () => render());
      sel.dataset.key = f.key;
      return sel;
    }).filter(Boolean);
    filters = selects.length ? filtersMenu(selects, () => render()) : null;
    fieldBox.replaceChildren(...(filters ? [filters.menu] : []));
  }
  function latest(t) {
    const when = (rid) => `${runInfo[`${t.experiment}/${rid}`]?.date || ""} ${rid}`;
    const ids = resultsOf(t).map(([rid]) => rid).sort((a, b) => when(b).localeCompare(when(a)));
    return ids.length ? t.results[ids[0]][0][0] : null;
  }
  function render() {
    visible = tasks.filter((t) => {
      if (expSel.value && t.experiment !== expSel.value) return false;
      if (modelsOnly?.isOn() && !resultsOf(t).length) return false;
      for (const sel of selects) if (sel.value && ![].concat(t.fields?.[sel.dataset.key] ?? []).map(String).includes(sel.value)) return false;
      if (resultSel.value && (latest(t) || "skipped") !== resultSel.value) return false;
      return matches([t.id, t.title, t.summary || "", t.experiment, ...Object.values(t.fields || {}).flat().map(String)].join(" ").toLowerCase(), search.value);
    });
    filters?.update();
    keepQuery("#/tasks", { exp: expSel.value, ...Object.fromEntries(selects.map((sel) => [sel.dataset.key, sel.value])), result: resultSel.value, q: search.value, models: modelsOnly?.isOn() ? "1" : "" });
    const total = expSel.value ? tasks.filter((t) => t.experiment === expSel.value).length : tasks.length;
    count.textContent = `Showing ${visible.length.toLocaleString()} of ${total.toLocaleString()}`;
    more.textContent = visible.length > 600 ? "First 600 shown" : "";
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), expSel.value ? null : h("th", {}, "Experiment"), h("th", {}, "Results")));
    body.replaceChildren(...visible.slice(0, 600).map((t) => {
      const defs = SITE.experiments.find((e) => e.id === t.experiment)?.fields || [];
      return h("tr", {},
        h("td", { class: "wide" }, h("a", { class: "task-link name", href: taskURL(t.experiment, t.id) }, t.title),
          h("div", { class: "sub" }, t.summary ? h("span", {}, t.summary) : fieldValues(t.fields, defs))),
        expSel.value ? null : h("td", { class: "clip" }, h("a", { class: "exp-link", href: expURL(t.experiment), title: expTitle(t.experiment) }, expTitle(t.experiment))),
        h("td", {}, h("span", { class: "marks" }, resultsOf(t).flatMap(([rid, cells]) => cells.map(([st, rw, trial]) =>
          mark(st, { href: taskURL(t.experiment, t.id, rid, trial), label: `${runName(t.experiment, rid)}: ${STATUS_NAME[st]}${rw !== null && rw !== undefined ? `, reward ${num(rw)}` : ""}` }))))));
    }));
  }
  copy.addEventListener("click", () => copyTSV(copy, ["experiment", "task", "title"], visible.map((t) => [t.experiment, t.id, t.title])));
  search.addEventListener("input", render);
  buildFieldSelects();
  render();
  show(panelBox(h("h1", {}, "Tasks"), [search, expSel, fieldBox, resultSel, modelsOnly, copy], count,
    h("div", { class: "table tall" }, h("table", { class: "list" }, head, body)), more));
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
  const pages = h("div", { class: "pdf-pages" }, h("p", { class: "quiet" }, "Loading…"));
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
    .catch((e) => pages.replaceChildren(h("p", { class: "notice s-fail" }, `Couldn't render PDF (${e.message}). `, h("a", { href: url }, "Download"))));
  return pages;
}

function fileView(t, f) {
  const bar = h("div", { class: "viewer-bar" }, h("span", { class: "path" }, f ? f.path : "Overview"), f ? h("span", { class: "quiet" }, size(f.size)) : null);
  const right = h("span", { class: "right" });
  bar.append(right);
  const body = h("div", { class: "viewer-body" });
  if (!f) {
    const readme = t.files.find((x) => x.path === "README.md" && x.blob);
    if (readme) getText(`blobs/${enc(readme.blob)}`).then((tx) => body.append(markdown(tx)), () => null);
    else body.append(h("p", { class: "quiet" }, "No files"));
    return [bar, body];
  }
  if (!f.blob) { body.append(h("p", { class: "notice" }, "Over 5 MB, not included")); return [bar, body]; }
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

// The task as experiment.yaml describes it: its summary, the prompt and the reference answer, each in a box.
// A task whose prompt is a file (instruction.md, prompt.md) shows that file as its prompt.
function promptFile(t) {
  if (t.prompt) return null;
  return t.files.find((f) => f.group === "Prompt" && f.blob && ["markdown", "text"].includes(f.kind)) || null;
}
function longBox(title, extra, fill) {
  const body = h("div", { class: "box-body" });
  const more = h("button", { type: "button", class: "btn more", hidden: true }, "Show all");
  // Long text is cut to a few screens' worth; "Show all" opens it.
  const fit = () => requestAnimationFrame(() => {
    const over = body.scrollHeight > body.clientHeight + 4;
    body.classList.toggle("clipped", over);
    more.hidden = !over && !body.classList.contains("open");
  });
  more.addEventListener("click", () => { const open = body.classList.toggle("open"); more.textContent = open ? "Show less" : "Show all"; fit(); });
  fill(body, fit);
  fit();
  return panelBox(h("h2", {}, title), extra, body, more);
}
function taskBoxes(t) {
  const file = promptFile(t);
  const boxes = [
    t.summary ? panelBox(h("h2", {}, "Description"), null, h("div", { class: "box-body short" }, markdown(t.summary))) : null,
    t.prompt || file ? longBox("Prompt", file ? [h("span", { class: "quiet small mono" }, file.path)] : null, (body, fit) => {
      if (t.prompt) { body.append(markdown(t.prompt)); return; }
      body.append(h("p", { class: "quiet" }, "Loading…"));
      getText(`blobs/${enc(file.blob)}`).then((tx) => { body.replaceChildren(file.kind === "markdown" ? markdown(tx) : h("pre", { class: "text" }, tx)); fit(); },
        () => body.replaceChildren(h("p", { class: "quiet" }, `Couldn't load ${file.path}`)));
    }) : null,
    t.reference ? longBox("Reference answer", null, (body) => body.append(markdown(t.reference))) : null,
  ].filter(Boolean);
  return boxes.length ? h("div", { class: "task-boxes" }, boxes) : null;
}

const fileState = { key: null, path: undefined };
function filesPane(t) {
  const list = h("nav", { class: "file-list", "aria-label": "Task files" });
  const viewer = h("div", { class: "viewer" });
  const readme = t.files.some((x) => x.path === "README.md");
  const hasOverview = readme;
  const groups = new Map();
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
  if (hasOverview) list.append(h("div", { class: "file-group" }, h("button", { type: "button", "data-path": "", onclick: () => open(null) }, h("span", {}, "Overview"), h("span", {}))));
  for (const g of order) {
    const files = groups.get(g), pre = common(files);
    list.append(h("div", { class: "file-group" }, h("h3", {}, g), files.map((f) =>
      h("button", { type: "button", "data-path": f.path, title: f.path, onclick: () => open(f) }, h("span", {}, f.path.slice(pre.length) || f.path), h("span", {}, size(f.size))))));
  }
  // Open what was open before; else the README, or the first file that isn't already shown as the prompt.
  const shown = promptFile(t);
  const pick = t.files.find((f) => f.path === fileState.path)
    || (fileState.path === null || hasOverview ? null : t.files.find((f) => f !== shown) || t.files[0]);
  open(pick || null);
  return h("section", { class: "pane" }, h("div", { class: "pane-head" }, h("h2", {}, "Files")), h("div", { class: "files" }, list, viewer));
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

// ---- the trajectory: every step of a trial, one at a time ----------------------------------------------------
// A track of the steps over time, then the steps as a list: each a one-line title that opens to show what the
// model thought and said, the tools it called with their arguments and results, and its tokens.
// Keys: j / k (or ↓ / ↑ with the list focused) move between steps, Enter opens or closes one, e and c open or
// close them all. The open step is kept in the address (?step=N), so a link can point at it.
// A step's title: its text on one line, cut short.
const firstLine = (text, n = 160) => { const line = String(text || "").replace(/\s+/g, " ").trim(); return line.length > n ? `${line.slice(0, n - 1)}…` : line; };
// Split a shell command line into words, as sh would (quotes and backslashes); null if a quote is left open.
function shellWords(line) {
  const words = []; let word = null, q = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q === "'") { if (ch === "'") q = null; else word += ch; continue; }
    if (q === '"') {
      if (ch === '"') q = null;
      else if (ch === "\\" && '$`"\\\n'.includes(line[i + 1] ?? "")) word += line[++i];
      else word += ch;
      continue;
    }
    if (/\s/.test(ch)) { if (word !== null) words.push(word); word = null; continue; }
    word = word ?? "";
    if (ch === "'" || ch === '"') q = ch;
    else if (ch === "\\" && i + 1 < line.length) word += line[++i];
    else word += ch;
  }
  if (q) return null;
  if (word !== null) words.push(word);
  return words;
}
// `bash -lc '<command>'` (how some harnesses run every command) shows as just the command.
function unwrapShell(cmd) {
  const w = /^\S*sh\s+-\w*c\s/.test(cmd) ? shellWords(cmd) : null;
  return w && w.length === 3 && /(^|\/)(ba|z|da|k)?sh$/.test(w[0]) && /^-\w*c$/.test(w[1]) ? w[2] : cmd;
}
const rawCall = (c) => { const a = c.args || {}; const v = a.keystrokes ?? a.command ?? a.cmd ?? a.code ?? a.query; return v !== undefined ? String(v).replace(/\n$/, "") : null; };
const callText = (c) => { const v = rawCall(c); return v === null ? null : unwrapShell(v); };
// A message that only says which command ran ("Executed command: …") adds nothing to the call below it.
const echoesCall = (st) => (st.calls || []).length === 1 && rawCall(st.calls[0]) !== null &&
  String(st.message).replace(/^[\w ]{1,30}command:\s*/i, "").trim() === rawCall(st.calls[0]).trim();
function stepTitle(st) {
  const calls = st.calls || [];
  if (st.source === "user") return firstLine(st.message) || "Prompt";
  if (calls.length > 1) return `${calls.length} tool calls`;
  if (calls.length === 1) return firstLine(callText(calls[0])) || calls[0].name || "Tool call";
  return firstLine(st.analysis || st.message || st.reasoning) || (st.done ? "Done" : "Step");
}
const stepKind = (st) => (st.source === "user" ? "user" : st.source === "system" ? "system" : (st.calls || []).length ? "tool" : "agent");
const KIND_ICON = { user: "user", system: "system", tool: "tool", agent: "message" };
function argValue(v) {
  if (v === null || v === undefined) return h("span", { class: "quiet" }, "–");
  if (typeof v === "string") return v.includes("\n") || v.length > 120 ? h("pre", { class: "arg" }, v.replace(/\n$/, "")) : h("span", { class: "mono" }, v);
  if (typeof v !== "object") return h("span", { class: "mono" }, String(v));
  return h("pre", { class: "arg" }, JSON.stringify(v, null, 2));
}
function outputBlock(o) {
  const pre = h("pre", { class: "out" }, o);
  return o.length > 2400 ? h("details", { class: "long" }, h("summary", {}, `Result · ${o.length.toLocaleString()} characters`), pre) : pre;
}
function stepDetail(st) {
  const out = [];
  if (st.analysis || st.plan) {
    out.push(h("div", { class: "thought" }, st.analysis ? h("div", {}, h("h4", {}, "Analysis"), h("p", {}, inline(st.analysis))) : null,
      st.plan ? h("div", {}, h("h4", {}, "Plan"), h("p", {}, inline(st.plan))) : null));
  } else if (st.message && !echoesCall(st)) {
    out.push(h("div", { class: "said" }, h("h4", {}, st.source === "user" ? "Prompt" : "Message"),
      st.message.length > 4000 ? h("details", { class: "long" }, h("summary", {}, `${st.message.length.toLocaleString()} characters`), h("pre", { class: "text" }, st.message)) : h("pre", { class: "text" }, st.message)));
  }
  if (st.reasoning) out.push(h("details", { class: "long" }, h("summary", {}, "Reasoning"), h("pre", { class: "text" }, st.reasoning)));
  const calls = st.calls || [], outputs = st.output || [];
  // Results are matched to calls in order when there's one each; otherwise they're listed after the calls.
  const paired = calls.length === outputs.length;
  calls.forEach((c, i) => {
    const cmd = callText(c), args = Object.entries(c.args || {}).filter(([k]) => !(cmd !== null && ["keystrokes", "command", "cmd", "code", "query"].includes(k)));
    out.push(h("section", { class: "call" }, h("div", { class: "call-head" }, icon("tool"), h("span", { class: "mono" }, c.name || "tool"), calls.length > 1 ? h("span", { class: "quiet" }, `${i + 1} of ${calls.length}`) : null),
      cmd !== null ? h("pre", { class: "cmd" }, cmd) : null,
      args.length ? h("dl", { class: "args" }, args.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, argValue(v))])) : null,
      paired && outputs[i] ? outputBlock(outputs[i]) : null));
  });
  if (!paired) outputs.forEach((o) => out.push(outputBlock(o)));
  const t = st.tokens || {};
  const nums = [["Prompt tokens", t.prompt_tokens], ["Cached", t.cached_tokens], ["Output tokens", t.completion_tokens], ["Cost", st.cost_usd ? money(st.cost_usd) : null], ["Model", st.model]]
    .filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (nums.length) out.push(h("p", { class: "step-nums" }, nums.map(([k, v]) => h("span", {}, `${k} `, h("b", {}, typeof v === "number" ? v.toLocaleString() : v)))));
  out.push(h("details", { class: "raw" }, h("summary", {}, "Raw step JSON"), h("pre", { class: "text" }, JSON.stringify(st, null, 2))));
  return out;
}
function trajectoryView(d) {
  const steps = d.steps || [];
  if (!steps.length) return h("p", { class: "quiet" }, "No steps");
  const times = steps.map((st) => (st.time ? Date.parse(st.time) : NaN));
  const timed = times.filter((t) => !Number.isNaN(t)).length >= 2;
  const t0 = timed ? Math.min(...times.filter((t) => !Number.isNaN(t))) : 0;
  const t1 = timed ? Math.max(...times.filter((t) => !Number.isNaN(t))) : 0;
  const span = Math.max(t1 - t0, 1);
  const at = (i) => (timed && !Number.isNaN(times[i]) ? (times[i] - t0) / span : steps.length > 1 ? i / (steps.length - 1) : 0);
  const offset = (i) => (timed && !Number.isNaN(times[i]) ? `+${dur((times[i] - t0) / 1000) || "0s"}` : "");
  const open = new Set();
  let cur = Math.min(Math.max(Number(route().query.get("step") || 1) - 1, 0), steps.length - 1) || 0;
  if (route().query.get("step")) open.add(cur);
  const search = h("input", { type: "search", class: "search", placeholder: "Search trajectory", "aria-label": "Search trajectory" });
  const where = h("span", { class: "traj-where" });
  const prev = h("button", { type: "button", class: "btn", "aria-label": "Previous step", title: "Previous step (k)", onclick: () => go(cur - 1) }, "‹");
  const next = h("button", { type: "button", class: "btn", "aria-label": "Next step", title: "Next step (j)", onclick: () => go(cur + 1) }, "›");
  const all = h("button", { type: "button", class: "btn", onclick: () => { if (open.size === steps.length) open.clear(); else steps.forEach((_, i) => open.add(i)); draw(); } });
  // The track: a mark per step at its time, the current one with a handle above it.
  const handle = h("span", { class: "traj-handle" });
  const track = h("div", { class: "traj-track", role: "group", "aria-label": "Steps over time" }, h("span", { class: "traj-line" }), handle,
    steps.map((st, i) => h("button", { type: "button", class: `traj-dot k-${stepKind(st)}`, style: `left:${at(i) * 100}%`, title: `Step ${i + 1}${offset(i) ? ` · ${offset(i)}` : ""} · ${stepTitle(st)}`,
      "aria-label": `Step ${i + 1}`, onclick: () => go(i, true) })));
  const axis = timed ? h("div", { class: "traj-axis" }, h("span", {}, "+0s"), h("span", {}, `+${dur(span / 2000)}`), h("span", {}, `+${dur(span / 1000)}`)) : null;
  const list = h("ol", { class: "traj-steps", tabindex: "0", "aria-label": "Steps" });
  const rows = steps.map((st, i) => {
    const kind = stepKind(st);
    const t = st.tokens || {}, tok = (t.prompt_tokens || 0) + (t.completion_tokens || 0);
    const head = h("button", { type: "button", class: "traj-row", "aria-expanded": "false", onclick: () => { if (open.has(i)) open.delete(i); else open.add(i); go(i); } },
      h("span", { class: "traj-toggle", "aria-hidden": "true" }), h("span", { class: "traj-n" }, i + 1), h("span", { class: `traj-kind k-${kind}` }, icon(KIND_ICON[kind])),
      h("span", { class: `traj-title${kind === "tool" && (st.calls || []).length === 1 ? " mono" : ""}` }, stepTitle(st)),
      h("span", { class: "traj-meta" }, tok ? h("span", { title: "tokens" }, big(tok)) : null, offset(i) ? h("span", {}, offset(i)) : null));
    const body = h("div", { class: "traj-body" });
    const li = h("li", { class: `traj-step k-${kind}`, id: `step-${i + 1}` }, head, body);
    li._hay = JSON.stringify(st).toLowerCase();
    return li;
  });
  list.append(...rows);
  function draw() {
    const q = search.value.trim().toLowerCase();
    rows.forEach((li, i) => {
      const isOpen = open.has(i);
      li.hidden = Boolean(q) && !li._hay.includes(q);
      li.classList.toggle("current", i === cur);
      li.firstChild.setAttribute("aria-expanded", String(isOpen));
      if (isOpen && !li.lastChild.childNodes.length) li.lastChild.append(...stepDetail(steps[i]));
      li.lastChild.hidden = !isOpen;
    });
    track.querySelectorAll(".traj-dot").forEach((dot, i) => { dot.classList.toggle("current", i === cur); dot.classList.toggle("dim", Boolean(q) && rows[i].hidden); });
    handle.style.left = `${at(cur) * 100}%`;
    const matched = rows.filter((r) => !r.hidden).length;
    where.replaceChildren(...[h("b", {}, `Step ${cur + 1}`), ` of ${steps.length}`, offset(cur) ? h("span", { class: "quiet" }, ` · ${offset(cur)}`) : null,
      q ? h("span", { class: "quiet" }, ` · ${matched} ${matched === 1 ? "match" : "matches"}`) : null].filter(Boolean));
    all.textContent = open.size === steps.length ? "Collapse all" : "Expand all";
    prev.disabled = cur <= 0; next.disabled = cur >= steps.length - 1;
  }
  function go(i, reveal = false) {
    i = Math.min(Math.max(i, 0), steps.length - 1);
    if (rows[i].hidden) { // while searching, j and k skip the steps that don't match
      const shown = rows.map((_, n) => n).filter((n) => !rows[n].hidden);
      i = (i > cur ? shown.find((n) => n > cur) : [...shown].reverse().find((n) => n < cur)) ?? cur;
    }
    cur = i;
    if (reveal) open.add(cur);
    draw();
    const q = new URLSearchParams(route().query); q.set("step", String(cur + 1));
    history.replaceState(null, "", `#/${route().parts.map(enc).join("/")}?${q}`);
    scrollToRow(rows[cur], "nearest");
  }
  search.addEventListener("input", draw);
  const onKey = (e) => {
    if (!document.body.contains(list)) { document.removeEventListener("keydown", onKey); return; }
    if (e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    const inList = list.contains(e.target) || e.target === document.body;
    if (e.key === "j" || (inList && e.key === "ArrowDown")) { e.preventDefault(); go(cur + 1); }
    else if (e.key === "k" || (inList && e.key === "ArrowUp")) { e.preventDefault(); go(cur - 1); }
    else if (e.key === "Enter" && inList && e.target === list) { e.preventDefault(); if (open.has(cur)) open.delete(cur); else open.add(cur); draw(); }
    else if (e.key === "e") { steps.forEach((_, n) => open.add(n)); draw(); }
    else if (e.key === "c") { open.clear(); draw(); }
  };
  document.addEventListener("keydown", onKey);
  draw();
  if (route().query.get("step")) requestAnimationFrame(() => scrollToRow(rows[cur], "center"));
  return h("div", { class: "trajectory" },
    h("div", { class: "traj-top" },
      h("div", { class: "traj-bar" }, search, h("span", { class: "traj-nav" }, prev, where, next), all),
      h("div", { class: "traj-time" }, track, axis),
      h("p", { class: "traj-keys quiet small" }, "j / k to move between steps · Enter to open one · e / c to open or close all")),
    list);
}

// Scroll a step into view inside the pane that scrolls it (beside the files), without moving the page;
// where the pane doesn't scroll on its own (narrow screens), the page scrolls instead.
function scrollToRow(row, block) {
  const box = row.closest(".trial-body");
  if (!box || box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY === "visible") {
    row.scrollIntoView({ block, behavior: block === "nearest" ? "smooth" : "auto" });
    return;
  }
  const top = box.querySelector(".traj-top")?.offsetHeight || 0;
  const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
  const y = r.top - b.top + box.scrollTop;
  let to = box.scrollTop;
  if (block === "center") to = y - top - (box.clientHeight - top - Math.min(r.height, box.clientHeight)) / 2;
  else if (r.top < b.top + top) to = y - top - 8;
  else if (r.top + Math.min(r.height, 120) > b.bottom) to = y - box.clientHeight + Math.min(r.height, 120) + 8;
  box.scrollTo({ top: Math.max(0, to), behavior: block === "nearest" ? "smooth" : "auto" });
}

function filesList(files, empty) {
  if (!files?.length) return h("p", { class: "quiet" }, empty);
  return h("div", { style: "display:grid;gap:16px" }, files.map((f) => h("section", {}, h("p", { class: "mono" }, f.path, " ", h("span", { class: "quiet" }, size(f.size))),
    f.text !== undefined ? h("pre", { class: "text short" }, f.text || "(empty)") : h("p", { class: "quiet small" }, f.binary ? "Binary" : "Too large"))));
}

// `nav` steps through the task's trials: { prev, next } (addresses or null) and where this one sits.
async function trialPane(t, cur, tab, nav = null) {
  const type = TYPES[t.type] || TYPES.harbor;
  let tabNow = type.tabs.some(([k]) => k === tab) ? tab : "summary";
  const d = cur.detail ? await getGz(`data/e/${enc(t.experiment)}/r/${enc(cur.run)}/trials/${enc(cur.id)}.json.gz`).catch(() => null) : null;
  const tok = cur.tokens ? (cur.tokens.input || 0) + (cur.tokens.output || 0) : null;
  const numbers = h("div", { class: "trial-numbers" }, h("span", { class: `status-pill s-${cur.status}` }, mark(cur.status), statusName(cur)),
    h("span", {}, "reward ", score(cur.reward)), cur.turns ? h("span", {}, icon("steps"), h("b", {}, cur.turns), " steps") : null,
    cur.seconds ? h("span", {}, icon("clock"), h("b", {}, dur(cur.seconds))) : null, tok ? h("span", {}, icon("tokens"), h("b", {}, big(tok))) : null,
    cur.cost_usd ? h("span", {}, icon("cost"), h("b", {}, money(cur.cost_usd))) : null);
  const counts = { steps: d?.steps?.length, artifacts: d?.artifacts?.length, logs: d?.logs?.length };
  if (tabNow !== "summary" && !counts[tabNow]) tabNow = "summary";
  const trialScores = Object.entries(cur.scores || {}).filter(([, v]) => typeof v === "number");
  const facts = [cur.note || cur.error ? h("p", { class: cur.error ? "notice s-fail" : "quiet" }, cur.error || cur.note) : null,
    trialScores.length ? h("section", {}, h("h3", {}, "Scores"), h("dl", { class: "pairs" }, trialScores.flatMap(([k, v]) => [h("dt", {}, k.replace(/_/g, " ")), h("dd", { class: "mono-cell" }, num(v))]))) : null]
    .filter(Boolean);
  // Tabs with nothing in them are left out; a trial that only has a summary shows no tab bar at all.
  const shownTabs = type.tabs.filter(([k]) => k === "summary" || counts[k]);
  const tabs = shownTabs.length < 2 ? null : h("nav", { class: "tabs", "aria-label": "Trial" }, shownTabs.map(([k, l]) => h("a", { href: taskURL(t.experiment, t.id, cur.run, cur.id, k),
    "aria-current": k === tabNow ? "page" : null, onclick: () => { keepScroll = true; } }, l, counts[k] ? h("span", { class: "n" }, counts[k]) : null)));
  let body;
  if (!d) body = h("div", { style: "display:grid;gap:18px" }, facts.length ? facts : h("p", { class: "quiet" }, cur.status === "skipped" ? "Not run" : "No details"));
  else if (tabNow === "steps") body = trajectoryView(d);
  else if (tabNow === "artifacts") body = filesList(d.artifacts, "No artifacts");
  else if (tabNow === "logs") body = filesList(d.logs, "No logs");
  else {
    const rewards = Object.entries(d.rewards || {}).filter(([, v]) => typeof v === "number");
    body = h("div", { style: "display:grid;gap:22px" },
      counts.steps ? h("p", {}, h("a", { class: "btn traj-open", href: taskURL(t.experiment, t.id, cur.run, cur.id, "steps") }, icon("steps"),
        `Open the trajectory · ${plural(counts.steps, "step")}`)) : null,
      facts,
      d.exception ? h("div", { class: "notice s-fail" }, h("b", {}, d.exception.type), `: ${(d.exception.message || "").split("\n")[0]}`,
        d.exception.traceback ? h("details", {}, h("summary", {}, "Traceback"), h("pre", { class: "text" }, d.exception.traceback)) : null) : null,
      timeline(d),
      rewards.length ? h("section", {}, h("h3", {}, "Rewards"), h("dl", { class: "pairs" }, rewards.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, score(v))]))) : null,
      (d.panels || []).map(panel),
      d.agent ? h("p", { class: "quiet small" }, [d.agent.name, d.agent.version, d.agent.model_info?.name].filter(Boolean).join(" · ")) : null);
  }
  if (cur.task_version) numbers.append(h("span", { class: "version-tag" }, `task ${vtag(cur.task_version)}`));
  const step = (href, label, sym) => h(href ? "a" : "span", { class: "btn", href, "aria-label": label, title: label, "aria-disabled": href ? null : "true",
    onclick: href ? () => { keepScroll = true; } : null }, sym);
  const stepper = nav && nav.total > 1 ? h("div", { class: "trial-stepper" }, step(nav.prev, "Previous trial", "‹"),
    h("span", { class: "quiet small" }, `Trial ${nav.index + 1} of ${nav.total}`), step(nav.next, "Next trial", "›")) : null;
  const pane = h("section", { class: "pane trial-pane", "data-tab": tabNow },
    h("div", { class: "pane-head" }, h("div", { class: "pane-title" }, h("h2", { class: "model-name" }, runIcon({ model: cur.model, name: cur.runName, baseline: cur.baseline }), cur.runName), stepper), numbers),
    d ? tabs : null, h("div", { class: "trial-body" }, body));
  // On a touch screen, swiping sideways across the trial moves to the next or previous one.
  let start = null;
  pane.addEventListener("touchstart", (e) => { const p = e.touches[0]; start = e.touches.length === 1 ? [p.clientX, p.clientY] : null; }, { passive: true });
  pane.addEventListener("touchend", (e) => {
    if (!start || !nav) return;
    const p = e.changedTouches[0], dx = p.clientX - start[0], dy = p.clientY - start[1];
    start = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) / 2 || e.target.closest("pre, .traj-track, .tabs, input")) return;
    const to = dx < 0 ? nav.next : nav.prev;
    if (to) { keepScroll = true; location.hash = to.slice(1); }
  });
  return pane;
}

// Moving between a trial's tabs, or from one trial to the next, slides the new view in from the side it's on.
const lastTrial = { key: null, trial: -1, tab: -1 };
function slideIn(pane, key, trialIndex, tabIndex) {
  const same = lastTrial.key === key;
  const dir = !same ? 0 : trialIndex !== lastTrial.trial ? Math.sign(trialIndex - lastTrial.trial) : Math.sign(tabIndex - lastTrial.tab);
  Object.assign(lastTrial, { key, trial: trialIndex, tab: tabIndex });
  if (!dir || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const whole = trialIndex !== -1 && dir && same && pane.dataset.trialChanged;
  for (const el of pane.querySelectorAll(whole ? ".pane-head, .tabs, .trial-body" : ".trial-body")) el.classList.add(dir > 0 ? "slide-next" : "slide-prev");
}

// The workspace remembers, for this viewer, how wide the files pane is and whether the trial is expanded.
const LAYOUT_KEY = "evals-viewer:workspace";
const layout = (() => { try { return { split: 46, expanded: false, ...JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}") }; } catch { return { split: 46, expanded: false }; } })();
const saveLayout = () => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch { /* private window: forget it */ } };
const clampSplit = (v) => Math.min(75, Math.max(20, v));

// A bar between the panes: drag it (or focus it and use ← →) to share the width; double-click puts it back.
function splitHandle(ws) {
  const handle = h("div", { class: "ws-handle", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize the files and trial panes",
    tabindex: "0", "aria-valuemin": "20", "aria-valuemax": "75", title: "Drag to resize · double-click to reset" });
  const set = (v) => { layout.split = clampSplit(v); ws.style.setProperty("--split", `${layout.split}%`); handle.setAttribute("aria-valuenow", String(Math.round(layout.split))); };
  set(layout.split);
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault(); handle.setPointerCapture(e.pointerId); ws.classList.add("resizing");
    const r = ws.getBoundingClientRect();
    const move = (ev) => set(((ev.clientX - r.left) / r.width) * 100);
    const up = () => { handle.removeEventListener("pointermove", move); ws.classList.remove("resizing"); saveLayout(); };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  });
  handle.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowLeft" ? -2 : e.key === "ArrowRight" ? 2 : 0;
    if (d) { e.preventDefault(); set(layout.split + d); saveLayout(); }
  });
  handle.addEventListener("dblclick", () => { set(46); saveLayout(); });
  return handle;
}
// A button on the trial that gives it the workspace's whole width, and back.
function expandButton(ws) {
  const btn = h("button", { type: "button", class: "btn icon-btn ws-expand" });
  const draw = () => {
    ws.classList.toggle("expanded", layout.expanded);
    btn.replaceChildren(icon(layout.expanded ? "collapse" : "expand"));
    const label = layout.expanded ? "Show the files beside the trial" : "Expand the trial to full width";
    btn.setAttribute("aria-label", label); btn.title = label; btn.setAttribute("aria-pressed", String(layout.expanded));
  };
  btn.addEventListener("click", () => { layout.expanded = !layout.expanded; saveLayout(); draw(); });
  draw();
  return btn;
}

// The task's files stay as they were (open file, scroll) while you move between its trials.
const filesKeep = { key: null, el: null };
function keptFiles(t) {
  const key = `${t.experiment}/${t.id}`;
  if (filesKeep.key !== key || !filesKeep.el) Object.assign(filesKeep, { key, el: filesPane(t) });
  filesKeep.scroll = [...filesKeep.el.querySelectorAll(".file-list, .viewer")].map((x) => x.scrollTop);
  return filesKeep.el;
}
function restoreFiles() {
  if (!filesKeep.el || !filesKeep.scroll) return;
  filesKeep.el.querySelectorAll(".file-list, .viewer").forEach((x, i) => { x.scrollTop = filesKeep.scroll[i] || 0; });
}

// One card per run: its name and numbers on one line, then a square for each of its trials on this task.
function runCard(t, r, list, cur, tab, versions) {
  const scored = list.filter((x) => x.status !== "skipped" && x.status !== "error");
  const mean = (xs) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null);
  const rw = mean(scored.map((x) => x.reward).filter((v) => typeof v === "number"));
  const secs = mean(scored.map((x) => x.seconds).filter((v) => typeof v === "number"));
  const stat = (k, v) => h("span", {}, h("span", { class: "quiet" }, k, " "), v);
  return h("article", { class: `run-card${cur && cur.run === r.id ? " current" : ""}` },
    h("div", { class: "run-card-head" },
      h("span", { class: "model-name" }, runIcon(r), h("a", { class: "name", href: runURL(t.experiment, r.id) }, list[0].runName)),
      namesModel(r) ? null : h("span", { class: "quiet small mono" }, r.model),
      r.harness ? h("span", { class: "quiet small" }, r.harness) : null,
      versions ? h("span", { class: "version-tag" }, [...new Set(list.map((tr) => tr.task_version).filter(Boolean))].sort(natural).map(vtag).join(", ") || "–") : null,
      h("span", { class: "run-card-stats" }, stat("trials", list.length), stat("avg score", score(rw)), secs !== null ? stat("avg time", dur(secs)) : null,
        r.date ? stat("run", day(r.date)) : null)),
    h("div", { class: "marks big" }, list.map((tr) => mark(tr.status, { href: taskURL(t.experiment, t.id, r.id, tr.id, tab), current: cur && tr.run === cur.run && tr.id === cur.id,
      label: `${statusName(tr)}${tr.reward !== undefined && tr.reward !== null ? `, reward ${num(tr.reward)}` : ""}${tr.note ? `, ${tr.note}` : ""}`,
      onclick: () => { keepScroll = true; } }))));
}

let keepScroll = false;
const versionPick = { key: null, value: "" };
async function viewTask(exp, id, runId, trialId, tab) {
  const [t, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/t/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  if (fileState.key !== `${exp}/${id}`) { fileState.key = `${exp}/${id}`; fileState.path = undefined; }
  const runs = (await Promise.all(x.leaderboard.map((b) => getJSON(`data/e/${enc(exp)}/r/${enc(b.id)}.json`).catch(() => null)))).filter(Boolean);
  const label = runLabels(runs);
  const every = runs.map((r) => [r, r.trial_rows.filter((tr) => tr.task === id).map((tr) => ({ ...tr, run: r.id, runName: label(r), model: r.model, baseline: r.baseline }))]);
  // Which version of the task to show results for, when its trials ran on more than one.
  const current = t.version !== undefined && t.version !== null ? String(t.version) : null;
  const versions = [...new Set([current, ...every.flatMap(([, l]) => l.map((tr) => tr.task_version))].filter((v) => v !== undefined && v !== null).map(String))].sort(natural).reverse();
  if (versionPick.key !== `${exp}/${id}`) Object.assign(versionPick, { key: `${exp}/${id}`, value: "" });
  if (versionPick.value && !versions.includes(versionPick.value)) versionPick.value = "";
  const versionSel = versions.length > 1 ? filterSelect("Task version", [["", "All versions"],
    ...versions.map((v) => [v, v === (current ?? versions[0]) ? `${vtag(v)} (current)` : vtag(v)])], versionPick.value,
    () => { versionPick.value = versionSel.value; keepScroll = true; navigate(); }) : null;
  const byRun = every.map(([r, l]) => [r, versionPick.value ? l.filter((tr) => String(tr.task_version ?? "") === versionPick.value) : l]).filter(([, l]) => l.length);
  const trials = byRun.flatMap(([, l]) => l);
  const cur = trials.find((tr) => tr.run === runId && tr.id === trialId) || trials.find((tr) => tr.run === runId) || trials[0];
  const at = cur ? trials.indexOf(cur) : -1;
  const link = (tr) => (tr ? taskURL(exp, id, tr.run, tr.id, tab) : null);
  const right = cur ? await trialPane(t, cur, tab, { prev: link(trials[at - 1]), next: link(trials[at + 1]), index: at, total: trials.length })
    : h("section", { class: "pane" }, h("div", { class: "trial-body" }, h("p", { class: "quiet" }, "No trials")));
  if (cur) {
    const type = TYPES[t.type] || TYPES.harbor;
    if (lastTrial.key === `${exp}/${id}` && lastTrial.trial !== at) right.dataset.trialChanged = "1";
    slideIn(right, `${exp}/${id}`, at, type.tabs.findIndex(([k]) => k === right.dataset.tab));
  }
  const counts = Object.fromEntries(STATUS.map(([k]) => [k, trials.filter((tr) => tr.status === k).length]));
  const scored = trials.filter((tr) => typeof tr.reward === "number" && tr.status !== "skipped" && tr.status !== "error");
  const secs = trials.map((tr) => tr.seconds).filter((v) => typeof v === "number").sort((a, b) => a - b);
  const tok = trials.reduce((n, tr) => n + (tr.tokens ? (tr.tokens.input || 0) + (tr.tokens.output || 0) : 0), 0);
  const bestRun = byRun.filter(([r]) => !r.baseline).map(([r, l]) => { const sc = l.filter((tr) => typeof tr.reward === "number" && tr.status !== "error");
    return [l[0].runName, sc.length ? sc.reduce((a, tr) => a + tr.reward, 0) / sc.length : null]; }).filter(([, v]) => v !== null).sort((a, b) => b[1] - a[1])[0];
  // The files and the trial side by side, each scrolling on its own; the page opens on them for a trajectory.
  const workspace = h("div", { class: `workspace${t.files.length ? "" : " solo"}`, "data-focus": right.dataset.tab === "steps" ? "trajectory" : null });
  if (t.files.length) {
    workspace.append(keptFiles(t), splitHandle(workspace), right);
    right.querySelector(".pane-title")?.append(expandButton(workspace));
  } else workspace.append(right);
  const defs = x.fields || [];
  const fieldChips = defs.flatMap((f) => [].concat(t.fields?.[f.key] ?? []).map(String).filter(Boolean)
    .map((v) => chip(bare(v) && !f.many ? `${lowerFirst(f.name)} ${v}` : v, "field", null)));
  show(
    pageHead({ crumbs: [h("a", { href: "#/" }, "Experiments"), h("a", { href: expURL(exp) }, x.title)], title: t.title,
      chips: [current ? h("span", { class: "chip version" }, vtag(current)) : null, ...fieldChips],
      meta: [t.title !== t.id ? h("span", { class: "mono" }, t.id) : null] }),
    cards(
      card("Trials", "trials", trials.length, `${plural(byRun.length, "run")} · ${counts.pass} pass`, trials.length ? resultsBar(counts) : null),
      card("Best score", "score", score(bestRun?.[1] ?? null), bestRun?.[0]),
      secs.length ? card("Median time", "clock", dur(secs[Math.floor(secs.length / 2)])) : null,
      tok ? card("Tokens", "tokens", big(tok), `${big(Math.round(tok / trials.length))} per trial`) : null),
    taskBoxes(t),
    byRun.length || versionSel ? h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Runs"), h("span", { class: "count" }, `${plural(byRun.length, "run")} · ${plural(trials.length, "trial")}`),
      versionSel ? h("div", { class: "toolbar end" }, versionSel) : null),
      h("div", { class: "run-cards" }, byRun.map(([r, l]) => runCard(t, r, l, cur, tab, Boolean(versionSel))))) : null,
    workspace);
  restoreFiles();
}

// ---- runs --------------------------------------------------------------------------------------------

async function viewRuns() {
  const runs = await getJSON("data/runs.json");
  const labels = Object.fromEntries(SITE.experiments.map((e) => [e.id, runLabels(runs.filter((r) => r.experiment === e.id))]));
  const anyCost = runs.some((r) => r.cost_usd), anyTok = runs.some((r) => r.tokens);
  show(panelBox(h("h1", {}, "Runs"), null, h("p", { class: "panel-sub" }, `Showing ${runs.length}`),
    h("div", { class: "table" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Experiment"), h("th", {}, "Harness"),
      h("th", {}, "Trials"), h("th", { class: "num" }, "Pass"), h("th", { class: "num" }, "Avg steps"), anyTok ? h("th", { class: "num" }, "Tokens") : null,
      anyCost ? h("th", { class: "num" }, "Cost") : null, h("th", {}, "Date"), h("th", { class: "num" }, "Score"))),
      h("tbody", {}, runs.map((r) => h("tr", {},
        h("td", { class: "wide" }, h("span", { class: "model-name" }, runIcon(r), h("a", { class: "name", href: runURL(r.experiment, r.id) }, labels[r.experiment]?.(r) || r.name)),
          namesModel(r) ? null : h("div", { class: "sub mono" }, r.model)),
        h("td", { class: "clip" }, h("a", { href: expURL(r.experiment), title: expTitle(r.experiment) }, expTitle(r.experiment))),
        h("td", { class: "nowrap" }, r.harness || "–"),
        h("td", { class: "mono-cell" }, trialsText(r.counts, r.finished, r.trials)),
        h("td", { class: "num" }, pct(r.pass_rate)),
        h("td", { class: "num mono-cell" }, r.median_turns ?? "–"),
        anyTok ? h("td", { class: "num mono-cell" }, big(r.tokens)) : null, anyCost ? h("td", { class: "num mono-cell" }, money(r.cost_usd)) : null,
        h("td", { class: "small nowrap" }, day(r.date)),
        h("td", { class: "num mono-cell" }, score(r.reward)))))))));
}

async function viewRun(exp, id, query) {
  const [r, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/r/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  const rowOf = Object.fromEntries(x.rows.map((row) => [row.task, row]));
  const has = (f) => r.trial_rows.some((t) => f(t) !== null && f(t) !== undefined);
  const col = { turns: has((t) => t.turns), seconds: has((t) => t.seconds), tokens: has((t) => t.tokens) };
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search", "aria-label": "Search trials" });
  const statusSel = filterSelect("Result", [["", "All results"], ...STATUS.map(([k, l]) => [k, l])], query.get("result"), () => render());
  const count = h("p", { class: "panel-sub", "aria-live": "polite" });
  const body = h("tbody"), more = h("p", { class: "quiet small" });
  const hay = (t) => { const row = rowOf[t.task] || {};
    return [t.task, row.title || "", t.note || "", t.error || "", ...Object.values(row.fields || {}).flat().map(String)].join(" ").toLowerCase(); };
  const render = () => {
    const rows = r.trial_rows.filter((t) => (!statusSel.value || t.status === statusSel.value) && matches(hay(t), search.value));
    keepQuery(runURL(exp, id), { q: search.value, result: statusSel.value });
    count.textContent = `Showing ${rows.length.toLocaleString()} of ${r.trial_rows.length.toLocaleString()}`;
    more.textContent = rows.length > 1000 ? "First 1,000 shown" : "";
    body.replaceChildren(...rows.slice(0, 1000).map((t) => {
      const title = rowOf[t.task]?.title;
      return h("tr", {},
        h("td", { class: "wide" }, h("span", { class: "with-mark" }, mark(t.status, { href: taskURL(exp, t.task, r.id, t.id) }),
          h("a", { class: "task-link", href: taskURL(exp, t.task, r.id, t.id, t.turns ? "steps" : undefined) }, title || t.task)),
          title && title !== t.task ? h("div", { class: "sub mono" }, t.task) : null),
        h("td", { class: "num mono-cell" }, score(t.reward)), col.turns ? h("td", { class: "num mono-cell" }, t.turns ?? "–") : null,
        col.seconds ? h("td", { class: "num mono-cell" }, dur(t.seconds)) : null,
        col.tokens ? h("td", { class: "num mono-cell" }, big(t.tokens ? (t.tokens.input || 0) + (t.tokens.output || 0) : null)) : null,
        h("td", { class: "small" }, t.error || t.note || ""));
    }));
  };
  search.addEventListener("input", render);
  render();
  const report = r.report ? h("section", { class: "panel" }, h("div", { class: "panel-head" }, h("h2", {}, "Report")), h("p", { class: "quiet" }, "Loading…")) : null;
  if (report) getText(`data/e/${enc(exp)}/r/${enc(id)}/report.md`).then((tx) => report.lastChild.replaceWith(markdown(tx)), () => report.lastChild.replaceWith(h("p", { class: "quiet" }, "No report")));
  const dims = extraDims([r]).map((d) => [d, r.scores[d]]);
  // One field's breakdown at a time; the "Ran" column is what the mean is over.
  const groups = r.by_field.filter((g) => g.rows.length > 1);
  const groupBox = h("div", {});
  const drawGroup = (key) => {
    const g = groups.find((x) => x.key === key) || groups[0];
    groupBox.replaceChildren(h("div", { class: "table" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, g.name), h("th", { class: "num" }, "Ran"),
      h("th", { class: "num" }, "Mean reward"), h("th", { class: "num" }, "Pass"), h("th", {}, "Results"))),
      h("tbody", {}, [...g.rows].sort((a, b) => natural(String(a.value), String(b.value))).map((row) => h("tr", {},
        h("td", {}, h("a", { href: `#/tasks?exp=${enc(exp)}&${enc(g.key)}=${enc(row.value)}` }, row.value)),
        h("td", { class: "num" }, (row.finished ?? row.trials).toLocaleString()), rewardCell(row.reward), h("td", { class: "num" }, pct(row.pass_rate)),
        h("td", { class: "results" }, resultsBar(row.counts))))))));
  };
  const groupSel = groups.length ? h("select", { "aria-label": "Field", onchange: (e) => drawGroup(e.target.value) }, groups.map((g) => h("option", { value: g.key }, g.name))) : null;
  if (groups.length) drawGroup(groups[0].key);
  show(
    pageHead({ crumbs: [h("a", { href: "#/" }, "Experiments"), h("a", { href: expURL(exp) }, x.title)], title: r.name,
      chips: [r.model && r.model !== r.name ? modelChip(r.model) : null, r.harness ? chip(r.harness, "type", "runs") : null,
        ...(r.links || []).map((l) => chip(l.label, "source", "source", l.url))],
      meta: [r.date ? day(r.date) : null], lede: r.note }),
    cards(
      card("Score", "score", score(r.reward), r.pass_rate !== null ? `${pct(r.pass_rate)} pass` : null,
        dims.length ? dims.map(([k, v]) => `${k} ${num(v)}`).join(" · ") : null),
      card("Trials", "trials", r.finished.toLocaleString(), r.finished !== r.trials ? `of ${r.trials.toLocaleString()} · ${(r.trials - r.finished).toLocaleString()} not run` : "all ran", resultsBar(r.counts)),
      r.median_seconds !== null ? card("Median time", "clock", dur(r.median_seconds), r.median_turns !== null ? `${r.median_turns} steps` : null) : null,
      r.tokens ? card("Tokens", "tokens", big(r.tokens), `${big(Math.round(r.tokens / Math.max(r.finished, 1)))} per trial`) : null,
      r.cost_usd ? card("Cost", "cost", money(r.cost_usd)) : null),
    passAtK(passSeries([r], Object.values(r.trial_rows.reduce((m, tr) => {
      (m[tr.task] ||= { task: tr.task, cells: { [r.id]: [] } }).cells[r.id].push(tr); return m; }, {})), (b) => b.name), { curveOnly: true }),
    panelBox(h("h2", {}, "Trials"), [search, statusSel], count,
      h("div", { class: "table tall" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Task"), h("th", { class: "num" }, "Reward"),
        col.turns ? h("th", { class: "num" }, "Steps") : null, col.seconds ? h("th", { class: "num" }, "Agent time") : null,
        col.tokens ? h("th", { class: "num" }, "Tokens") : null, h("th", {}, "Note"))), body)), more),
    groups.length ? panelBox(h("h2", {}, "By field"), [groupSel], groupBox) : null,
    report);
}

// ---- routing ------------------------------------------------------------------------------------------

function markNav(section) {
  for (const a of document.querySelectorAll(".masthead nav a")) {
    if (a.dataset.section === section) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
}

// Moving to another page is a fresh load: data is asked for again (the server answers "unchanged" cheaply),
// and if a newer build of the site is out the whole page reloads to pick it up. Moving between trials, tabs
// and steps of one task, or changing a filter, stays on the page.
let lastPage = null;
const pageOf = (parts) => (parts[0] === "e" && parts[2] === "t" ? parts.slice(0, 4) : parts).join("/");
async function refresh() {
  cache.clear();
  filesKeep.key = null;
  const next = await getJSON("data/site.json");
  if (next.generated !== SITE.generated) { location.reload(); return false; }
  SITE = next;
  return true;
}

async function navigate(force = false) {
  const { parts, query } = route();
  const page = pageOf(parts), newPage = force || (lastPage !== null && page !== lastPage);
  lastPage = page;
  try {
    if (newPage && !(await refresh())) return;
    if (parts[0] === "e" && parts[1] && parts[2] === "t" && parts[3]) { markNav("experiments"); await viewTask(parts[1], parts[3], parts[4], parts[5], parts[6]); }
    else if (parts[0] === "e" && parts[1] && parts[2] === "r" && parts[3]) { markNav("runs"); await viewRun(parts[1], parts[3], query); }
    else if (parts[0] === "e" && parts[1]) { markNav("experiments"); await viewExperiment(parts[1], query); }
    else if (parts[0] === "tasks") { markNav("tasks"); await viewTasks(query); }
    else if (parts[0] === "runs") { markNav("runs"); await viewRuns(); }
    else { markNav("experiments"); await viewHome(query); }
    // A trajectory opens scrolled to itself; every other page opens at the top.
    const focus = document.querySelector("[data-focus]");
    if (!keepScroll) { if (focus) focus.scrollIntoView({ block: "start" }); else window.scrollTo(0, 0); }
    keepScroll = false;
    if (newPage) { app.classList.remove("page-in"); void app.offsetWidth; app.classList.add("page-in"); }
  } catch (err) {
    show(h("p", { class: "notice s-fail" }, `Error: ${err.message}`), h("p", {}, h("a", { href: "#/" }, "Back")));
  }
}

(async function start() {
  try {
    SITE = await getJSON("data/site.json");
  } catch (err) {
    show(h("p", { class: "notice s-fail" }, `Missing data/site.json (${err.message})`));
    return;
  }
  document.title = SITE.title;
  document.getElementById("site-title").textContent = SITE.title;
  document.getElementById("site-links").replaceChildren(...(SITE.links || []).map((l) => h("a", { href: l.url }, l.label)));
  // Footer: just the GitHub mark, linking to the repository the site is built from.
  document.getElementById("colophon").replaceChildren(...(SITE.repo ? [h("a", { class: "gh-mark", href: `https://github.com/${SITE.repo}`,
    "aria-label": `${SITE.repo} on GitHub`, title: `${SITE.repo} on GitHub` },
    s("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", fill: "currentColor" }, s("path", { d: GITHUB_MARK })))] : []));
  // Theme: auto (follow the OS), light or dark; the choice is kept in this browser only.
  const THEMES = [["auto", "Auto", "auto"], ["light", "Light", "sun"], ["dark", "Dark", "moon"]];
  const themeBtn = document.getElementById("theme");
  const readTheme = () => { try { return localStorage.getItem("evals-theme") || "auto"; } catch { return "auto"; } };
  const setTheme = (t) => {
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { if (t === "auto") localStorage.removeItem("evals-theme"); else localStorage.setItem("evals-theme", t); } catch { /* private mode */ }
    const [, label, ic] = THEMES.find(([k]) => k === t) || THEMES[0];
    themeBtn?.replaceChildren(icon(ic), label);
    themeBtn?.setAttribute("title", `Theme: ${label.toLowerCase()} (click to change)`);
  };
  if (themeBtn) {
    setTheme(readTheme());
    themeBtn.addEventListener("click", () => { const i = THEMES.findIndex(([k]) => k === readTheme()); setTheme(THEMES[(i + 1) % THEMES.length][0]); });
  }
  const NAV_ICONS = { experiments: "experiment", tasks: "tasks", runs: "runs" };
  for (const a of document.querySelectorAll(".masthead nav a")) a.prepend(icon(NAV_ICONS[a.dataset.section] || "tag"));
  // Menus close on Escape or a click outside them.
  const closeMenus = (except) => document.querySelectorAll("details.menu[open]").forEach((d) => { if (d !== except) d.open = false; });
  document.addEventListener("click", (e) => closeMenus(e.target.closest("details.menu")));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(null); });
  window.addEventListener("hashchange", () => navigate());
  // A link to the page you're on (the section you're in, the breadcrumb, the site name) reloads it too.
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="#/"]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.closest(".workspace")) return;
    if (a.getAttribute("href") === location.hash || (a.getAttribute("href") === "#/" && !location.hash)) { e.preventDefault(); navigate(true); }
  });
  navigate();
})();
