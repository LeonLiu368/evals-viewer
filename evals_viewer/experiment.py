"""Experiments: the unit everything in this repo is published as. docs/experiment-format.md is the reference.

    experiments/<id>/experiment.yaml                  what was run: type, tasks, runs
    experiments/<id>/runs/<run>/trials.jsonl          one line per trial: task, status, reward, scores, time, tokens
    experiments/<id>/runs/<run>/trials/<trial>.json.gz  one trial in full: timeline, steps, artifacts, logs, panels
    experiments/<id>/runs/<run>/report.md             optional notes on the run
    experiments/<id>/tasks/<task>/                    the task folders (or shared ones, under task-sets/)

Write one from Python:

    exp = Experiment("experiments/my-exp", type="harbor", title="…")
    exp.add_task("task-1", folder=Path("tasks/task-1"), fields={"split": "test"})
    exp.add_run("run-1", name="my model", model="org/model")
    exp.add_trial("run-1", "task-1", reward=0.5, detail={"steps": […]})
    exp.save()

or from Harbor job folders with `evals-viewer add harbor` (evals_viewer/harbor.py).
"""

from __future__ import annotations

import gzip
import json
import re
import shutil
from pathlib import Path

import yaml

SCHEMA = 1
# The kinds of task an experiment can hold; the site shows each its own way. `generic` is anything: a task is a
# folder of files, or just a prompt in experiment.yaml. `harbor` is a Harbor task folder (task.toml and the rest).
TYPES = ("generic", "harbor")
TRIAL_KEYS = ("status", "reward", "scores", "turns", "seconds", "tokens", "cost_usd", "note", "error", "task_version")
DETAIL_KEYS = ("started_at", "finished_at", "phases", "rewards", "exception", "agent", "steps", "artifacts", "logs", "panels")
STATUSES = ("pass", "partial", "fail", "error", "skipped")
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
SKIP_PARTS = {"__pycache__", ".git", ".DS_Store", "node_modules", ".venv"}


class ExperimentError(Exception):
    pass


def safe_id(value: str) -> bool:
    """Ids end up in paths and URLs: plain names only."""
    return isinstance(value, str) and bool(SAFE_ID.match(value)) and ".." not in value


def _check_id(kind: str, value: str) -> str:
    if not safe_id(value):
        raise ExperimentError(f"{kind} id {value!r}: use letters, digits, '.', '_' and '-', not starting with a dot")
    return value


def status_of(reward: float | None, *, error: bool = False, pass_at: float = 0.999, fail_at: float = 0.0) -> str:
    """A trial's status from its reward: pass at or above `pass_at`, fail at or below `fail_at`, partial between."""
    if error:
        return "error"
    if reward is None:
        return "skipped"
    return "pass" if reward >= pass_at else "fail" if reward <= fail_at else "partial"


def _clean(d: dict) -> dict:
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


def dump_yaml(data: dict) -> str:
    return yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=120, default_flow_style=False)


