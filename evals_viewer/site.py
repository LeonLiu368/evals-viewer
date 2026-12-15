"""Build the static site from a bundle: the frontend, the bundle's files, and the summaries the pages read.

    data/site.json                  title, links, facets, experiments, categories
    data/experiments.json           every experiment, with its numbers
    data/experiments/<exp>.json     its leaderboard and the task x run grid (every attempt)
    data/tasks.json                 every task with its facets and its results in each run
    data/runs.json                  every run, with its numbers
    data/runs/<run>.json            one run: numbers, its trials, pass@k, a breakdown by each facet
    bundle/...                      the bundle itself (task files, blobs, trial details, reports)
"""

from __future__ import annotations

import json
import shutil
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timezone
from math import comb
from pathlib import Path

from evals_viewer.bundle import CATEGORIES, STATUSES, load

STATIC = Path(__file__).resolve().parent / "static"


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
    k_max = min(len(v) for v in by_task.values())
    out = {}
    for k in range(1, k_max + 1):
        values = []
        for attempts in by_task.values():
            n, c = len(attempts), sum(attempts)
            values.append(1.0 if n - c < k else 1 - comb(n - c, k) / comb(n, k))
        out[str(k)] = round(sum(values) / len(values), 4)
    return out


def stats(trials: list[dict]) -> dict:
    counts = Counter(t["status"] for t in trials)
    scored = [t for t in trials if t["status"] not in ("skipped", "error")]
    dims = sorted({k for t in scored for k in (t.get("scores") or {})})
    per_task = Counter(t["task"] for t in trials)
    return {
        "trials": len(trials), "finished": len(trials) - counts["skipped"],
        "tasks": len(per_task), "attempts": max(per_task.values(), default=0),
        "counts": {s: counts[s] for s in STATUSES},
        "reward": _mean([t.get("reward") for t in scored]),
        "pass_rate": round(counts["pass"] / len(scored), 4) if scored else None,
        "scores": {d: _mean([(t.get("scores") or {}).get(d) for t in scored]) for d in dims},
        "median_turns": _median([t.get("turns") for t in scored]),
        "median_seconds": _median([t.get("seconds") for t in scored]),
        "tokens": sum(((t.get("tokens") or {}).get("input") or 0) + ((t.get("tokens") or {}).get("output") or 0) for t in trials),
        "pass_at_k": pass_at_k(trials),
    }


def run_summary(run: dict) -> dict:
    keys = ("id", "experiment", "label", "model", "agent", "created", "note", "settings", "cost_usd", "links", "report")
    return {**{k: run.get(k) for k in keys}, **stats(run["trials"])}


def _facet_values(task: dict, key: str) -> list:
    value = (task.get("facets") or {}).get(key)
    if value is None:
        return []
    return [str(v) for v in value] if isinstance(value, list) else [str(value)]


def breakdown(run: dict, tasks: dict, facets: list[dict]) -> list[dict]:
    """For each facet: mean reward and status counts per value, over the run's trials."""
    out = []
    for facet in facets:
        groups = defaultdict(list)
        for t in run["trials"]:
            for value in _facet_values(tasks.get(t["task"], {}), facet["key"]):
                groups[value].append(t)
        if groups:
            rows = [{"value": v, **{k: s[k] for k in ("trials", "reward", "pass_rate", "counts")}}
                    for v, s in ((v, stats(ts)) for v, ts in groups.items())]
            out.append({"key": facet["key"], "label": facet.get("label", facet["key"]),
                        "rows": sorted(rows, key=lambda r: (-r["trials"], r["value"]))})
    return out


def _cell(t: dict) -> dict:
    return {k: t[k] for k in ("id", "status", "reward", "note", "error") if t.get(k) is not None}


