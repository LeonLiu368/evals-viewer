"""Read Harbor task folders and job folders into an experiment (`evals-viewer add harbor`).

A task folder holds task.toml, instruction.md and environment/, tests/ and solution/. A job folder (what
`harbor run -o DIR` writes) holds one folder per trial with result.json, agent/trajectory.json (the ATIF
trajectory), verifier/ (reward.json or reward.txt, test output) and artifacts/. Every trial a job holds becomes a
trial of the run; a task run several times gets several trials (pass@k).
"""

from __future__ import annotations

import json
import tomllib
from datetime import datetime
from pathlib import Path

from evals_viewer.experiment import Experiment, ExperimentError, safe_id, status_of

PHASES = (("environment_setup", "Environment setup"), ("agent_setup", "Agent setup"),
          ("agent_execution", "Agent running"), ("verifier", "Verification"))
MAX_TEXT = 256_000  # artifacts and logs larger than this are listed, not embedded
MAX_OUTPUT = 20_000  # one observation's text, kept in the trajectory


def harbor_group(path: str) -> str:
    """The section of the file tree a task file belongs to."""
    if path == "instruction.md":
        return "Prompt"
    if path.startswith("solution/"):
        return "Reference solution"
    if path.startswith("tests/"):
        return "Verification"
    if path.startswith("environment/"):
        return "Environment"
    if path in ("task.toml", "README.md"):
        return "Task metadata"
    return "Files"


def find_task_dirs(paths: list[Path]) -> dict[str, Path]:
    """Task id (its folder name) -> folder, for every folder with a task.toml under the given paths (2 levels)."""
    found = {}
    for root in paths:
        candidates = [root] if (root / "task.toml").is_file() else \
            [p.parent for p in sorted(root.glob("*/task.toml"))] + [p.parent for p in sorted(root.glob("*/*/task.toml"))]
        for task_dir in candidates:
            found.setdefault(task_dir.name, task_dir)
    return found


def task_info(task_dir: Path) -> dict:
    """A task's title, one-line summary and fields, from its task.toml."""
    toml = tomllib.loads((task_dir / "task.toml").read_text()) if (task_dir / "task.toml").is_file() else {}
    t, meta = toml.get("task", {}), toml.get("metadata", {})
    name = t.get("name") or task_dir.name
    # Harbor names are usually "<org>/<folder>": when the name only repeats the folder, the description is the title.
    plain = name.rsplit("/", 1)[-1] == task_dir.name
    fields = {k: v for k, v in {"difficulty": meta.get("difficulty"), "category": meta.get("category"),
                                "tags": meta.get("tags")}.items() if v not in (None, "", [])}
    return {"title": t.get("description").rstrip(".") if plain and t.get("description") else name,
            "summary": None if plain else t.get("description"), "fields": fields,
            "version": str(t["version"]) if t.get("version") not in (None, "") else None}


HARBOR_FIELDS = [{"key": "difficulty", "name": "Difficulty"}, {"key": "category", "name": "Category"},
                 {"key": "tags", "name": "Tags", "many": True}]


# --- trials -------------------------------------------------------------------------------------

def _seconds(timing: dict | None) -> float | None:
    if not timing or not timing.get("started_at") or not timing.get("finished_at"):
        return None
    start, end = (datetime.fromisoformat(str(timing[k]).replace("Z", "+00:00")) for k in ("started_at", "finished_at"))
    return round((end - start).total_seconds(), 1)


def _text(value) -> str:
    if isinstance(value, list):  # ATIF content parts
        return "\n".join(p.get("text", "") if isinstance(p, dict) else str(p) for p in value)
    return "" if value is None else str(value)


def split_message(text: str) -> dict:
    """Agents like terminus-2 answer with an analysis and a plan (as JSON, or as Harbor's "Analysis: …\\nPlan: …")."""
    try:
        parsed = json.loads(text)
    except (ValueError, TypeError):
        parsed = None
    if isinstance(parsed, dict) and ("analysis" in parsed or "plan" in parsed):
        out = {"analysis": parsed.get("analysis"), "plan": parsed.get("plan")}
        if parsed.get("task_complete"):
            out["done"] = True
        return out
    stripped = text.strip()
    if stripped.startswith("Analysis:"):
        body = stripped[len("Analysis:"):]
        analysis, _, plan = body.partition("\nPlan:")
        return {"analysis": analysis.strip(), "plan": plan.strip() or None}
    return {}


def _call_ids(step: dict) -> set:
    return {c.get("tool_call_id") for c in step.get("tool_calls") or [] if c.get("tool_call_id")}