class Experiment:
    """Read and write one experiment folder. Task folders are copied when added; the YAML and trials on save()."""

    def __init__(self, root: Path | str, *, type: str | None = None, title: str | None = None,
                 description: str | None = None, task_set: str | None = None):
        self.root = Path(root)
        path = self.root / "experiment.yaml"
        self.meta = yaml.safe_load(path.read_text()) if path.is_file() else {
            "schema": SCHEMA, "id": self.root.name, "type": type or "generic", "title": title or self.root.name,
            "description": description, "source": None, "tasks": {"from": None, "fields": [], "file_groups": [], "list": []},
            "runs": []}
        if not isinstance(self.meta, dict):
            raise ExperimentError(f"{path} isn't a YAML mapping")
        _check_id("experiment", self.meta.get("id", ""))
        if self.meta["id"] != self.root.name:
            raise ExperimentError(f"{path}: id {self.meta['id']!r} must match the folder name {self.root.name!r}")
        for key, value in (("type", type), ("title", title), ("description", description)):
            if value is not None:
                self.meta[key] = value
        if self.meta.get("type") not in TYPES:
            raise ExperimentError(f"type {self.meta.get('type')!r}: this evals-viewer knows {', '.join(TYPES)}")
        self.meta.setdefault("tasks", {}).setdefault("list", [])
        if task_set is not None:
            self.meta["tasks"]["from"] = task_set
        self._trials: dict[str, dict[str, dict]] = {}

    # --- settings ----------------------------------------------------------------------------------

    def set_source(self, name: str, url: str | None = None) -> None:
        self.meta["source"] = _clean({"name": name, "url": url})

    def set_fields(self, fields: list[dict]) -> None:
        """The task fields people can filter and break results down by, in order: [{key, name, many?}]."""
        self.meta["tasks"]["fields"] = [_clean({"key": f["key"], "name": f.get("name", f["key"]), "many": bool(f.get("many")) or None})
                                        for f in fields]

    def set_file_groups(self, groups: list[dict]) -> None:
        """Extra sections for the task file list, matched by path prefix: [{path: "environment/case/", name: "Documents"}]."""
        self.meta["tasks"]["file_groups"] = [{"path": g["path"], "name": g["name"]} for g in groups]

    # --- tasks ---------------------------------------------------------------------------------------

    def tasks_dir(self, repo_root: Path | None = None) -> Path:
        """Where the task folders are: a shared task set (tasks.from, relative to the repo root) or ./tasks."""
        shared = self.meta["tasks"].get("from")
        if shared:
            root = repo_root or self.root.parent.parent
            return root / shared
        return self.root / "tasks"

    def add_task(self, task_id: str, *, folder: Path | None = None, title: str | None = None, summary: str | None = None,
                 fields: dict | None = None, prompt: str | None = None, reference: str | None = None, version: str | None = None,
                 copy: bool = True) -> dict:
        """Add or replace a task. With `folder` and copy=True its files are copied into the tasks folder. `prompt` and
        `reference` (markdown) are for tasks that are just text: what the model was asked, and a reference answer.
        `version` is the task's current version; trials added afterwards are marked as run on it."""
        _check_id("task", task_id)
        if folder is not None and copy:
            target = self.tasks_dir() / task_id
            if target.resolve() != Path(folder).resolve():
                if target.exists():
                    shutil.rmtree(target)
                shutil.copytree(folder, target, ignore=shutil.ignore_patterns(*SKIP_PARTS))
        entry = _clean({"id": task_id, "title": title, "summary": summary, "version": None if version is None else str(version),
                        "fields": fields or None, "prompt": prompt, "reference": reference})
        tasks = [t for t in self.meta["tasks"]["list"] if t["id"] != task_id]
        self.meta["tasks"]["list"] = tasks + [entry]
        return entry

    def has_task(self, task_id: str) -> bool:
        return any(t["id"] == task_id for t in self.meta["tasks"]["list"])

    def task_version(self, task_id: str) -> str | None:
        return next((t.get("version") for t in self.meta["tasks"]["list"] if t["id"] == task_id), None)

    # --- runs and trials -------------------------------------------------------------------------------

    def add_run(self, run_id: str, *, name: str | None = None, model: str | None = None, harness: str | None = None,
                date: str | None = None, note: str | None = None, settings: dict | None = None,
                cost_usd: float | None = None, report: str | None = None, links: list[dict] | None = None) -> dict:
        """Add or replace a run. Its trials are replaced too: add them again after this."""
        _check_id("run", run_id)
        run = _clean({"id": run_id, "name": name or model or run_id, "model": model, "harness": harness, "date": date,
                      "note": note, "cost_usd": cost_usd, "settings": settings, "links": links})
        self.meta["runs"] = [r for r in self.meta.get("runs", []) if r["id"] != run_id] + [run]
        self._trials[run_id] = {}
        run_dir = self.root / "runs" / run_id
        if run_dir.exists():
            shutil.rmtree(run_dir)
        run_dir.mkdir(parents=True)
        if report:
            (run_dir / "report.md").write_text(report)
        return run

    def add_trial(self, run_id: str, task_id: str, *, trial_id: str | None = None, status: str | None = None,
                  reward: float | None = None, scores: dict | None = None, turns: int | None = None,
                  seconds: float | None = None, tokens: dict | None = None, cost_usd: float | None = None,
                  note: str | None = None, error: str | None = None, detail: dict | None = None,
                  task_version: str | None = None, pass_at: float = 0.999) -> dict:
        """One attempt at one task. A run may hold several per task (pass@k). `detail` is the trial in full.
        `task_version` is the version of the task it ran on (default: the task's current version, if it has one)."""
        if run_id not in self._trials:
            raise ExperimentError(f"add_run({run_id!r}) first")
        _check_id("task", task_id)
        trial_id = _check_id("trial", trial_id or task_id)
        status = status or status_of(reward, error=error is not None, pass_at=pass_at)
        if status not in STATUSES:
            raise ExperimentError(f"status must be one of {', '.join(STATUSES)}, not {status!r}")
        if task_version is None:
            task_version = self.task_version(task_id)
        row = _clean({"id": trial_id, "task": task_id, "status": status, "reward": reward, "scores": scores,
                      "turns": turns, "seconds": seconds, "tokens": tokens, "cost_usd": cost_usd, "note": note, "error": error,
                      "task_version": None if task_version is None else str(task_version)})
        if reward == 0:
            row["reward"] = 0.0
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
        for run_id, trials in self._trials.items():
            rows = sorted(trials.values(), key=lambda r: (r["task"], r["id"]))
            (self.root / "runs" / run_id).mkdir(parents=True, exist_ok=True)
            (self.root / "runs" / run_id / "trials.jsonl").write_text("".join(json.dumps(r, sort_keys=True) + "\n" for r in rows))
        tasks = self.meta["tasks"]
        tasks_block = {**_clean({"from": tasks.get("from"), "fields": tasks.get("fields"), "file_groups": tasks.get("file_groups")}),
                       "list": tasks["list"]}
        known = ("schema", "id", "type", "title", "description", "source", "tasks", "runs")
        out = {**_clean({"schema": SCHEMA, "id": self.meta["id"], "type": self.meta["type"], "title": self.meta.get("title"),
                         "description": self.meta.get("description"), "source": self.meta.get("source")}),
               "tasks": tasks_block, "runs": self.meta.get("runs", []),
               **{k: v for k, v in self.meta.items() if k not in known}}
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / "experiment.yaml").write_text(dump_yaml(out))


