# Experiment format (schema 1)

Everything on the site comes from folders under `experiments/`. Each folder is one experiment: a set of tasks, the runs on them, and every trial of every run. [publishing.md](publishing.md) says how to add one; this page describes the files.

```
experiments/<id>/experiment.yaml                     what the experiment is: its type, tasks and runs
experiments/<id>/tasks/<task>/                       the task folders (unless they come from a task set)
experiments/<id>/runs/<run>/trials.jsonl             one line per trial
experiments/<id>/runs/<run>/trials/<trial>.json.gz   one trial in full (optional)
experiments/<id>/runs/<run>/report.md                notes on the run (optional)
task-sets/<name>/<task>/                             task folders shared by several experiments
site.yaml                                            the site's title, description and links (optional)
```

Ids (experiment, task, run, trial) are plain names: letters, digits, `.`, `_` and `-`, not starting with a dot, at most 200 characters. The experiment's id is its folder name.

You rarely write these by hand. `evals-viewer add harbor` writes them from Harbor job folders, and `evals_viewer.experiment.Experiment` writes them from Python (see the end of this page). `evals-viewer check` tells you what's wrong with one.

## experiment.yaml

```yaml
schema: 1
id: my-experiment                # must match the folder name
type: harbor                     # what kind of tasks these are; decides how trials are shown
title: Fixing CSV files
description: |
  What the tasks ask for, what's being compared, and anything a reader needs to make sense of the numbers.
source:                          # where the tasks and runs come from (optional)
  name: my-project
  url: https://github.com/me/my-project
tasks:
  from: task-sets/csv-tasks      # optional: task folders live here (from the repo root) instead of ./tasks
  fields:                        # task details people can filter and break results down by, in order
    - key: difficulty
      name: Difficulty
    - key: tags
      name: Tags
      many: true                 # a task can have several values
  file_groups:                   # optional: extra sections in a task's file list, matched by path prefix
    - path: environment/data/
      name: Input files
  list:
    - id: csv-dedupe
      title: Remove duplicate rows
      summary: One line shown under the title.
      fields: {difficulty: easy, tags: [csv, cleaning]}
runs:
  - id: 2026-12-15-base
    name: my-model               # how the run is named in tables
    model: org/my-model
    harness: terminus-2 2.0.0
    date: "2026-12-15"
    note: base model, 3 attempts per task
    cost_usd: 1.23
    settings: {temperature: 0.7} # anything worth recording; shown as is
    links:
      - label: Logs
        url: https://example.com/logs
```

Required: `schema`, `id`, `type`, `title`, at least one task in `tasks.list` and at least one run. Everything else is optional.

