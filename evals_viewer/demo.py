"""A small made-up bundle to try the viewer: Harbor-shaped task folders and job folders, read by the real adapter.

Twelve toy "repair the data file" tasks, two experiments, three runs (one with three attempts per task, for pass@k).
Everything is generated from a fixed seed, so the demo is the same every time.
"""

from __future__ import annotations

import json
import random
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from evals_viewer.bundle import Bundle
from evals_viewer.harbor import add_harbor

TOPICS = [("csv-dedupe", "Remove duplicate rows from orders.csv", "data", "easy"),
          ("csv-dates", "Normalise the dates in events.csv to ISO 8601", "data", "medium"),
          ("json-schema", "Make config.json match schema.json", "config", "medium"),
          ("log-errors", "Count ERROR lines per service in app.log", "logs", "easy"),
          ("yaml-merge", "Merge base.yaml and override.yaml", "config", "hard"),
          ("sql-fix", "Fix the failing query in report.sql", "sql", "hard"),
          ("regex-emails", "Extract every email address from inbox.txt", "text", "easy"),
          ("units", "Convert the measurements in lab.csv to metric", "data", "medium"),
          ("invoice-pdf", "Total the line items in invoice.pdf", "documents", "hard"),
          ("tz-shift", "Shift the timestamps in trips.csv to UTC", "data", "hard"),
          ("dedupe-people", "Merge duplicate people in contacts.json", "data", "medium"),
          ("cron-parse", "Explain when each line of crontab runs", "text", "easy")]


TAGS = {"data": ["csv", "files"], "config": ["json", "yaml"], "logs": ["text-search"], "sql": ["database"],
        "text": ["regex"], "documents": ["pdf", "arithmetic"]}


def _pdf(text: str) -> bytes:
    """A one-page PDF with a few lines of text, written by hand (no dependencies)."""
    lines = text.split("\n")
    stream = "BT /F1 12 Tf 72 720 Td 16 TL " + " ".join(f"({line.replace('(', '[').replace(')', ']')}) Tj T*" for line in lines) + " ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = "%PDF-1.4\n", []
    for i, obj in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{obj}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode()


def _write(path: Path, text: str | bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text if isinstance(text, bytes) else text.encode())


def make_tasks(root: Path) -> list[str]:
    ids = []
    for i, (slug, title, category, difficulty) in enumerate(TOPICS):
        task_id = f"demo-{i:02d}-{slug}"
        ids.append(task_id)
        d = root / task_id
        _write(d / "task.toml", f'schema_version = "1.4"\n\n[task]\nname = "demo/{task_id}"\nversion = "1.0.0"\n'
                                f'description = "{title}."\n\n[metadata]\ncategory = "{category}"\ndifficulty = "{difficulty}"\n'
                                f'tags = {json.dumps(TAGS[category])}\n\n[agent]\ntimeout_sec = 600.0\n\n'
                                '[environment]\ncpus = 1\nmemory_mb = 2048\nnetwork_mode = "no-network"\n')
        _write(d / "instruction.md", f"# {title}\n\nThe file is in `/app/data/`. Fix it in place, then write a one-line "
                                     f"summary to `/app/answer.txt`.\n\n- Don't change anything else.\n- Keep the original "
                                     f"column order.\n\n| File | What it holds |\n|---|---|\n| `/app/data/` | the input |\n"
                                     f"| `/app/answer.txt` | your summary |\n")
        _write(d / "environment" / "Dockerfile", "FROM python:3.12-slim\nWORKDIR /app\nCOPY data/ /app/data/\n")
        _write(d / "environment" / "data" / "input.csv", "id,name,value\n1,alpha,3\n2,beta,5\n2,beta,5\n3,gamma,8\n")
        if category == "documents" or i % 4 == 0:
            _write(d / "environment" / "data" / "brief.pdf", _pdf(f"Task brief: {title}\nPrepared for the demo.\nTotal due: $1,234.50"))
        _write(d / "tests" / "test.sh", "#!/bin/bash\npython /tests/check.py > /logs/verifier/reward.txt\n")
        _write(d / "tests" / "check.py", "print(1.0)\n")
        _write(d / "solution" / "solve.sh", "#!/bin/bash\npython - <<'PY'\nprint('solved')\nPY\n")
    return ids


def _step(i, source, message, time, calls=None, output=None, tokens=None):
    step = {"step_id": i, "source": source, "message": message, "timestamp": time.isoformat()}
    if calls:
        step["tool_calls"] = [{"tool_call_id": f"c{i}", "function_name": "bash_command", "arguments": {"keystrokes": c + "\n"}} for c in calls]
    if output:
        step["observation"] = {"results": [{"content": output}]}
    if tokens:
        step["metrics"] = {"prompt_tokens": tokens[0], "completion_tokens": tokens[1]}
    return step


