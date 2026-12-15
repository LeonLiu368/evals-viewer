"""The eval bundle: one folder that holds everything the viewer shows. docs/bundle-format.md describes it in full.

    bundle.json                         title, links, the task facets to filter on, experiments
    tasks/<task>/task.json              one task: category, title, facets, overview sections, its files
    blobs/<sha256>.<ext>                file contents, stored once however many tasks share them
    runs/<run>/run.json                 one run: experiment, model, agent, settings, an optional report
    runs/<run>/trials.jsonl             one line per trial: task, status, reward, scores, turns, time, tokens
    runs/<run>/trials/<trial>.json.gz   one trial in full: timeline, steps, artifacts, logs, extra panels

Write one with `Bundle`, from any eval harness:

    b = Bundle("bundle", title="My evals")
    b.add_task("task-1", title="…", facets={"split": "test"}, files_from=Path("tasks/task-1"))
    b.add_run("run-1", experiment="baseline", model="my-model")
    b.add_trial("run-1", "task-1", reward=0.5, detail={"steps": […]})
    b.save()

or from Harbor job folders with `evals-viewer add harbor` (evals_viewer/harbor.py).
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
from pathlib import Path

SCHEMA = 1
STATUSES = ("pass", "partial", "fail", "error", "skipped")
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
CATEGORIES = ("harbor",)
MAX_FILE = 5_000_000  # task files larger than this are listed but not stored
SKIP_PARTS = {"__pycache__", ".git", ".DS_Store", "node_modules", ".venv"}


class BundleError(Exception):
    pass


def safe_id(value: str) -> bool:
    """Ids end up in paths and URLs: plain names only."""
    return bool(SAFE_ID.match(value)) and ".." not in value


def _check_id(kind: str, value: str) -> str:
    if not safe_id(value):
        raise BundleError(f"{kind} id {value!r} must be letters, digits, '.', '_' or '-' (and not start with a dot)")
    return value


def status_of(reward: float | None, *, error: bool = False, pass_at: float = 0.999, fail_at: float = 0.0) -> str:
    """A trial's status from its reward: pass at or above `pass_at`, fail at or below `fail_at`, partial between."""
    if error:
        return "error"
    if reward is None:
        return "skipped"
    return "pass" if reward >= pass_at else "fail" if reward <= fail_at else "partial"


def _write_json(path: Path, payload, indent: int | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=indent, sort_keys=True, ensure_ascii=False) + "\n")


def file_kind(path: str) -> str:
    lower = path.lower()
    if lower.endswith(".pdf"):
        return "pdf"
    if lower.endswith((".md", ".markdown")):
        return "markdown"
    if lower.endswith((".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp")):
        return "image"
    return "text"