def _merge_started(raw: list[dict]) -> list[dict]:
    """Drop a step that only announces tool calls ("in_progress") when a later step finishes the same calls.

    Codex writes every command twice, once as it starts and once with its output; one step per command reads better.
    """
    finished = [_call_ids(s) if s.get("observation") else set() for s in raw]
    keep = []
    for i, step in enumerate(raw):
        ids = _call_ids(step)
        started = (step.get("extra") or {}).get("status") == "in_progress" and not step.get("observation")
        if started and ids and any(ids <= later for later in finished[i + 1:]):
            continue
        keep.append(step)
    return keep


def steps_from_atif(trajectory: dict) -> list[dict]:
    steps = []
    raw = trajectory.get("steps") or []
    merged = _merge_started(raw)
    renumber = len(merged) != len(raw)
    for i, step in enumerate(merged):
        message = _text(step.get("message"))
        metrics = step.get("metrics") or {}
        calls = [{"name": c.get("function_name"), "args": c.get("arguments")} for c in step.get("tool_calls") or []]
        outputs = []
        for r in (step.get("observation") or {}).get("results") or []:
            text = _text(r.get("content"))
            outputs.append(text if len(text) <= MAX_OUTPUT else text[:MAX_OUTPUT] + f"\n… ({len(text) - MAX_OUTPUT:,} more characters)")
        steps.append({k: v for k, v in {
            "id": i + 1 if renumber else step.get("step_id", i + 1), "source": step.get("source"), "time": step.get("timestamp"),
            "model": step.get("model_name"), "message": message, "reasoning": step.get("reasoning_content"),
            **(split_message(message) if step.get("source") == "agent" else {}),
            "calls": calls, "output": outputs,
            "tokens": {k: metrics[k] for k in ("prompt_tokens", "completion_tokens", "cached_tokens") if metrics.get(k) is not None},
            "cost_usd": metrics.get("cost_usd"),
        }.items() if v not in (None, [], {}, "")})
    return steps


def _files(folder: Path, limit: int = MAX_TEXT) -> list[dict]:
    """Text files under a trial folder (artifacts, verifier logs): small ones embedded, the rest listed."""
    out = []
    if not folder.is_dir():
        return out
    for path in sorted(p for p in folder.rglob("*") if p.is_file()):
        size = path.stat().st_size
        entry = {"path": path.relative_to(folder).as_posix(), "size": size}
        if size <= limit:
            try:
                entry["text"] = path.read_text()
            except UnicodeDecodeError:
                entry["binary"] = True
        out.append(entry)
    return out


def read_trials(jobs: list[Path]) -> list[tuple[dict, Path]]:
    """Every trial under the job folders: (result.json, trial folder). A job's own result.json is skipped."""
    found = []
    for root in jobs:
        for path in sorted(root.rglob("result.json")):
            try:
                result = json.loads(path.read_text())
            except ValueError:
                continue
            if isinstance(result, dict) and "trial_name" in result and "task_name" in result:
                found.append((result, path.parent))
    return found


def task_of(result: dict) -> str:
    """The task a trial ran: its local task folder's name, else the last part of the task's name."""
    task_id = result.get("task_id") or {}
    if isinstance(task_id, dict) and task_id.get("path"):
        return Path(str(task_id["path"])).name
    return str(result["task_name"]).rsplit("/", 1)[-1]


def reward_of(rewards: dict | None, key: str = "reward") -> float | None:
    if not rewards:
        return None
    if key in rewards and isinstance(rewards[key], (int, float)):
        return float(rewards[key])
    numbers = [v for v in rewards.values() if isinstance(v, (int, float))]
    return float(numbers[0]) if len(numbers) == 1 else None


def trial_detail(result: dict, trial_dir: Path) -> dict:
    exc = result.get("exception_info") or {}
    traj_path = trial_dir / "agent" / "trajectory.json"
    trajectory = json.loads(traj_path.read_text()) if traj_path.is_file() else {}
    agent = result.get("agent_result") or {}
    return {
        "trial_name": result.get("trial_name"),
        "started_at": result.get("started_at"), "finished_at": result.get("finished_at"),
        "phases": [{"key": k, "label": label, "started_at": (result.get(k) or {}).get("started_at"),
                    "finished_at": (result.get(k) or {}).get("finished_at"), "seconds": _seconds(result.get(k))}
                   for k, label in PHASES if result.get(k)],
        "rewards": (result.get("verifier_result") or {}).get("rewards"),
        "exception": {"type": exc.get("exception_type"), "message": (exc.get("exception_message") or "")[:4000],
                      "traceback": (exc.get("exception_traceback") or "")[-6000:]} if exc else None,
        "tokens": {"input": agent.get("n_input_tokens"), "output": agent.get("n_output_tokens"),
                   "cached": agent.get("n_cache_tokens")},
        "cost_usd": agent.get("cost_usd"),
        "agent": result.get("agent_info"),
        "steps": steps_from_atif(trajectory),
        "artifacts": _files(trial_dir / "artifacts"),
        "logs": _files(trial_dir / "verifier", 64_000),
    }