def make_job(root: Path, tasks_dir: Path, task_ids: list[str], *, model: str, skill: float, attempts: int, seed: int,
             start: datetime) -> None:
    rng = random.Random(seed)
    when = start
    for task_id in task_ids:
        difficulty = next(t[3] for i, t in enumerate(TOPICS) if task_id.startswith(f"demo-{i:02d}-"))
        p = {"easy": 0.25, "medium": 0.0, "hard": -0.3}[difficulty] + skill
        for a in range(attempts):
            trial = f"{task_id}__{rng.randrange(16**6):06x}"
            d = root / when.strftime("%Y-%m-%d__%H-%M-%S") / trial
            r = rng.random()
            crashed = r < 0.05
            reward = None if crashed else (1.0 if r < p else round(rng.choice([0.0, 0.0, 0.25, 0.5, 0.75]), 2))
            t0 = when
            phases = {"environment_setup": (t0, t0 + timedelta(seconds=rng.randint(20, 90)))}
            phases["agent_setup"] = (phases["environment_setup"][1], phases["environment_setup"][1] + timedelta(seconds=2))
            agent_end = phases["agent_setup"][1] + timedelta(seconds=rng.randint(60, 600))
            phases["agent_execution"] = (phases["agent_setup"][1], agent_end)
            if not crashed:
                phases["verifier"] = (agent_end, agent_end + timedelta(seconds=rng.randint(5, 40)))
            end = phases.get("verifier", phases["agent_execution"])[1]
            turns = rng.randint(2, 7)
            steps = [_step(1, "user", f"Read /app/instruction.md and do the task ({task_id}).", t0)]
            clock = phases["agent_setup"][1]
            for s in range(turns):
                clock += timedelta(seconds=rng.randint(10, 60))
                cmd = ["ls -la /app/data/", "head -n 5 /app/data/input.csv", "python fix.py", "cat /app/answer.txt",
                       "pdftotext /app/data/brief.pdf -"][s % 5]
                last = s == turns - 1
                steps.append(_step(s + 2, "agent", json.dumps({
                    "analysis": f"Step {s + 1}: " + ["Looking at what's in the folder.", "The file has a duplicated row.",
                                                     "Writing a small script to fix it.", "Checking the result."][s % 4],
                    "plan": "Write the summary and finish." if last else f"Run `{cmd}`.", "task_complete": last}),
                    clock, calls=None if last else [cmd],
                    output=None if last else f"$ {cmd}\nid,name,value\n1,alpha,3\n2,beta,5\n3,gamma,8\n",
                    tokens=(rng.randint(1500, 9000), rng.randint(80, 500))))
            _write(d / "agent" / "trajectory.json", json.dumps({"schema_version": "ATIF-v1.2", "steps": steps}))
            if not crashed:
                _write(d / "verifier" / "reward.json", json.dumps({"reward": reward}))
                _write(d / "verifier" / "test-stdout.txt", f"checking {task_id}\nreward {reward}\n")
                _write(d / "artifacts" / "app" / "answer.txt", "Removed 1 duplicate row.\n" if reward else "\n")
            ts = lambda k: {"started_at": phases[k][0].isoformat(), "finished_at": phases[k][1].isoformat()}  # noqa: E731
            result = {"task_name": f"demo/{task_id}", "trial_name": trial, "task_id": {"path": str(tasks_dir / task_id)},
                      "agent_info": {"name": "terminus-2", "version": "2.0.0", "model_info": {"name": model, "provider": "demo"}},
                      "agent_result": {"n_input_tokens": rng.randint(8000, 60000), "n_output_tokens": rng.randint(500, 4000),
                                       "cost_usd": round(rng.uniform(0.002, 0.05), 4)},
                      "verifier_result": None if crashed else {"rewards": {"reward": reward, "format": 1.0 if reward else 0.5}},
                      "exception_info": {"exception_type": "EnvironmentStartError", "exception_message": "container exited (137)",
                                         "exception_traceback": "Traceback …", "occurred_at": end.isoformat()} if crashed else None,
                      "started_at": t0.isoformat(), "finished_at": end.isoformat(),
                      **{k: ts(k) for k in phases}}
            _write(d / "result.json", json.dumps(result))
            when = end


def make_demo(bundle_dir: Path) -> Bundle:
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        task_ids = make_tasks(tmp / "tasks")
        start = datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc)
        runs = [("baseline", "base-model", 0.35, 3, "20261201-base-k3", "base model", "3 attempts per task"),
                ("baseline", "tuned-model", 0.65, 1, "20261203-tuned", "tuned model", "after SFT"),
                ("tool-ablation", "tuned-model", 0.45, 1, "20261204-tuned-no-tools", "tuned, no tools", "no calculator tool")]
        bundle = Bundle(bundle_dir, title="evals-viewer demo",
                        description="Made-up Harbor runs on twelve toy tasks, to show what the viewer does.")
        bundle.set_facets([{"key": "difficulty", "label": "Difficulty"}, {"key": "category", "label": "Category"},
                           {"key": "tags", "label": "Tags", "multi": True}])
        bundle.add_link("evals-viewer on GitHub", "https://github.com/LeonLiu368/evals-viewer")
        bundle.add_experiment("baseline", title="Baseline vs fine-tuned",
                              description="The same agent harness with two models. The base model ran each task three times.")
        bundle.add_experiment("tool-ablation", title="Tool ablation", description="The fine-tuned model without its calculator tool.")
        for i, (exp, model, skill, attempts, run_id, label, note) in enumerate(runs):
            job = tmp / "jobs" / run_id
            make_job(job, tmp / "tasks", task_ids, model=model, skill=skill, attempts=attempts, seed=i + 1,
                     start=start + timedelta(days=i))
            add_harbor(bundle, jobs=[job], tasks=[tmp / "tasks"], run_id=run_id, experiment=exp, label=label, note=note)
        bundle.save()
    return bundle