class Bundle:
    """Read and write a bundle folder. Tasks and blobs are written as they're added; runs and trials on save()."""

    def __init__(self, root: Path | str, *, title: str | None = None, description: str | None = None):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        meta_path = self.root / "bundle.json"
        self.meta = json.loads(meta_path.read_text()) if meta_path.is_file() else {
            "schema": SCHEMA, "title": "Evals", "description": None, "links": [], "facets": [], "experiments": []}
        if self.meta.get("schema", SCHEMA) > SCHEMA:
            raise BundleError(f"{meta_path} is schema {self.meta['schema']}; this evals-viewer reads up to {SCHEMA}")
        if title is not None:
            self.meta["title"] = title
        if description is not None:
            self.meta["description"] = description
        self._runs: dict[str, dict] = {}
        self._trials: dict[str, dict[str, dict]] = {}

    # --- bundle-level settings -------------------------------------------------------------------

    def set_facets(self, facets: list[dict]) -> None:
        """The task facets the Tasks page filters on, in order: [{"key", "label", "multi"?: bool}]."""
        self.meta["facets"] = [{"key": f["key"], "label": f.get("label", f["key"]), **({"multi": True} if f.get("multi") else {})}
                               for f in facets]

    def add_link(self, label: str, url: str) -> None:
        links = [link for link in self.meta.get("links", []) if link["label"] != label]
        self.meta["links"] = links + [{"label": label, "url": url}]

    def add_experiment(self, exp_id: str, *, title: str | None = None, description: str | None = None) -> None:
        _check_id("experiment", exp_id)
        experiments = [e for e in self.meta.get("experiments", []) if e["id"] != exp_id]
        old = next((e for e in self.meta.get("experiments", []) if e["id"] == exp_id), {})
        experiments.append({"id": exp_id, "title": title or old.get("title") or exp_id,
                            "description": description if description is not None else old.get("description")})
        self.meta["experiments"] = experiments

    # --- tasks -----------------------------------------------------------------------------------

    def blob(self, data: bytes, name: str) -> str:
        """Store file contents once, by hash; returns the blob's file name."""
        ext = Path(name).suffix.lower()
        ext = ext if re.fullmatch(r"\.[a-z0-9]{1,8}", ext or "") else ""
        blob = f"{hashlib.sha256(data).hexdigest()}{ext}"
        path = self.root / "blobs" / blob
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        return blob

    def file_entry(self, path: str, data: bytes | None, group: str = "Files", size: int | None = None) -> dict:
        entry = {"path": path, "group": group, "kind": file_kind(path), "size": len(data) if data is not None else size}
        if data is not None:
            entry["blob"] = self.blob(data, path)
        return entry

    def files_from(self, folder: Path, groups=None) -> list[dict]:
        """Every file under `folder`. `groups(path) -> label` names the file tree's sections."""
        files = []
        for path in sorted(p for p in folder.rglob("*") if p.is_file()):
            rel = path.relative_to(folder).as_posix()
            if any(part in SKIP_PARTS for part in rel.split("/")):
                continue
            size = path.stat().st_size
            data = path.read_bytes() if size <= MAX_FILE else None
            files.append(self.file_entry(rel, data, groups(rel) if groups else "Files", size))
        return files

    def add_task(self, task_id: str, *, title: str | None = None, category: str = "harbor", summary: str | None = None,
                 facets: dict | None = None, overview: list[dict] | None = None, files: list[dict] | None = None,
                 files_from: Path | None = None, groups=None, default_file: str | None = None, extra: dict | None = None) -> dict:
        """Add or replace a task. `overview` is a list of sections (see docs/bundle-format.md#sections)."""
        _check_id("task", task_id)
        if category not in CATEGORIES:
            raise BundleError(f"unknown category {category!r}; this evals-viewer knows {', '.join(CATEGORIES)}")
        files = list(files or []) + (self.files_from(files_from, groups) if files_from else [])
        task = {"id": task_id, "category": category, "title": title or task_id, "summary": summary,
                "facets": facets or {}, "overview": overview or [], "files": files,
                "default_file": default_file or next((f["path"] for f in files if f["path"] == "instruction.md"), None),
                **(extra or {})}
        _write_json(self.root / "tasks" / task_id / "task.json", task)
        return task

    def has_task(self, task_id: str) -> bool:
        return (self.root / "tasks" / task_id / "task.json").is_file()

    # --- runs and trials -------------------------------------------------------------------------

    def add_run(self, run_id: str, *, experiment: str, label: str | None = None, model: str | None = None,
                agent: str | None = None, created: str | None = None, note: str | None = None,
                settings: dict | None = None, cost_usd: float | None = None, report: str | None = None,
                links: list[dict] | None = None) -> dict:
        """Add or replace a run. Its trials are replaced too, so add them again after this."""
        _check_id("run", run_id)
        _check_id("experiment", experiment)
        if not any(e["id"] == experiment for e in self.meta.get("experiments", [])):
            self.add_experiment(experiment)
        run = {"id": run_id, "experiment": experiment, "label": label or model or run_id, "model": model,
               "agent": agent, "created": created, "note": note, "settings": settings or {}, "cost_usd": cost_usd,
               "links": links or [], "report": "report.md" if report else None}
        self._runs[run_id] = run
        self._trials[run_id] = {}
        run_dir = self.root / "runs" / run_id
        if (run_dir / "trials").is_dir():
            for old in (run_dir / "trials").glob("*.json.gz"):
                old.unlink()
        if report:
            run_dir.mkdir(parents=True, exist_ok=True)
            (run_dir / "report.md").write_text(report)
        return run

    def add_trial(self, run_id: str, task_id: str, *, trial_id: str | None = None, status: str | None = None,
                  reward: float | None = None, scores: dict | None = None, turns: int | None = None,
                  seconds: float | None = None, tokens: dict | None = None, cost_usd: float | None = None,
                  note: str | None = None, error: str | None = None, detail: dict | None = None,
                  pass_at: float = 0.999) -> dict:
        """One attempt at a task in a run. A run may hold several attempts per task (pass@k).
        `detail` is the full trial (steps, phases, artifacts, logs, panels); see docs/bundle-format.md#trials."""
        if run_id not in self._runs:
            raise BundleError(f"add_run({run_id!r}) first")
        _check_id("task", task_id)
        trial_id = _check_id("trial", trial_id or task_id)
        status = status or status_of(reward, error=error is not None, pass_at=pass_at)
        if status not in STATUSES:
            raise BundleError(f"status must be one of {STATUSES}, not {status!r}")
        row = {k: v for k, v in {"id": trial_id, "task": task_id, "status": status, "reward": reward, "scores": scores,
                                 "turns": turns, "seconds": seconds, "tokens": tokens, "cost_usd": cost_usd,
                                 "note": note, "error": error}.items() if v is not None}
        if detail is not None:
            row["detail"] = True
            path = self.root / "runs" / run_id / "trials" / f"{trial_id}.json.gz"
            path.parent.mkdir(parents=True, exist_ok=True)
            blob = json.dumps({**detail, "id": trial_id, "task": task_id, "status": status, "reward": reward},
                              ensure_ascii=False, separators=(",", ":"), default=str).encode()
            path.write_bytes(gzip.compress(blob, compresslevel=9, mtime=0))
        self._trials[run_id][trial_id] = row
        return row

    def save(self) -> None:
        for run_id, run in self._runs.items():
            run_dir = self.root / "runs" / run_id
            _write_json(run_dir / "run.json", run, indent=1)
            rows = sorted(self._trials[run_id].values(), key=lambda r: (r["task"], r["id"]))
            (run_dir / "trials.jsonl").write_text("".join(json.dumps(r, sort_keys=True) + "\n" for r in rows))
        self.meta["experiments"] = sorted(self.meta.get("experiments", []), key=lambda e: e["id"])
        self.meta["schema"] = SCHEMA
        _write_json(self.root / "bundle.json", self.meta, indent=1)