| Type | Tasks are | A trial shows |
|---|---|---|
| `harbor` | [Harbor](https://github.com/laude-institute/harbor) task folders (`task.toml`, `instruction.md`, `environment/`, `tests/`, `solution/`) | Summary, Steps, Artifacts, Verifier logs |

Harbor tasks' files are grouped as Prompt, Reference solution, Verification, Environment and Task metadata; `file_groups` adds sections of your own. Markdown is rendered, PDFs are drawn with pdf.js, images are shown, and anything else is shown as text. Files over 5 MB are listed but not included.

### Task sets

When several experiments run the same tasks, put the task folders in `task-sets/<name>/` once and point each experiment at them with `tasks.from: task-sets/<name>`. The site stores each file once however many tasks or experiments use it.

## runs/&lt;run&gt;/trials.jsonl

One line per trial, which is one attempt at one task. A run can hold several trials per task, and pass@k is worked out from them.

```json
{"id": "csv-dedupe__a1", "task": "csv-dedupe", "status": "partial", "reward": 0.5, "scores": {"format": 1.0},
 "turns": 6, "seconds": 310.2, "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01,
 "note": "AgentTimeoutError", "detail": true}
```

| Field | Meaning |
|---|---|
| `id`, `task` | The trial's id, and the task it's an attempt at (must be in `tasks.list`) |
| `status` | `pass`, `partial`, `fail`, `error` (never reached the verifier) or `skipped` (not run) |
| `reward` | 0 to 1. Runs are ranked by mean reward |
| `scores` | Other numbers worth averaging; each gets a column on the experiment page |
| `turns`, `seconds`, `tokens`, `cost_usd` | Agent steps, agent time, tokens used, cost |
| `note`, `error` | A few words shown beside the trial |
| `detail` | `true` when `trials/<id>.json.gz` exists |

## runs/&lt;run&gt;/trials/&lt;trial&gt;.json.gz

The trial in full, as gzipped JSON. Every field is optional:

```json
{
  "started_at": "2026-12-15T09:00:00Z", "finished_at": "2026-12-15T09:07:12Z",
  "phases": [{"key": "agent_execution", "label": "Agent running", "started_at": "…", "finished_at": "…", "seconds": 412}],
  "rewards": {"reward": 0.5, "format": 1.0},
  "exception": {"type": "AgentTimeoutError", "message": "…", "traceback": "…"},
  "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01,
  "agent": {"name": "terminus-2", "version": "2.0.0", "model_info": {"name": "org/my-model"}},
  "steps": [{"id": 2, "source": "agent", "time": "…", "message": "…", "analysis": "…", "plan": "…", "reasoning": "…",
             "calls": [{"name": "bash_command", "args": {"keystrokes": "ls\n"}}], "output": ["…"],
             "tokens": {"prompt_tokens": 900, "completion_tokens": 60}, "done": false}],
  "artifacts": [{"path": "app/answer.json", "size": 120, "text": "…"}],
  "logs": [{"path": "test-stdout.txt", "size": 300, "text": "…"}],
  "panels": [{"kind": "table", "title": "Answer vs expected", "columns": ["Field", "Got", "Expected"],
              "rows": [["total", {"text": "41", "status": "fail"}, "42"]]}]
}
```

- `phases` draw the timeline. The keys `environment_setup`, `agent_setup`, `agent_execution` and `verifier` get their own colours.
- `steps` are the transcript. `source` is `user`, `agent` or `system`.
- `panels` are extra sections on the trial's Summary tab:

| `kind` | Fields |
|---|---|
| `kv` | `title`, `items`: `[[name, value], …]` |
| `list` | `title`, `items`: `[text, …]` |
| `markdown` | `title`, `text` |
| `text` | `title`, `text` |
| `table` | `title`, `columns`, `rows`; a cell is text, or `{"text": …, "status": "pass"}` to colour it |

All of it is shown as text, never as HTML, so trajectories can't run code on the site.

## site.yaml

```yaml
title: Evals
description: One line under the title on the home page.
links:
  - label: My project
    url: https://github.com/me/my-project
```

## Writing one from Python

```python
from pathlib import Path
from evals_viewer.experiment import Experiment

exp = Experiment("experiments/my-experiment", type="harbor", title="Fixing CSV files", description="…")
exp.set_fields([{"key": "difficulty", "name": "Difficulty"}])
exp.add_task("csv-dedupe", folder=Path("tasks/csv-dedupe"), title="Remove duplicate rows", fields={"difficulty": "easy"})
exp.add_run("2026-12-15-base", name="my-model", model="org/my-model", note="base model")
exp.add_trial("2026-12-15-base", "csv-dedupe", reward=0.5, turns=6, seconds=310,
              detail={"steps": [{"source": "agent", "message": "…"}]})
exp.save()
```

`add_task` copies the folder into `tasks/` (pass `copy=False` when it's already in a task set). `add_run` replaces a run with the same id, trials included. `add_trial` works out `status` from `reward` unless you give one: 1 is a pass, 0 a fail, anything between is partial (`pass_at=` moves the line).

## Adding a type

A type is a kind of task with its own way of showing a trial. To add one: list it in `TYPES` in `evals_viewer/experiment.py`, give it a name and tabs in `TYPES` in `evals_viewer/static/app.js`, add what `check` should look for, and write an adapter like `evals_viewer/harbor.py` that turns that harness's output into runs and trials.
