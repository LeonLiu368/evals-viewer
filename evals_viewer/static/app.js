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
function originLine(origin) {
  const out = [];
  const add = origin?.added, chg = origin?.changed, draft = origin?.draft;
  if (draft) out.push(h("span", {}, h("span", { class: "badge" }, "Draft"), " ", h("a", { href: draft.url }, `#${draft.number}`), draft.author ? ` by ${draft.author}` : ""));
  if (add?.pr) out.push(h("span", {}, "added in ", h("a", { href: add.pr.url }, `#${add.pr.number}`), add.pr.author ? ` by ${add.pr.author}` : "", `, ${day(add.date)}`));
  else if (add) out.push(h("span", {}, "added ", add.commit_url ? h("a", { href: add.commit_url }, add.sha.slice(0, 7)) : add.sha.slice(0, 7), `, ${day(add.date)}`));
  if (chg?.pr) out.push(h("span", {}, "updated in ", h("a", { href: chg.pr.url }, `#${chg.pr.number}`), `, ${day(chg.date)}`));
  else if (chg) out.push(h("span", {}, `updated ${day(chg.date)}`));
  return out;
}
function sourceLink(src) {
  if (!src) return null;
  return h("span", {}, src.url ? h("a", { href: src.url }, src.name || src.url) : src.name);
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

function rewardCell(v) {
  return h("td", { class: "num" }, h("span", { class: "bar" }, h("span", { style: `width:${Math.round((v || 0) * 100)}%` })), num(v));
}
function expTable(exps) {
  return h("div", { class: "table" }, h("table", { class: "list" },
    h("thead", {}, h("tr", {}, h("th", {}, "Experiment"), h("th", { class: "opt" }, "Type"), h("th", { class: "num opt" }, "Tasks"), h("th", { class: "num opt" }, "Runs"),
      h("th", { class: "num" }, "Best reward"), h("th", { class: "opt" }, "Results"), h("th", { class: "opt" }, "Pull request"), h("th", { class: "opt" }, "Updated"))),
    h("tbody", {}, exps.map((e) => {
      const pr = e.origin?.draft || e.origin?.changed?.pr || e.origin?.added?.pr;
      const when = e.origin?.draft?.updated_at || e.origin?.changed?.date || e.origin?.added?.date;
      return h("tr", {},
        h("td", { class: "wide" }, h("a", { class: "name", href: expURL(e.id) }, e.title), h("div", { class: "sub mono" }, e.id)),
        h("td", { class: "opt" }, TYPES[e.type]?.name || e.type),
        h("td", { class: "num opt" }, e.task_count.toLocaleString()), h("td", { class: "num opt" }, e.runs.length),
        rewardCell(e.best_reward ?? e.reward),
        h("td", { class: "results opt" }, resultsBar(e.counts)),
        h("td", { class: "nowrap opt" }, pr ? h("a", { href: pr.url }, `#${pr.number}`) : "–", pr?.author ? h("span", { class: "quiet" }, ` ${pr.author}`) : null),
        h("td", { class: "small nowrap opt" }, day(when)));
    }))));
}

async function viewHome() {
  const exps = await getJSON("data/experiments.json");
  const merged = exps.filter((e) => !e.draft), drafts = exps.filter((e) => e.draft);
  show(
    merged.length || !drafts.length ? h("section", {}, h("div", { class: "section-head" }, h("h1", {}, "Experiments"), h("span", { class: "count" }, merged.length)),
      merged.length ? expTable(merged) : h("p", { class: "quiet" }, "No experiments yet. ", SITE.repo
        ? h("a", { href: `https://github.com/${SITE.repo}/blob/main/docs/publishing.md` }, "How to add one")
        : "See docs/publishing.md", ".")) : null,
    drafts.length ? h("section", {}, h("div", { class: "section-head" }, h(merged.length ? "h2" : "h1", {}, "Drafts"), h("span", { class: "count" }, drafts.length)),
      expTable(drafts)) : null);
}

// Score parts that add nothing beside the mean reward (the same number under another name) are left out.
function extraDims(rows, reward = (b) => b.reward) {
  const dims = [...new Set(rows.flatMap((b) => Object.keys(b.scores || {})))];
  return dims.filter((d) => rows.some((b) => b.scores?.[d] !== undefined && b.scores?.[d] !== null && Math.abs(b.scores[d] - (reward(b) ?? NaN)) > 0.005));
}
function stats(items) {
  return h("dl", { class: "stats" }, items.filter(Boolean).map(([k, v, note]) => h("div", {}, h("dt", {}, k), h("dd", {}, v, note ? h("small", {}, note) : null))));
}

async function viewExperiment(id, query) {
  const x = await getJSON(`data/e/${enc(id)}.json`);
  const board = x.leaderboard;
  const tokens = board.reduce((n, b) => n + (b.tokens || 0), 0);
  const dims = extraDims(board);
  const anyCost = board.some((b) => b.cost_usd);
  show(
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments")),
      h("h1", {}, x.title), x.description ? h("p", { class: "lede" }, x.description) : null,
      h("p", { class: "byline" }, h("span", {}, TYPES[x.type]?.name || x.type), sourceLink(x.source), originLine(x.origin))),
    stats([
      ["Best reward", num(x.best_reward ?? x.reward)],
      ["Tasks", x.task_count.toLocaleString(), x.attempts > 1 ? ` ×${x.attempts}` : null],
      ["Trials", x.finished.toLocaleString(), x.finished !== x.trials ? ` / ${x.trials.toLocaleString()}` : null],
      ["Runs", board.length],
      tokens ? ["Tokens", big(tokens)] : null,
      x.cost_usd ? ["Cost", money(x.cost_usd)] : null]),
    twoOrOne(h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Runs")),
      h("div", { class: "table" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Harness"), h("th", { class: "num" }, "Mean reward"),
        h("th", { class: "num" }, "Pass"), h("th", {}, "Results"), dims.map((d) => h("th", { class: "num" }, d)), anyCost ? h("th", { class: "num" }, "Cost") : null, h("th", {}, "Date"))),
        h("tbody", {}, board.map((b) => h("tr", {},
          h("td", { class: "wide" }, h("a", { class: "run-link name", href: runURL(x.id, b.id) }, b.name), b.note ? h("div", { class: "sub" }, b.note) : null,
            b.model && b.model !== b.name ? h("div", { class: "sub mono" }, b.model) : null),
          h("td", {}, b.harness || "–"),
          rewardCell(b.reward),
          h("td", { class: "num" }, pct(b.pass_rate)),
          h("td", { class: "results" }, resultsBar(b.counts), b.finished !== b.trials ? h("div", { class: "sub" }, `${b.finished} / ${b.trials}`) : null),
          dims.map((d) => h("td", { class: "num" }, num(b.scores?.[d]))),
          anyCost ? h("td", { class: "num" }, b.cost_usd ? money(b.cost_usd) : "–") : null,
          h("td", { class: "small nowrap" }, day(b.date)))))))),
      passAtK(board)),
    gridSection(x, board, query));
}