# --- reading ------------------------------------------------------------------------------------------

def load(root: Path | str, repo_root: Path | None = None) -> dict:
    """One experiment: its YAML, its tasks by id (with their folder), and its runs with their trials."""
    root = Path(root)
    path = root / "experiment.yaml"
    if not path.is_file():
        raise ExperimentError(f"{root} has no experiment.yaml")
    try:
        meta = yaml.safe_load(path.read_text())
    except yaml.YAMLError as exc:
        raise ExperimentError(f"{path}: {exc}") from exc
    if not isinstance(meta, dict):
        raise ExperimentError(f"{path} isn't a YAML mapping")
    tasks_meta = meta.get("tasks") or {}
    shared = tasks_meta.get("from")
    tasks_dir = ((repo_root or root.parent.parent) / shared) if shared else root / "tasks"
    tasks = {t["id"]: {**t, "folder": tasks_dir / t["id"]} for t in tasks_meta.get("list", []) if isinstance(t, dict) and "id" in t}
    runs = {}
    for run in meta.get("runs") or []:
        if not isinstance(run, dict) or not safe_id(run.get("id", "")):
            continue
        trials_path = root / "runs" / run["id"] / "trials.jsonl"
        trials = [json.loads(line) for line in trials_path.open()] if trials_path.is_file() else []
        runs[run["id"]] = {**run, "trials": trials, "dir": root / "runs" / run["id"]}
    return {"meta": meta, "tasks": tasks, "runs": runs, "root": root, "tasks_dir": tasks_dir}


def find(experiments_dir: Path | str) -> list[Path]:
    experiments_dir = Path(experiments_dir)
    return sorted(p.parent for p in experiments_dir.glob("*/experiment.yaml")) if experiments_dir.is_dir() else []


