"""Build the static site from every experiment in the repo (experiments/*/experiment.yaml).

    data/site.json                       title, links, the experiments, counts
    data/experiments.json                every experiment with its numbers and the PR that added it
    data/e/<exp>.json                    one experiment: runs ranked, the task x run grid, its task fields
    data/e/<exp>/t/<task>.json           one task: title, fields, its files
    data/e/<exp>/r/<run>.json            one run: numbers, pass@k, results by each field, its trials
    data/e/<exp>/r/<run>/trials/*.gz     each trial in full (copied as is)
    data/e/<exp>/r/<run>/report.md       the run's notes, if any
    data/tasks.json, data/runs.json      every task and every run, across experiments
    blobs/<sha256>.<ext>                 task file contents, stored once however many tasks share them
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import statistics
import subprocess
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from math import comb
from pathlib import Path

import yaml

from evals_viewer.experiment import STATUSES, TYPES, find, load

STATIC = Path(__file__).resolve().parent / "static"
MAX_FILE = 5_000_000
RUNNABLE = {".html", ".htm", ".xhtml", ".xht", ".svg", ".svgz", ".xml", ".xsl", ".js", ".mjs"}
SKIP_PARTS = {"__pycache__", ".git", ".DS_Store", "node_modules", ".venv"}
# How a Harbor task's files are grouped in the file list (a prefix match; an experiment can add its own).
HARBOR_GROUPS = [("instruction.md", "Prompt"), ("solution/", "Reference solution"), ("tests/", "Verification"),
                 ("environment/", "Environment"), ("task.toml", "Task metadata"), ("README.md", "Task metadata")]
GENERIC_GROUPS = [("instruction.md", "Prompt"), ("prompt.md", "Prompt"), ("prompt.txt", "Prompt"), ("README.md", "About")]


def _write(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, separators=(",", ":"), sort_keys=True, ensure_ascii=False))


def _mean(values: list) -> float | None:
    values = [v for v in values if v is not None]
    return round(statistics.mean(values), 4) if values else None


def _median(values: list) -> float | None:
    values = [v for v in values if v is not None]
    return round(statistics.median(values), 1) if values else None


def pass_at_k(trials: list[dict]) -> dict[str, float]:
    """Unbiased pass@k over tasks (Chen et al. 2021), for k up to the fewest attempts any task had."""
    by_task = defaultdict(list)
    for t in trials:
        if t["status"] != "skipped":
            by_task[t["task"]].append(t["status"] == "pass")
    if not by_task:
        return {}
    out = {}
    for k in range(1, min(len(v) for v in by_task.values()) + 1):
        vals = [1.0 if n - c < k else 1 - comb(n - c, k) / comb(n, k) for n, c in ((len(a), sum(a)) for a in by_task.values())]
        out[str(k)] = round(sum(vals) / len(vals), 4)
    return out


def stats(trials: list[dict]) -> dict:
    counts = Counter(t["status"] for t in trials)
    scored = [t for t in trials if t["status"] not in ("skipped", "error")]
    dims = sorted({k for t in scored for k in (t.get("scores") or {})})
    per_task = Counter(t["task"] for t in trials)
    return {
        "trials": len(trials), "finished": len(trials) - counts["skipped"], "tasks": len(per_task),
        "attempts": max(per_task.values(), default=0), "counts": {s: counts[s] for s in STATUSES},
        "reward": _mean([t.get("reward") for t in scored]),
        "pass_rate": round(counts["pass"] / len(scored), 4) if scored else None,
        "scores": {d: _mean([(t.get("scores") or {}).get(d) for t in scored]) for d in dims},
        "median_turns": _median([t.get("turns") for t in scored]), "median_seconds": _median([t.get("seconds") for t in scored]),
        "tokens": sum(((t.get("tokens") or {}).get("input") or 0) + ((t.get("tokens") or {}).get("output") or 0) for t in trials),
        "pass_at_k": pass_at_k(trials),
    }


def _values(task: dict, key: str) -> list[str]:
    v = (task.get("fields") or {}).get(key)
    return [] if v is None else [str(x) for x in v] if isinstance(v, list) else [str(v)]


def by_field(run: dict, tasks: dict, fields: list[dict]) -> list[dict]:
    out = []
    for f in fields:
        groups = defaultdict(list)
        for t in run["trials"]:
            for v in _values(tasks.get(t["task"], {}), f["key"]):
                groups[v].append(t)
        if groups:
            rows = [{"value": v, **{k: st[k] for k in ("trials", "finished", "reward", "pass_rate", "counts")}} for v, st in ((v, stats(ts)) for v, ts in groups.items())]
            out.append({"key": f["key"], "name": f.get("name", f["key"]), "rows": sorted(rows, key=lambda r: (-r["trials"], r["value"]))})
    return out


# --- task files ---------------------------------------------------------------------------------------

# Baselines: the oracle (runs the reference solution, so it should score 1) and nop (does nothing, so it should
# score 0). They check the tasks rather than a model, so they're named the same everywhere and never "best".
BASELINES = {"oracle": "oracle", "nop": "nop", "noop": "nop", "no-op": "nop"}


def baseline_of(run: dict) -> str | None:
    """`oracle` or `nop` when the run is one: its model, name or id says so, or its harness is Harbor's
    `oracle` or `nop` agent ("oracle 1.0.0"), whatever the run is called ("Oracle (scripted)", "No-op agent")."""
    harness = str(run.get("harness") or "").split()
    for key in (*(str(v or "").strip().lower() for v in (run.get("model"), run.get("name"), run.get("id"))),
                harness[0].lower() if harness else ""):
        if key in BASELINES:
            return BASELINES[key]
    return None


def file_kind(path: str) -> str:
    p = path.lower()
    return ("pdf" if p.endswith(".pdf") else "markdown" if p.endswith((".md", ".markdown"))
            else "image" if p.endswith((".png", ".jpg", ".jpeg", ".gif", ".webp")) else "text")


def group_of(path: str, groups: list[tuple[str, str]]) -> str:
    best = None
    for prefix, name in groups:
        if (path == prefix or (prefix.endswith("/") and path.startswith(prefix))) and (best is None or len(prefix) > len(best[0])):
            best = (prefix, name)
    return best[1] if best else "Other files"


class Blobs:
    def __init__(self, out: Path):
        self.dir = out / "blobs"
        self.dir.mkdir(parents=True, exist_ok=True)
        self.cache: dict[tuple[str, int, int], str] = {}

    def put(self, path: Path) -> str:
        st = path.stat()
        key = (str(path.resolve()), st.st_size, st.st_mtime_ns)
        if key not in self.cache:
            data = path.read_bytes()
            ext = path.suffix.lower() if 1 < len(path.suffix) <= 9 and path.suffix[1:].isalnum() else ""
            if ext in RUNNABLE:  # a browser would run these if opened from the site: store them as plain text
                ext += ".txt"
            name = hashlib.sha256(data).hexdigest() + ext
            if not (self.dir / name).exists():
                (self.dir / name).write_bytes(data)
            self.cache[key] = name
        return self.cache[key]


def task_files(folder: Path, groups: list[tuple[str, str]], blobs: Blobs) -> list[dict]:
    if not folder.is_dir():
        return []
    files = []
    for path in sorted(p for p in folder.rglob("*") if p.is_file()):
        rel = path.relative_to(folder).as_posix()
        if any(part in SKIP_PARTS for part in rel.split("/")):
            continue
        size = path.stat().st_size
        entry = {"path": rel, "group": group_of(rel, groups), "kind": file_kind(rel), "size": size}
        if size <= MAX_FILE:
            entry["blob"] = blobs.put(path)
        files.append(entry)
    return files


# --- where each experiment came from ------------------------------------------------------------------

def _git(repo: Path, *args: str) -> str:
    try:
        return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _pull(repo_slug: str, sha: str, token: str | None) -> dict | None:
    req = urllib.request.Request(f"https://api.github.com/repos/{repo_slug}/commits/{sha}/pulls",
                                 headers={"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            pulls = json.loads(resp.read())
    except Exception:  # offline, rate-limited, not on GitHub: the site just goes without the link
        return None
    pulls = [p for p in pulls if isinstance(p, dict)] if isinstance(pulls, list) else []
    pr = next((p for p in pulls if p.get("merged_at")), pulls[0] if pulls else None)
    return {"number": pr["number"], "url": pr["html_url"], "title": pr.get("title"), "author": (pr.get("user") or {}).get("login"),
            "merged_at": pr.get("merged_at")} if pr else None


def provenance(repo: Path, exp_dir: Path, repo_slug: str | None, token: str | None) -> dict:
    """The commits (and, on GitHub, the pull requests) that added the experiment and last changed it."""
    if not exp_dir.resolve().is_relative_to(repo.resolve()) or not _git(repo, "rev-parse", "--is-inside-work-tree"):
        return {}
    rel = exp_dir.resolve().relative_to(repo.resolve()).as_posix()

    def entry(sha: str, when: str) -> dict:
        out = {"sha": sha, "date": when}
        if repo_slug:
            out["commit_url"] = f"https://github.com/{repo_slug}/commit/{sha}"
            if pr := _pull(repo_slug, sha, token):
                out["pr"] = pr
        return out

    added = _git(repo, "log", "--format=%H %cI", "--diff-filter=A", "--", f"{rel}/experiment.yaml").splitlines()
    changed = _git(repo, "log", "-1", "--format=%H %cI", "--", rel).split()
    out = {}
    if added:
        out["added"] = entry(*added[-1].split())
    if len(changed) == 2 and (not added or changed[0] != added[-1].split()[0]):
        out["changed"] = entry(*changed)
    return out


# --- the build ----------------------------------------------------------------------------------------

def site_config(repo: Path) -> dict:
    path = repo / "site.yaml"
    data = yaml.safe_load(path.read_text()) if path.is_file() else {}
    return data if isinstance(data, dict) else {}


def build(repo: Path, out: Path, *, repo_slug: str | None = None, token: str | None = None,
          experiments_dir: Path | None = None, links: bool = True, drafts: list[dict] | None = None) -> dict:
    """Write the site for every experiment under `experiments_dir` (default <repo>/experiments), plus `drafts`:
    experiments from open pull requests (see drafts.py), each {"dir", "root", "pr"}, shown as not merged."""
    repo = Path(repo)
    experiments_dir = Path(experiments_dir) if experiments_dir else repo / "experiments"
    repo_slug = repo_slug if repo_slug is not None else os.environ.get("GITHUB_REPOSITORY")
    token = token if token is not None else os.environ.get("GITHUB_TOKEN")
    config = site_config(repo)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(STATIC, out)
    # Tag the page's script and styles with this version so browsers fetch the new ones after an update.
    version = hashlib.sha256(b"".join((STATIC / n).read_bytes() for n in ("app.js", "logos.js", "style.css"))).hexdigest()[:12]
    index = out / "index.html"
    index.write_text(index.read_text().replace('href="style.css"', f'href="style.css?v={version}"')
                     .replace('src="app.js"', f'src="app.js?v={version}"').replace('src="logos.js"', f'src="logos.js?v={version}"'))
    (out / ".nojekyll").write_text("")
    blobs = Blobs(out)
    data = out / "data"
    exps, all_tasks, all_runs = [], [], []
    merged = find(experiments_dir)
    sources = [(d, repo, None) for d in merged] + [(d["dir"], d["root"], d["pr"]) for d in drafts or []]
    taken = {d.name for d in merged}
    for exp_dir, root, draft in sources:
        ex = load(exp_dir, root)
        meta, tasks, runs = ex["meta"], ex["tasks"], ex["runs"]
        eid = meta["id"]
        if draft:  # a pull request that changes a merged experiment shows beside it, not over it
            eid = f"{eid}.pr{draft['number']}" if eid in taken else eid
            taken.add(eid)
        fields = (meta.get("tasks") or {}).get("fields") or []
        groups = (HARBOR_GROUPS if meta.get("type") == "harbor" else GENERIC_GROUPS) + \
            [(g["path"], g["name"]) for g in (meta.get("tasks") or {}).get("file_groups") or []]
        origin = {"draft": draft} if draft else provenance(repo, exp_dir, repo_slug, token) if links else {}
        summaries = []
        for run in runs.values():
            s = {**{k: run.get(k) for k in ("id", "name", "model", "harness", "date", "note", "cost_usd", "settings", "links")},
                 "experiment": eid, "report": (run["dir"] / "report.md").is_file(), **stats(run["trials"])}
            if baseline_of(run):
                s.update(name=baseline_of(run), baseline=baseline_of(run))
            summaries.append(s)
            _write(data / "e" / eid / "r" / f"{run['id']}.json", {**s, "trial_rows": run["trials"], "by_field": by_field(run, tasks, fields)})
            if (run["dir"] / "trials").is_dir():
                shutil.copytree(run["dir"] / "trials", data / "e" / eid / "r" / run["id"] / "trials")
            if (run["dir"] / "report.md").is_file():
                shutil.copy2(run["dir"] / "report.md", data / "e" / eid / "r" / run["id"] / "report.md")
        summaries.sort(key=lambda s: (s["reward"] is None, -(s["reward"] or 0)))
        all_runs += summaries
        grid = defaultdict(dict)
        for run in runs.values():
            for t in run["trials"]:
                grid[t["task"]].setdefault(run["id"], []).append({k: t[k] for k in ("id", "status", "reward", "note", "error", "task_version") if t.get(k) is not None})
        for tid, task in tasks.items():
            _write(data / "e" / eid / "t" / f"{tid}.json", {
                "id": tid, "experiment": eid, "type": meta.get("type"), "title": task.get("title") or tid, "summary": task.get("summary"),
                "version": task.get("version"),
                "fields": task.get("fields") or {}, "prompt": task.get("prompt"), "reference": task.get("reference"),
                "files": task_files(task["folder"], groups, blobs)})
            all_tasks.append({"experiment": eid, "id": tid, "title": task.get("title") or tid, "summary": task.get("summary"),
                              "fields": task.get("fields") or {},
                              "results": {rid: [[c["status"], c.get("reward"), c["id"]] for c in cells] for rid, cells in grid.get(tid, {}).items()}})
        best = next((x for x in summaries if not x.get("baseline") and x["reward"] is not None), None)
        trials = [t for r in runs.values() for t in r["trials"]]
        dates = sorted(r.get("date") or "" for r in runs.values() if r.get("date"))
        head = {"id": eid, "type": meta.get("type"), "title": meta.get("title") or eid, "description": meta.get("description"),
                "source": meta.get("source"), "origin": origin, "draft": bool(draft), "fields": fields, "runs": [s["id"] for s in summaries],
                "first_run": dates[0] if dates else None, "last_run": dates[-1] if dates else None,
                "task_count": len(tasks), "cost_usd": round(sum(s.get("cost_usd") or 0 for s in summaries), 4),
                "best": best["name"] if best else None, "best_reward": best["reward"] if best else None,
                **stats(trials), "attempts": max((s["attempts"] for s in summaries), default=0)}
        exps.append(head)
        _write(data / "e" / f"{eid}.json", {**head, "leaderboard": summaries,
                                            "rows": [{"task": tid, "title": tasks[tid].get("title") or tid, "fields": tasks[tid].get("fields") or {},
                                                      "version": tasks[tid].get("version"),
                                                      "cells": grid.get(tid, {})} for tid in sorted(tasks)]})
    exps.sort(key=lambda e: ((e["origin"].get("added") or {}).get("date") or (e["origin"].get("draft") or {}).get("updated_at")
                             or e["last_run"] or "", e["id"]), reverse=True)
    _write(data / "experiments.json", exps)
    _write(data / "tasks.json", all_tasks)
    _write(data / "runs.json", sorted(all_runs, key=lambda r: (r.get("date") or "", r["id"]), reverse=True))
    _write(data / "site.json", {
        "title": config.get("title", "Evals"), "description": config.get("description"), "links": config.get("links", []),
        "repo": repo_slug, "types": list(TYPES), "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "experiments": [{"id": e["id"], "title": e["title"], "fields": e["fields"], "draft": e["draft"]} for e in exps],
        "counts": {"experiments": len(exps), "runs": len(all_runs), "tasks": len(all_tasks), "trials": sum(e["trials"] for e in exps)}})
    return {"experiments": len(exps), "runs": len(all_runs), "tasks": len(all_tasks), "out": str(out)}