// A filter dropdown: the first option is "everything", and the box is marked while anything else is picked.
function filterSelect(label, options, value, onchange) {
  const sel = h("select", { "aria-label": label, onchange: () => { sel.classList.toggle("set", Boolean(sel.value)); onchange(); } },
    options.map(([v, l]) => h("option", { value: v, selected: v === (value || "") }, l)));
  sel.classList.toggle("set", Boolean(sel.value));
  return sel;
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

function gridSection(x, board, query) {
  const defs = x.fields || [], keys = defs.map((f) => f.key);
  const label = runLabels(board);
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search tasks", "aria-label": "Search tasks" });
  const VIEWS = [["", "All results"], ["pass", "Any pass"], ["partial", "Any partial"], ["fail", "Any fail"], ["all_fail", "All fail"],
    ["error", "Any error"], ["skipped", "Any not run"], ["differ", "Runs differ"]];
  const viewSel = filterSelect("Results", VIEWS, query.get("result"), () => render());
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
    h("div", { class: "menu-body" }, board.map((b) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: true,
      onchange: (e) => { if (e.target.checked) cols.add(b.id); else cols.delete(b.id); render(); } }), label(b))))) : null;
  const count = h("span", { class: "count", "aria-live": "polite" });
  const copy = h("button", { type: "button", class: "btn" }, "Copy as TSV");
  const head = h("thead"), body = h("tbody");
  const more = h("p", { class: "quiet small" });
  let visible = [];
  function keep(row, runs) {
    const cells = runs.map((b) => row.cells[b.id] || []);
    const all = cells.flat(), view = viewSel.value;
    const statuses = cells.map((c) => (c.length ? c.map((t) => t.status).sort().join() : "skipped"));
    if (view === "all_fail" && !(all.length && all.every((c) => c.status === "fail"))) return false;
    else if (view === "differ" && new Set(statuses).size < 2) return false;
    else if (view === "skipped" && !statuses.some((v) => v.includes("skipped"))) return false;
    else if (["pass", "partial", "fail", "error"].includes(view) && !all.some((c) => c.status === view)) return false;
    for (const sel of fieldSels) if (sel.value && ![].concat(row.fields?.[sel.dataset.key] ?? []).map(String).includes(sel.value)) return false;
    const fields = keys.flatMap((k) => [].concat(row.fields?.[k] ?? []).map(String));
    return matches([row.task, row.title, ...fields].join(" ").toLowerCase(), search.value);
  }
  function render() {
    const runs = board.filter((b) => cols.has(b.id));
    colLabel.textContent = `Runs ${runs.length}/${board.length}`;
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), runs.map((b) => h("th", { class: "run-col" }, h("a", { href: runURL(x.id, b.id) }, b.name),
      b.note ? h("div", { class: "sub" }, b.note) : label(b) !== b.name ? h("div", { class: "sub" }, day(b.date)) : null))));
    visible = x.rows.filter((r) => keep(r, runs));
    filters?.update();
    keepQuery(expURL(x.id), { q: search.value, result: viewSel.value, ...Object.fromEntries(fieldSels.map((sel) => [sel.dataset.key, sel.value])) });
    count.textContent = `${visible.length.toLocaleString()} of ${x.rows.length.toLocaleString()}`;
    more.textContent = visible.length > 1000 ? `First 1,000 shown` : "";
    body.replaceChildren(...visible.slice(0, 1000).map((row) => h("tr", {},
      h("td", { class: "wide" }, h("a", { class: "task-link name", href: taskURL(x.id, row.task) }, row.title),
        h("div", { class: "sub" }, row.title !== row.task ? h("span", { class: "mono" }, row.task) : null, fieldValues(row.fields, defs))),
      runs.map((b) => {
        const cells = row.cells[b.id] || [];
        if (!cells.length) return h("td", { class: "quiet" }, "–");
        const rw = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return h("td", {}, h("div", { class: "cell" }, h("span", { class: "marks" }, cells.map((c) => mark(c.status, {
          href: taskURL(x.id, row.task, b.id, c.id), label: `${STATUS_NAME[c.status]}${c.reward !== undefined && c.reward !== null ? `, reward ${num(c.reward)}` : ""}${c.note ? `, ${c.note}` : ""}` }))),
          rw.length ? h("span", { class: "r" }, num(rw.reduce((a, v) => a + v, 0) / rw.length)) : null));
      }))));
  }
  copy.addEventListener("click", () => {
    const runs = board.filter((b) => cols.has(b.id));
    copyTSV(copy, ["task", "title", ...keys, ...runs.flatMap((b) => [`${label(b)} result`, `${label(b)} reward`])],
      visible.map((r) => [r.task, r.title, ...keys.map((k) => [].concat(r.fields?.[k] ?? []).join(" ")), ...runs.flatMap((b) => {
        const cells = r.cells[b.id] || [], rw = cells.map((c) => c.reward).filter((v) => v !== undefined && v !== null);
        return [cells.map((c) => c.status).join(" "), rw.length ? (rw.reduce((a, v) => a + v, 0) / rw.length).toFixed(4) : ""];
      })]));
  });
  search.addEventListener("input", render);
  render();
  return h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Tasks")),
    h("div", { class: "toolbar" }, search, viewSel, filters?.menu, columns, count, copy),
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
  let filters = null;
  const count = h("span", { class: "count", "aria-live": "polite" });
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
    const ids = Object.keys(t.results).sort((a, b) => when(b).localeCompare(when(a)));
    return ids.length ? t.results[ids[0]][0][0] : null;
  }
  function render() {
    visible = tasks.filter((t) => {
      if (expSel.value && t.experiment !== expSel.value) return false;
      for (const sel of selects) if (sel.value && ![].concat(t.fields?.[sel.dataset.key] ?? []).map(String).includes(sel.value)) return false;
      if (resultSel.value && (latest(t) || "skipped") !== resultSel.value) return false;
      return matches([t.id, t.title, t.summary || "", t.experiment, ...Object.values(t.fields || {}).flat().map(String)].join(" ").toLowerCase(), search.value);
    });
    filters?.update();
    keepQuery("#/tasks", { exp: expSel.value, ...Object.fromEntries(selects.map((sel) => [sel.dataset.key, sel.value])), result: resultSel.value, q: search.value });
    const total = expSel.value ? tasks.filter((t) => t.experiment === expSel.value).length : tasks.length;
    count.textContent = `${visible.length.toLocaleString()} of ${total.toLocaleString()}`;
    more.textContent = visible.length > 600 ? "First 600 shown" : "";
    head.replaceChildren(h("tr", {}, h("th", {}, "Task"), expSel.value ? null : h("th", {}, "Experiment"), h("th", {}, "Results")));
    body.replaceChildren(...visible.slice(0, 600).map((t) => {
      const defs = SITE.experiments.find((e) => e.id === t.experiment)?.fields || [];
      return h("tr", {},
        h("td", { class: "wide" }, h("a", { class: "task-link name", href: taskURL(t.experiment, t.id) }, t.title),
          h("div", { class: "sub" }, t.summary ? h("span", {}, t.summary) : fieldValues(t.fields, defs))),
        expSel.value ? null : h("td", { class: "clip" }, h("a", { class: "exp-link", href: expURL(t.experiment), title: expTitle(t.experiment) }, expTitle(t.experiment))),
        h("td", {}, h("span", { class: "marks" }, Object.entries(t.results).flatMap(([rid, cells]) => cells.map(([st, rw, trial]) =>
          mark(st, { href: taskURL(t.experiment, t.id, rid, trial), label: `${runName(t.experiment, rid)}: ${STATUS_NAME[st]}${rw !== null && rw !== undefined ? `, reward ${num(rw)}` : ""}` }))))));
    }));
  }
  copy.addEventListener("click", () => copyTSV(copy, ["experiment", "task", "title"], visible.map((t) => [t.experiment, t.id, t.title])));
  search.addEventListener("input", render);
  buildFieldSelects();
  render();
  show(
    h("section", {}, h("div", { class: "section-head" }, h("h1", {}, "Tasks")),
      h("div", { class: "toolbar" }, search, expSel, fieldBox, resultSel, count, copy),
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
    if (t.prompt) body.append(h("h3", {}, "Prompt"), markdown(t.prompt));
    if (t.reference) body.append(h("h3", {}, "Reference answer"), markdown(t.reference));
    if (readme) getText(`blobs/${enc(readme.blob)}`).then((tx) => body.append(markdown(tx)), () => null);
    if (!t.prompt && !t.reference && !readme) body.append(h("p", { class: "quiet" }, "No files"));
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

const fileState = { key: null, path: undefined };
function filesPane(t) {
  const list = h("nav", { class: "file-list", "aria-label": "Task files" });
  const viewer = h("div", { class: "viewer" });
  const readme = t.files.some((x) => x.path === "README.md");
  const hasOverview = Boolean(t.prompt || t.reference || readme);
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
  const pick = t.files.find((f) => f.path === fileState.path)
    || (fileState.path === null ? null : t.files.find((f) => f.group === "Prompt") || t.files.find((f) => f.path === "instruction.md"));
  open(pick || (hasOverview || !t.files.length ? null : t.files[0]));
  return h("section", { class: "pane" }, h("div", { class: "pane-head" }, h("h2", {}, t.files.length ? "Files" : "Task")),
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
  if (!d.steps?.length) return h("p", { class: "quiet" }, "No steps");
  return h("ol", { class: "steps" }, d.steps.map((st, i) => {
    const who = ["agent", "user", "system"].includes(st.source) ? st.source : "system";
    const body = [];
    if (st.analysis || st.plan) {
      body.push(h("div", { class: "thought" }, st.analysis ? h("p", {}, h("b", {}, "Analysis"), st.analysis) : null, st.plan ? h("p", {}, h("b", {}, "Plan"), st.plan) : null));
    } else if (st.message) {
      const pre = h("pre", { class: "text" }, st.message);
      body.push(st.message.length > 700 ? h("details", {}, h("summary", {}, `${st.message.length.toLocaleString()} chars`), pre) : pre);
    }
    if (st.reasoning) body.push(h("details", {}, h("summary", {}, "Reasoning"), h("pre", { class: "text" }, st.reasoning)));
    for (const c of st.calls || []) {
      const keys = c.args && (c.args.keystrokes ?? c.args.command ?? c.args.cmd);
      body.push(h("pre", { class: "cmd" }, keys !== undefined ? String(keys).replace(/\n$/, "") : `${c.name}(${JSON.stringify(c.args)})`));
    }
    for (const o of st.output || []) body.push(o.length > 1500 ? h("details", {}, h("summary", {}, `Output, ${o.length.toLocaleString()} chars`), h("pre", { class: "out" }, o)) : h("pre", { class: "out" }, o));
    if (st.done) body.push(h("p", { class: "quiet small" }, "Done"));
    const tok = st.tokens?.prompt_tokens || st.tokens?.completion_tokens ? `${big(st.tokens.prompt_tokens)} in, ${big(st.tokens.completion_tokens)} out` : null;
    return h("li", { class: `step ${who}` }, h("div", { class: "step-who" }, h("b", {}, who === "user" ? "Prompt" : who === "agent" ? "Agent" : "System"),
      `step ${st.id ?? i + 1}`, st.time ? h("div", {}, clock(st.time)) : null, tok ? h("div", {}, tok) : null), h("div", { class: "step-body" }, body));
  }));
}

function filesList(files, empty) {
  if (!files?.length) return h("p", { class: "quiet" }, empty);
  return h("div", { style: "display:grid;gap:16px" }, files.map((f) => h("section", {}, h("p", { class: "mono" }, f.path, " ", h("span", { class: "quiet" }, size(f.size))),
    f.text !== undefined ? h("pre", { class: "text short" }, f.text || "(empty)") : h("p", { class: "quiet small" }, f.binary ? "Binary" : "Too large"))));
}

async function trialPane(t, trials, cur, tab) {
  const type = TYPES[t.type] || TYPES.harbor;
  const tabNow = type.tabs.some(([k]) => k === tab) ? tab : "summary";
  const d = cur.detail ? await getGz(`data/e/${enc(t.experiment)}/r/${enc(cur.run)}/trials/${enc(cur.id)}.json.gz`).catch(() => null) : null;
  const byRun = new Map();
  for (const tr of trials) { if (!byRun.has(tr.run)) byRun.set(tr.run, []); byRun.get(tr.run).push(tr); }
  const picker = h("div", { class: "picker" }, h("div", { class: "picker-runs" }, [...byRun.entries()].map(([rid, list]) =>
    h("span", { class: `picker-run${rid === cur.run ? " current" : ""}`, title: list[0].runNote || "" },
      rid === cur.run ? h("a", { class: "run-link", href: runURL(t.experiment, rid) }, list[0].runName) : list[0].runName,
      h("span", { class: "marks" }, list.map((tr) => mark(tr.status, { href: taskURL(t.experiment, t.id, rid, tr.id, tabNow), current: tr.run === cur.run && tr.id === cur.id,
        label: `${list[0].runName}: ${STATUS_NAME[tr.status]}${tr.reward !== undefined ? `, reward ${num(tr.reward)}` : ""}`, onclick: () => { keepScroll = true; } })))))));
  const tok = cur.tokens ? (cur.tokens.input || 0) + (cur.tokens.output || 0) : null;
  const numbers = h("div", { class: "trial-numbers" }, h("span", { class: `status s-${cur.status}` }, STATUS_NAME[cur.status]),
    h("span", {}, "reward ", h("b", {}, num(cur.reward))), cur.turns ? h("span", {}, h("b", {}, cur.turns), " steps") : null,
    cur.seconds ? h("span", {}, "agent time ", h("b", {}, dur(cur.seconds))) : null, tok ? h("span", {}, h("b", {}, big(tok)), " tokens") : null,
    cur.cost_usd ? h("span", {}, h("b", {}, money(cur.cost_usd))) : null);
  const counts = { steps: d?.steps?.length, artifacts: d?.artifacts?.length, logs: d?.logs?.length };
  const tabs = h("nav", { class: "tabs", "aria-label": "Trial" }, type.tabs.map(([k, l]) => h("a", { href: taskURL(t.experiment, t.id, cur.run, cur.id, k),
    "aria-current": k === tabNow ? "page" : null, onclick: () => { keepScroll = true; } }, l, counts[k] ? h("span", { class: "n" }, counts[k]) : null)));
  let body;
  if (!d) body = h("p", { class: "quiet" }, cur.status === "skipped" ? "Not run" : "No details");
  else if (tabNow === "steps") body = stepsView(d);
  else if (tabNow === "artifacts") body = filesList(d.artifacts, "No artifacts");
  else if (tabNow === "logs") body = filesList(d.logs, "No logs");
  else {
    const rewards = Object.entries(d.rewards || {}).filter(([, v]) => typeof v === "number");
    body = h("div", { style: "display:grid;gap:22px" },
      d.exception ? h("div", { class: "notice s-fail" }, h("b", {}, d.exception.type), `: ${(d.exception.message || "").split("\n")[0]}`,
        d.exception.traceback ? h("details", {}, h("summary", {}, "Traceback"), h("pre", { class: "text" }, d.exception.traceback)) : null) : null,
      timeline(d),
      rewards.length ? h("section", {}, h("h3", {}, "Rewards"), h("dl", { class: "pairs" }, rewards.flatMap(([k, v]) => [h("dt", {}, k), h("dd", { class: "num" }, num(v))]))) : null,
      (d.panels || []).map(panel),
      d.agent ? h("p", { class: "quiet small" }, [d.agent.name, d.agent.version, d.agent.model_info?.name].filter(Boolean).join(" · ")) : null);
  }
  return h("section", { class: "pane" }, h("div", { class: "trial-top" }, picker, numbers), tabs, h("div", { class: "trial-body" }, body));
}

let keepScroll = false;
async function viewTask(exp, id, runId, trialId, tab) {
  const [t, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/t/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  if (fileState.key !== `${exp}/${id}`) { fileState.key = `${exp}/${id}`; fileState.path = undefined; }
  const runs = await Promise.all(x.leaderboard.map((b) => getJSON(`data/e/${enc(exp)}/r/${enc(b.id)}.json`).catch(() => null)));
  const label = runLabels(runs.filter(Boolean));
  const trials = runs.filter(Boolean).flatMap((r) => r.trial_rows.filter((tr) => tr.task === id).map((tr) => ({ ...tr, run: r.id, runName: label(r), runNote: r.note })));
  const cur = trials.find((tr) => tr.run === runId && tr.id === trialId) || trials.find((tr) => tr.run === runId) || trials[0];
  const right = cur ? await trialPane(t, trials, cur, tab)
    : h("section", { class: "pane" }, h("div", { class: "trial-body" }, h("p", { class: "quiet" }, "No trials")));
  show(
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), " / ", h("a", { href: expURL(exp) }, x.title)),
      h("h1", {}, t.title), t.summary ? h("p", { class: "lede" }, t.summary) : null,
      h("p", { class: "byline" }, h("span", { class: "mono" }, t.id), fieldValues(t.fields, x.fields || []))),
    h("div", { class: "task-split" }, filesPane(t), right));
}

// ---- runs --------------------------------------------------------------------------------------------

async function viewRuns() {
  const runs = await getJSON("data/runs.json");
  const labels = Object.fromEntries(SITE.experiments.map((e) => [e.id, runLabels(runs.filter((r) => r.experiment === e.id))]));
  const anyCost = runs.some((r) => r.cost_usd);
  show(
    h("section", {}, h("div", { class: "section-head" }, h("h1", {}, "Runs"), h("span", { class: "count" }, runs.length)),
      h("div", { class: "table" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Run"), h("th", {}, "Experiment"), h("th", {}, "Harness"),
        h("th", { class: "num" }, "Mean reward"), h("th", { class: "num" }, "Pass"), h("th", {}, "Results"), h("th", { class: "num" }, "Tokens"),
        anyCost ? h("th", { class: "num" }, "Cost") : null, h("th", {}, "Date"))),
        h("tbody", {}, runs.map((r) => h("tr", {},
          h("td", { class: "wide" }, h("a", { class: "run-link name", href: runURL(r.experiment, r.id) }, labels[r.experiment]?.(r) || r.name),
            r.model && r.model !== r.name ? h("div", { class: "sub mono" }, r.model) : null),
          h("td", { class: "clip" }, h("a", { class: "exp-link", href: expURL(r.experiment), title: expTitle(r.experiment) }, expTitle(r.experiment))),
          h("td", { class: "nowrap" }, r.harness || "–"),
          rewardCell(r.reward),
          h("td", { class: "num" }, pct(r.pass_rate)),
          h("td", { class: "results" }, resultsBar(r.counts), r.finished !== r.trials ? h("div", { class: "sub" }, `${r.finished} / ${r.trials} ran`) : null),
          h("td", { class: "num" }, big(r.tokens)), anyCost ? h("td", { class: "num" }, money(r.cost_usd)) : null, h("td", { class: "small nowrap" }, day(r.date)))))))));
}

