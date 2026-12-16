# Experiment format (schema 1)

Everything on the site comes from folders under `experiments/`. Each folder is one experiment: a set of tasks, the runs on them, and every trial of every run. [publishing.md](publishing.md) says how to add one; this page describes the files.

```
experiments/<id>/experiment.yaml                     what the experiment is: its type, tasks and runs
experiments/<id>/tasks/<task>/                       task folders, if the tasks have files
experiments/<id>/runs/<run>/trials.jsonl             one line per trial
experiments/<id>/runs/<run>/trials/<trial>.json.gz   one trial in full (optional)
experiments/<id>/runs/<run>/report.md                notes on the run (optional)
task-sets/<name>/<task>/                             task folders shared by several experiments
site.yaml                                            the site's title and header links (optional)
```

Ids (experiment, task, run, trial) are plain names: letters, digits, `.`, `_` and `-`, not starting with a dot, at most 200 characters. The experiment's id is its folder name.

You rarely write these by hand:

- `evals-viewer add results` writes them from a JSONL file of results, from any harness (format [below](#results-files)).
- `evals-viewer add harbor` writes them from Harbor job folders.
- `evals_viewer.experiment.Experiment` writes them from Python (see the end of this page).

`evals-viewer check` tells you what's wrong with one.

## Types

An experiment's `type` says what its tasks are and how a trial is shown.

| Type | A task is | A trial shows |
|---|---|---|
| `generic` | Anything: a folder of files (any files), or just a prompt written in experiment.yaml, or both | Summary, Trajectory, Outputs, Logs |
| `harbor` | A [Harbor](https://github.com/laude-institute/harbor) task folder (`task.toml`, `instruction.md`, `environment/`, `tests/`, `solution/`) | Summary, Trajectory, Artifacts, Verifier logs |

A Harbor task whose folder wasn't kept (only the trajectory was saved) can still be listed with just a `summary`; `evals-viewer check` asks every task for a folder, a `prompt` or a `summary`.

Use `generic` unless your tasks are Harbor tasks. It covers single-prompt evals (questions and answers, classification, writing), agent tasks with files, and anything in between.

## experiment.yaml

```yaml
schema: 1
id: arithmetic                   # must match the folder name
type: generic
title: Multi-step arithmetic
description: |
  What the tasks ask for, what's being compared, and anything a reader needs to make sense of the numbers.
source:                          # where the tasks and runs come from (optional)
  name: my-project
  url: https://github.com/me/my-project
tasks:
  fields:                        # task details people can filter and break results down by, in order
    - key: difficulty
      name: Difficulty
    - key: tags
      name: Tags
      many: true                 # a task can have several values
  list:
    - id: q1
      title: Add three numbers
      summary: A line or two about the task (markdown), shown in a Description box.
      version: "2"               # the task's current version (optional; see Task versions)
      fields: {difficulty: easy, tags: [addition]}
      prompt: |                  # what the model was asked (markdown), for tasks without a folder
        What is 17 + 25 + 8?
      reference: "50"            # a reference answer (optional)
runs:
  - id: 2026-12-15-base
    name: my-model               # how the run is named in tables
    model: org/my-model
    harness: my-harness 1.0
    date: "2026-12-15"
    note: base model, 3 attempts per task
    cost_usd: 1.23
    settings: {temperature: 0.7} # anything worth recording; shown as is
    links:
      - label: Logs
        url: https://example.com/logs
```

Required: `schema`, `id`, `type`, `title`, at least one task in `tasks.list` and at least one run. Everything else is optional.

### Tasks

A task can have a folder, a `prompt`, or both.

- **A folder** lives at `tasks/<task id>/` in the experiment, or in a task set (below). Its files are listed on the task's page. Markdown is rendered, PDFs are drawn with pdf.js, images are shown, and anything else is shown as text. Files over 5 MB are listed but not included. HTML, SVG, XML and JavaScript files are always shown as text, never run.
- **A `prompt`** (and optional `reference`) is written in experiment.yaml and shown in Prompt and Reference answer boxes on the task's page. It's the simplest choice for tasks that are just text. A task without a `prompt` shows its prompt file (`instruction.md` or `prompt.md`) in the Prompt box instead.

Files are grouped into sections by path. For `generic`, `instruction.md`, `prompt.md` and `prompt.txt` are the Prompt, `README.md` goes under About, and everything else under Other files. Harbor tasks are grouped as Prompt, Reference solution, Verification, Environment and Task metadata. Add your own sections with `tasks.file_groups`:

```yaml
tasks:
  file_groups:
    - path: environment/case/    # a path prefix
      name: Documents
```

### Task versions

When a task changes (a fixed test, a clearer prompt), give it a `version`. Each trial records the version it ran on in `task_version`; `add_trial` and `evals-viewer add` fill that in from the task's version at the time, and the Harbor importer reads `version` from `task.toml`. When a task has trials on more than one version, the site shows a version dropdown on the experiment's task table and on the task's page, and marks tasks whose results are from an older version.

### Baselines: oracle and nop

A run whose `model`, `name` or `id` is `oracle`, or whose `harness` is Harbor's `oracle` agent (`oracle 1.0.0`), is the oracle baseline (it runs the reference solution, so every task should pass). One that is `nop`, `noop` or `no-op`, or whose harness is the `nop` agent, is the nop baseline (it does nothing, so every task should fail). They check the tasks rather than a model: the site names them `oracle` and `nop` with their own icons, puts them first in the task table, and never counts them as the best run. `evals-viewer add harbor` names runs of Harbor's `oracle` and `nop` agents this way.

Other runs are shown with their model's maker's logo, worked out from the model id (`openai/…`, `anthropic/…`, `qwen/…` and so on).

### Task sets

When several experiments run the same task folders, put them in `task-sets/<name>/` once and point each experiment at them with `tasks.from: task-sets/<name>`. The site stores each file once however many tasks or experiments use it.

## Results files

`evals-viewer add results EXPERIMENT --file results.jsonl --run RUN` adds a run from a JSONL file: one trial per line. Only `task` is required.

```json
{"task": "q1", "reward": 1.0, "output": "50", "seconds": 2.1, "tokens": {"input": 40, "output": 3}}
{"task": "q2", "reward": 0.0, "output": "9", "note": "not prime", "prompt": "Name a prime over 10.",
 "steps": [{"source": "user", "message": "Name a prime over 10."}, {"source": "agent", "message": "9"}]}
```

- `trial`, `status`, `reward`, `scores`, `turns`, `seconds`, `tokens`, `cost_usd`, `note`, `error` and `task_version` go on the trial (see the next section).
- `output` is the model's final answer. It's shown on the trial's Summary.
- `steps`, `phases`, `rewards`, `exception`, `agent`, `artifacts`, `logs` and `panels` make up the trial's full record (see [the trial in full](#runsruntrialstrialjsongz)).
- `title`, `prompt` and `reference` describe the task, the first time it appears. Tasks not already in the experiment are added.
- A task that appears on several lines gets several trials, and pass@k is worked out from them.

## runs/&lt;run&gt;/trials.jsonl

One line per trial, which is one attempt at one task. A run can hold several trials per task.

```json
{"id": "q1__a1", "task": "q1", "status": "partial", "reward": 0.5, "scores": {"format": 1.0},
 "turns": 6, "seconds": 310.2, "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01,
 "note": "AgentTimeoutError", "detail": true}
```

| Field | Meaning |
|---|---|
| `id`, `task` | The trial's id, and the task it's an attempt at (must be in `tasks.list`) |
| `status` | `pass`, `partial`, `fail`, `error` (it broke before it could be scored) or `skipped` (not run). Worked out from `reward` if you leave it out: 1 passes, 0 fails, anything between is partial |
| `reward` | 0 to 1. Runs are ranked by mean reward |
| `scores` | Other numbers worth averaging; each gets a column on the experiment page |
| `turns`, `seconds`, `tokens`, `cost_usd` | Steps taken, time, tokens used, cost |
| `note`, `error` | A few words shown beside the trial |
| `task_version` | The version of the task it ran on (see [Task versions](#task-versions)) |
| `detail` | `true` when `trials/<id>.json.gz` exists |

## runs/&lt;run&gt;/trials/&lt;trial&gt;.json.gz

The trial in full, as gzipped JSON. Every field is optional:

```json
{
  "started_at": "2026-12-15T09:00:00Z", "finished_at": "2026-12-15T09:07:12Z",
  "phases": [{"key": "agent_execution", "label": "Agent running", "started_at": "…", "finished_at": "…", "seconds": 412}],
  "rewards": {"reward": 0.5, "format": 1.0},
  "exception": {"type": "TimeoutError", "message": "…", "traceback": "…"},
  "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01,
  "agent": {"name": "my-harness", "version": "1.0", "model_info": {"name": "org/my-model"}},
  "steps": [{"id": 2, "source": "agent", "time": "…", "message": "…", "analysis": "…", "plan": "…", "reasoning": "…",
             "calls": [{"name": "bash", "args": {"command": "ls"}}], "output": ["…"],
             "tokens": {"prompt_tokens": 900, "completion_tokens": 60}, "done": false}],
  "artifacts": [{"path": "answer.json", "size": 120, "text": "…"}],
  "logs": [{"path": "grader.txt", "size": 300, "text": "…"}],
  "panels": [{"kind": "table", "title": "Answer vs expected", "columns": ["Field", "Got", "Expected"],
              "rows": [["total", {"text": "41", "status": "fail"}, "42"]]}]
}
```

- `phases` draw the timeline. The keys `environment_setup`, `agent_setup`, `agent_execution` and `verifier` get their own colours; any other key gets a neutral one.
- `steps` are the transcript, shown on the Trajectory tab one step at a time (with a timeline when steps have a `time`). `source` is `user`, `agent` or `system`. A step can have a plain `message`, or `analysis` and `plan`, plus tool `calls` (`name` and `args`) and their `output`, in the same order as the calls, and `tokens` (`prompt_tokens`, `cached_tokens`, `completion_tokens`). From a Harbor trajectory (ATIF), a step that only announces a command, followed by a step with the same call and its output (as codex writes them), becomes one step. A command wrapped as `bash -lc '…'` is shown unwrapped, and a message that only repeats the command is hidden; the raw step keeps both. A skipped trial that has steps reads "Not graded" rather than "Not run".
- `artifacts` are files the trial produced (the Outputs or Artifacts tab); `logs` are grader or verifier output.
- `panels` are extra sections on the trial's Summary tab:

| `kind` | Fields |
|---|---|
| `kv` | `title`, `items`: `[[name, value], …]` |
| `list` | `title`, `items`: `[text, …]` |
| `markdown` | `title`, `text` |
| `text` | `title`, `text` |
| `table` | `title`, `columns`, `rows`; a cell is text, or `{"text": …, "status": "pass"}` to colour it |

All of it is shown as text, never as HTML, and links only work if they start with `http://` or `https://`. Experiment files can't run code on the site.

## site.yaml

```yaml
title: Evals
links:
  - label: My project
    url: https://github.com/me/my-project
```

## Writing one from Python

```python
from pathlib import Path
from evals_viewer.experiment import Experiment

exp = Experiment("experiments/arithmetic", type="generic", title="Multi-step arithmetic", description="…")
exp.set_fields([{"key": "difficulty", "name": "Difficulty"}])
exp.add_task("q1", title="Add three numbers", prompt="What is 17 + 25 + 8?", reference="50", fields={"difficulty": "easy"})
exp.add_task("csv-fix", folder=Path("tasks/csv-fix"), title="Fix a CSV file")    # a task with files
exp.add_run("2026-12-15-base", name="my-model", model="org/my-model", note="base model")
exp.add_trial("2026-12-15-base", "q1", reward=1.0, seconds=2.1,
              detail={"steps": [{"source": "user", "message": "What is 17 + 25 + 8?"}, {"source": "agent", "message": "50"}]})
exp.save()
```

`add_task` copies a folder into `tasks/` (pass `copy=False` when it's already in a task set). `add_run` replaces a run with the same id, trials included. `add_trial` works out `status` from `reward` unless you give one (`pass_at=` moves the line for a pass).

## Adding a type

`generic` shows any task. A new type is worth adding when a kind of task needs its own checks, file sections or trial tabs. To add one, list it in `TYPES` in `evals_viewer/experiment.py`, give it a name and tabs in `TYPES` in `evals_viewer/static/app.js`, add what `check` should look for, and, if a harness writes it, an adapter like `evals_viewer/harbor.py`.