def derive(data: dict) -> dict:
    """Everything under data/, as {relative path: payload}."""
    meta, tasks, runs = data["meta"], data["tasks"], data["runs"]
    facets = meta.get("facets", [])
    experiments_meta = {e["id"]: e for e in meta.get("experiments", [])}
    by_exp = defaultdict(list)
    for run in runs.values():
        by_exp[run["experiment"]].append(run)
    for exp_id in experiments_meta:
        by_exp.setdefault(exp_id, [])
    out = {}
    summaries = {rid: run_summary(run) for rid, run in runs.items()}
    order = lambda r: (r.get("created") or "", r["id"])  # noqa: E731

    experiments = []
    for exp_id, exp_runs in by_exp.items():
        exp_meta = experiments_meta.get(exp_id, {"id": exp_id, "title": exp_id})
        exp_runs = sorted(exp_runs, key=order, reverse=True)
        all_trials = [t for r in exp_runs for t in r["trials"]]
        created = min((r.get("created") or "" for r in exp_runs), default="") or None
        updated = max((r.get("created") or "" for r in exp_runs), default="") or None
        head = {"id": exp_id, "title": exp_meta.get("title") or exp_id, "description": exp_meta.get("description"),
                "runs": [r["id"] for r in exp_runs], "created": created, "updated": updated,
                "cost_usd": round(sum(r.get("cost_usd") or 0 for r in exp_runs), 4), **stats(all_trials),
                "attempts": max((summaries[r["id"]]["attempts"] for r in exp_runs), default=0)}
        experiments.append(head)
        board = sorted((summaries[r["id"]] for r in exp_runs), key=lambda s: (s["reward"] is None, -(s["reward"] or 0)))
        grid = defaultdict(dict)
        for r in exp_runs:
            for t in r["trials"]:
                grid[t["task"]].setdefault(r["id"], []).append(_cell(t))
        rows = [{"task": tid, "title": tasks.get(tid, {}).get("title", tid), "facets": tasks.get(tid, {}).get("facets", {}),
                 "cells": grid[tid]} for tid in sorted(grid)]
        out[f"experiments/{exp_id}.json"] = {**head, "leaderboard": board, "rows": rows}
    experiments.sort(key=lambda e: e.get("updated") or "", reverse=True)
    out["experiments.json"] = experiments

    results = defaultdict(dict)
    for run in runs.values():
        for t in run["trials"]:
            results[t["task"]].setdefault(run["id"], []).append([t["status"], t.get("reward"), t["id"]])
    out["tasks.json"] = {
        "tasks": [{"id": tid, "title": t.get("title", tid), "category": t.get("category", "harbor"),
                   "summary": t.get("summary"), "facets": t.get("facets", {}), "results": results.get(tid, {})}
                  for tid, t in sorted(tasks.items())],
        "runs": {rid: {"label": s["label"], "experiment": s["experiment"], "created": s["created"]} for rid, s in summaries.items()},
    }
    out["runs.json"] = sorted(summaries.values(), key=order, reverse=True)
    for rid, run in runs.items():
        out[f"runs/{rid}.json"] = {**summaries[rid], "trial_rows": run["trials"], "breakdown": breakdown(run, tasks, facets)}
    out["site.json"] = {"title": meta.get("title", "Evals"), "description": meta.get("description"),
                        "links": meta.get("links", []), "facets": facets, "categories": list(CATEGORIES),
                        "experiments": [{"id": e["id"], "title": e["title"]} for e in experiments],
                        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "counts": {"tasks": len(tasks), "runs": len(runs), "experiments": len(experiments),
                                   "trials": sum(len(r["trials"]) for r in runs.values())}}
    return out


def build(bundle_dir: Path, out: Path, *, copy_bundle: bool = True) -> dict:
    """Write the site to `out`. With copy_bundle=False the server maps /bundle/ to the bundle itself."""
    data = load(bundle_dir)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(STATIC, out)
    (out / ".nojekyll").write_text("")  # GitHub Pages: serve every file as it is
    for rel, payload in derive(data).items():
        _write(out / "data" / rel, payload)
    if copy_bundle:
        target = out / "bundle"
        for name in ("tasks", "blobs"):
            if (bundle_dir / name).is_dir():
                shutil.copytree(bundle_dir / name, target / name)
        for run_id in data["runs"]:
            src = bundle_dir / "runs" / run_id
            for name in ("trials", "report.md"):
                if (src / name).is_dir():
                    shutil.copytree(src / name, target / "runs" / run_id / name)
                elif (src / name).is_file():
                    (target / "runs" / run_id).mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src / name, target / "runs" / run_id / name)
    return {"tasks": len(data["tasks"]), "runs": len(data["runs"]),
            "trials": sum(len(r["trials"]) for r in data["runs"].values()), "out": str(out)}