async function viewRun(exp, id, query) {
  const [r, x] = await Promise.all([getJSON(`data/e/${enc(exp)}/r/${enc(id)}.json`), getJSON(`data/e/${enc(exp)}.json`)]);
  const rowOf = Object.fromEntries(x.rows.map((row) => [row.task, row]));
  const search = h("input", { type: "search", class: "search", value: query.get("q") || "", placeholder: "Search", "aria-label": "Search trials" });
  const statusSel = filterSelect("Result", [["", "All results"], ...STATUS.map(([k, l]) => [k, l])], query.get("result"), () => render());
  const count = h("span", { class: "count", "aria-live": "polite" });
  const body = h("tbody"), more = h("p", { class: "quiet small" });
  const hay = (t) => { const row = rowOf[t.task] || {};
    return [t.task, row.title || "", t.note || "", t.error || "", ...Object.values(row.fields || {}).flat().map(String)].join(" ").toLowerCase(); };
  const render = () => {
    const rows = r.trial_rows.filter((t) => (!statusSel.value || t.status === statusSel.value) && matches(hay(t), search.value));
    keepQuery(runURL(exp, id), { q: search.value, result: statusSel.value });
    count.textContent = `${rows.length.toLocaleString()} of ${r.trial_rows.length.toLocaleString()}`;
    more.textContent = rows.length > 1000 ? "First 1,000 shown" : "";
    body.replaceChildren(...rows.slice(0, 1000).map((t) => {
      const title = rowOf[t.task]?.title;
      return h("tr", {},
        h("td", { class: "wide" }, h("span", { class: "with-mark" }, mark(t.status, { href: taskURL(exp, t.task, r.id, t.id) }),
          h("a", { class: "task-link", href: taskURL(exp, t.task, r.id, t.id) }, title || t.task)),
          title && title !== t.task ? h("div", { class: "sub mono" }, t.task) : null),
        h("td", { class: "num" }, num(t.reward)), h("td", { class: "num" }, t.turns ?? "–"), h("td", { class: "num" }, dur(t.seconds)),
        h("td", { class: "num" }, big(t.tokens ? (t.tokens.input || 0) + (t.tokens.output || 0) : null)),
        h("td", { class: "small" }, t.error || t.note || ""));
    }));
  };
  search.addEventListener("input", render);
  render();
  const report = r.report ? h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Report")), h("p", { class: "quiet" }, "Loading…")) : null;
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
    h("section", { class: "page-head" }, h("p", { class: "crumbs" }, h("a", { href: "#/" }, "Experiments"), " / ", h("a", { href: expURL(exp) }, x.title)),
      h("h1", {}, r.name), r.note ? h("p", { class: "lede" }, r.note) : null,
      h("p", { class: "byline" }, r.model && r.model !== r.name ? h("span", { class: "mono" }, r.model) : null, r.harness ? h("span", {}, r.harness) : null,
        r.date ? h("span", {}, day(r.date)) : null, (r.links || []).map((l) => h("a", { href: l.url }, l.label)))),
    stats([
      ["Mean reward", num(r.reward)],
      r.pass_rate !== null ? ["Pass", pct(r.pass_rate)] : null,
      ...dims.map(([k, v]) => [k, num(v)]),
      ["Trials", r.finished.toLocaleString(), r.finished !== r.trials ? ` / ${r.trials.toLocaleString()}` : null],
      r.median_seconds !== null ? ["Median time", dur(r.median_seconds)] : null,
      r.median_turns !== null ? ["Median steps", r.median_turns] : null,
      r.tokens ? ["Tokens", big(r.tokens)] : null,
      r.cost_usd ? ["Cost", money(r.cost_usd)] : null]),
    h("div", { class: "results-wide" }, resultsBar(r.counts), key(r.counts)),
    passAtK([r]),
    h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "Trials")),
      h("div", { class: "toolbar" }, search, statusSel, count),
      h("div", { class: "table tall" }, h("table", { class: "list" }, h("thead", {}, h("tr", {}, h("th", {}, "Task"), h("th", { class: "num" }, "Reward"),
        h("th", { class: "num" }, "Steps"), h("th", { class: "num" }, "Agent time"), h("th", { class: "num" }, "Tokens"), h("th", {}, "Note"))), body)), more),
    groups.length ? h("section", {}, h("div", { class: "section-head" }, h("h2", {}, "By"), groupSel), groupBox) : null,
    report);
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
    else if (parts[0] === "e" && parts[1] && parts[2] === "r" && parts[3]) { markNav("runs"); await viewRun(parts[1], parts[3], query); }
    else if (parts[0] === "e" && parts[1]) { markNav("experiments"); await viewExperiment(parts[1], query); }
    else if (parts[0] === "tasks") { markNav("tasks"); await viewTasks(query); }
    else if (parts[0] === "runs") { markNav("runs"); await viewRuns(); }
    else { markNav("experiments"); await viewHome(); }
    if (!keepScroll) window.scrollTo(0, 0);
    keepScroll = false;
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
  const links = [...(SITE.links || [])];
  if (SITE.repo) links.push({ label: "GitHub", url: `https://github.com/${SITE.repo}` });
  document.getElementById("site-links").replaceChildren(...links.map((l) => h("a", { href: l.url }, l.label)));
  document.getElementById("colophon").replaceChildren(`Built ${day(SITE.generated)}`);
  // Menus close on Escape or a click outside them.
  const closeMenus = (except) => document.querySelectorAll("details.menu[open]").forEach((d) => { if (d !== except) d.open = false; });
  document.addEventListener("click", (e) => closeMenus(e.target.closest("details.menu")));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(null); });
  window.addEventListener("hashchange", navigate);
  navigate();
})();