def check(root: Path | str, repo_root: Path | None = None) -> list[str]:
    """What would break the site or mislead a reader. Empty when the experiment is fine."""
    root = Path(root)
    try:
        data = load(root, repo_root)
    except ExperimentError as exc:
        return [str(exc)]
    meta, problems = data["meta"], []
    where = f"{root.name}/experiment.yaml"
    if meta.get("schema", SCHEMA) > SCHEMA:
        problems.append(f"{where}: schema {meta['schema']} is newer than this evals-viewer reads ({SCHEMA})")
    if meta.get("id") != root.name:
        problems.append(f"{where}: id {meta.get('id')!r} must match the folder name {root.name!r}")
    if not safe_id(str(meta.get("id", ""))):
        problems.append(f"{where}: id {meta.get('id')!r} isn't a plain name")
    if meta.get("type") not in TYPES:
        problems.append(f"{where}: type {meta.get('type')!r} isn't one of {', '.join(TYPES)}")
    if not meta.get("title"):
        problems.append(f"{where}: give it a title")
    if not data["tasks"]:
        problems.append(f"{where}: tasks.list is empty")
    fields = {f.get("key") for f in (meta.get("tasks") or {}).get("fields", []) if isinstance(f, dict)}
    for task in data["tasks"].values():
        if not safe_id(task["id"]):
            problems.append(f"{where}: task id {task['id']!r} isn't a plain name")
        elif not task["folder"].is_dir() and not task.get("prompt") and not task.get("summary"):
            # A task needs something to show: its files, or at least the prompt or a summary (a Harbor run whose
            # task folder wasn't kept still has its trajectory).
            problems.append(f"{where}: task {task['id']} has no folder at {task['folder']}, no prompt and no summary")
        elif meta.get("type") == "harbor" and task["folder"].is_dir() and not (task["folder"] / "task.toml").is_file():
            problems.append(f"{where}: task {task['id']} has no task.toml (a Harbor task needs one)")
        for key in (task.get("fields") or {}):
            if key not in fields:
                problems.append(f"{where}: task {task['id']} uses field {key!r}, which tasks.fields doesn't list")
    if not data["runs"]:
        problems.append(f"{where}: runs is empty")
    seen = set()
    for run in data["runs"].values():
        if run["id"] in seen:
            problems.append(f"{where}: run {run['id']} is listed twice")
        seen.add(run["id"])
        if not run["trials"]:
            problems.append(f"{where}: run {run['id']} has no trials ({root.name}/runs/{run['id']}/trials.jsonl)")
        for t in run["trials"]:
            if t.get("task") not in data["tasks"]:
                problems.append(f"run {run['id']}: trial {t.get('id')} is for task {t.get('task')!r}, which isn't in tasks.list")
            if t.get("status") not in STATUSES:
                problems.append(f"run {run['id']}: trial {t.get('id')} has status {t.get('status')!r}")
            if t.get("detail") and not (run["dir"] / "trials" / f"{t['id']}.json.gz").is_file():
                problems.append(f"run {run['id']}: trial {t['id']} says it has details, but the file is missing")
    return problems


def add_results(exp: Experiment, path: Path | str, run_id: str, *, pass_at: float = 0.999, **run) -> dict:
    """Add a run from a JSONL file, one trial per line: {"task": id, "reward": 0.5, ...}. Any of TRIAL_KEYS and
    "trial" (its id) go on the trial; DETAIL_KEYS, and "output" (the model's final answer, as text), make up its full
    record. A task that isn't in the experiment yet is added, with the line's "prompt" and "reference" if any."""
    exp.add_run(run_id, **run)
    counts, seen = {"trials": 0, "tasks_added": 0}, {}
    for n, line in enumerate(Path(path).read_text().splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
            task = str(row["task"])
        except (ValueError, KeyError, TypeError) as exc:
            raise ExperimentError(f"{path}:{n}: each line needs to be a JSON object with a \"task\"") from exc
        if not exp.has_task(task):
            exp.add_task(task, title=row.get("title"), prompt=row.get("prompt"), reference=row.get("reference"),
                         version=row.get("task_version"))
            counts["tasks_added"] += 1
        seen[task] = seen.get(task, 0) + 1
        detail = {k: row[k] for k in DETAIL_KEYS if k in row}
        if row.get("output") is not None:
            detail.setdefault("panels", []).insert(0, {"kind": "text", "title": "Output", "text": str(row["output"])})
        trial_id = str(row.get("trial") or (task if seen[task] == 1 else f"{task}__{seen[task]}"))
        exp.add_trial(run_id, task, trial_id=trial_id, pass_at=pass_at, detail=detail or None,
                      **{k: row[k] for k in TRIAL_KEYS if k in row})
        counts["trials"] += 1
    if not counts["trials"]:
        raise ExperimentError(f"{path} has no trials")
    return counts