def add_harbor(exp: Experiment, *, jobs: list[Path], tasks: list[Path] | None = None, run_id: str,
               name: str | None = None, model: str | None = None, harness: str | None = None, note: str | None = None,
               reward_key: str = "reward", pass_at: float = 0.999, expected: list[str] | None = None) -> dict:
    """Add one run (every trial under `jobs`) and the tasks it ran (copied from `tasks`) to an experiment. Tasks
    listed in `expected` that no trial reached are recorded as not run. Returns counts."""
    if exp.meta.get("type") != "harbor":
        if exp.meta["tasks"]["list"]:
            raise ExperimentError(f"{exp.root.name} holds {exp.meta.get('type')} tasks, not Harbor ones")
        exp.meta["type"] = "harbor"
    trials = read_trials(jobs)
    if not trials:
        raise ExperimentError(f"no Harbor trials under {', '.join(map(str, jobs))}")
    task_dirs = find_task_dirs(tasks or [])
    first = trials[0][0]
    info = first.get("agent_info") or {}
    model = model or ((info.get("model_info") or {}).get("name"))
    if not name and str(info.get("name", "")).lower() in ("oracle", "nop", "noop"):
        name = "oracle" if str(info["name"]).lower() == "oracle" else "nop"
    started = min((r.get("started_at") or "" for r, _ in trials), default="") or None
    known = {f["key"] for f in exp.meta["tasks"].get("fields", [])}
    if not known:
        exp.set_fields(HARBOR_FIELDS)
    exp.add_run(run_id, name=name, model=model, harness=harness or (f"{info.get('name', '')} {info.get('version', '')}".strip() or None),
                date=str(started)[:10] if started else None, note=note,
                cost_usd=round(sum((r.get("agent_result") or {}).get("cost_usd") or 0 for r, _ in trials), 4) or None)
    seen, counts = set(), {"trials": 0, "tasks": 0, "missing_tasks": []}

    def ensure_task(task_id: str, fallback_title: str) -> None:
        if task_id in seen:
            return
        seen.add(task_id)
        if task_id in task_dirs:
            meta = task_info(task_dirs[task_id])
            exp.add_task(task_id, folder=task_dirs[task_id], title=meta["title"], summary=meta["summary"], version=meta["version"],
                         fields={k: v for k, v in meta["fields"].items() if k in {f["key"] for f in exp.meta["tasks"]["fields"]}})
            counts["tasks"] += 1
        elif not exp.has_task(task_id):
            exp.add_task(task_id, title=fallback_title)
            counts["missing_tasks"].append(task_id)

    for result, trial_dir in trials:
        task_id = task_of(result)
        if not safe_id(task_id):
            raise ExperimentError(f"task id {task_id!r} (from {trial_dir}) isn't a plain name")
        ensure_task(task_id, str(result["task_name"]))
        detail = trial_detail(result, trial_dir)
        reward = reward_of(detail["rewards"], reward_key)
        verifier_ran = result.get("verifier_result") is not None
        exc = result.get("exception_info") or {}
        agent = result.get("agent_result") or {}
        trial_id = str(result["trial_name"]).replace("/", "_")
        exp.add_trial(run_id, task_id, trial_id=trial_id if safe_id(trial_id) else None, reward=reward,
                      status=status_of(reward, error=not verifier_ran, pass_at=pass_at),
                      scores={k: v for k, v in (detail["rewards"] or {}).items() if k != reward_key and isinstance(v, (int, float))} or None,
                      turns=len([st for st in detail["steps"] if st.get("source") == "agent"]) or None,
                      seconds=_seconds(result.get("agent_execution")),
                      tokens={k: v for k, v in detail["tokens"].items() if v is not None} or None,
                      cost_usd=agent.get("cost_usd"),
                      note=exc.get("exception_type") if exc and verifier_ran else None,
                      error=(exc.get("exception_type") or "no verifier result") if not verifier_ran else None,
                      detail=detail)
        counts["trials"] += 1
    for task_id in expected or []:
        if task_id not in seen:
            ensure_task(task_id, task_id)
            exp.add_trial(run_id, task_id, status="skipped", note="not run")
    return counts