# --- reading ------------------------------------------------------------------------------------

def load(root: Path | str) -> dict:
    """The whole bundle, minus trial details and file contents: {meta, tasks: {id: task}, runs: {id: run+trials}}."""
    root = Path(root)
    if not (root / "bundle.json").is_file():
        raise BundleError(f"{root} has no bundle.json: not a bundle (make one with `evals-viewer add harbor`)")
    meta = json.loads((root / "bundle.json").read_text())
    tasks = {}
    for path in sorted((root / "tasks").glob("*/task.json")):
        task = json.loads(path.read_text())
        if safe_id(task.get("id", "")) and task["id"] == path.parent.name:
            tasks[task["id"]] = task
    runs = {}
    for path in sorted((root / "runs").glob("*/run.json")):
        run = json.loads(path.read_text())
        if not safe_id(run.get("id", "")) or run["id"] != path.parent.name:
            continue
        trials_path = path.parent / "trials.jsonl"
        run["trials"] = [json.loads(line) for line in trials_path.open()] if trials_path.is_file() else []
        runs[run["id"]] = run
    return {"meta": meta, "tasks": tasks, "runs": runs}


def validate(root: Path | str) -> list[str]:
    """Problems that would break the viewer: missing files, unknown ids, bad statuses. Empty when the bundle is fine."""
    root = Path(root)
    problems = []
    try:
        data = load(root)
    except (BundleError, json.JSONDecodeError) as exc:
        return [str(exc)]
    experiments = {e["id"] for e in data["meta"].get("experiments", [])}
    for task in data["tasks"].values():
        if task.get("category") not in CATEGORIES:
            problems.append(f"task {task['id']}: unknown category {task.get('category')!r}")
        for f in task.get("files", []):
            if f.get("blob") and not (root / "blobs" / f["blob"]).is_file():
                problems.append(f"task {task['id']}: {f['path']} points to a missing blob")
    for run in data["runs"].values():
        if run.get("experiment") not in experiments:
            problems.append(f"run {run['id']}: experiment {run.get('experiment')!r} isn't listed in bundle.json")
        for t in run["trials"]:
            if t.get("task") not in data["tasks"]:
                problems.append(f"run {run['id']}: trial {t.get('id')} is for unknown task {t.get('task')!r}")
            if t.get("status") not in STATUSES:
                problems.append(f"run {run['id']}: trial {t.get('id')} has status {t.get('status')!r}")
            if t.get("detail") and not (root / "runs" / run["id"] / "trials" / f"{t['id']}.json.gz").is_file():
                problems.append(f"run {run['id']}: trial {t['id']} detail file is missing")
    return problems
