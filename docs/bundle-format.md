# The bundle format (schema 1)

A bundle is a folder. `evals-viewer build` turns it into a static site; `evals-viewer serve` serves it as it changes. Write one with `evals_viewer.bundle.Bundle` or by hand.

```
bundle.json
tasks/<task>/task.json
blobs/<sha256>.<ext>
runs/<run>/run.json
runs/<run>/trials.jsonl
runs/<run>/trials/<trial>.json.gz
runs/<run>/report.md            (optional)
```

Ids (task, run, trial, experiment) are plain names: letters, digits, `.`, `_` and `-`, not starting with a dot, at most 200 characters.

## bundle.json

```json
{
  "schema": 1,
  "title": "My evals",
  "description": "One line shown on the home page.",
  "links": [{"label": "GitHub", "url": "https://…"}],
  "facets": [{"key": "split", "label": "Split"}, {"key": "tags", "label": "Tags", "multi": true}],
  "experiments": [{"id": "baseline", "title": "Baseline", "description": "…"}]
}
```

`facets` are the task fields the Tasks page filters on and each run's page breaks results down by, in order. A run's experiment must be listed under `experiments`.

## tasks/&lt;task&gt;/task.json

```json
{
  "id": "task-1",
  "category": "harbor",
  "title": "Fix the parser",
  "summary": "One line.",
  "facets": {"split": "test", "tags": ["parsing", "hard"]},
  "overview": [ <section>, … ],
  "files": [{"path": "instruction.md", "group": "Prompt", "kind": "markdown", "size": 812, "blob": "9f…c2.md"}],
  "default_file": "instruction.md"
}
```

- `category`: how the task is shown. `harbor` is the only one so far.
- `files`: the task's files, shown as a tree grouped by `group` (Harbor uses Prompt, Documents, Reference solution, Verification, Environment, Task metadata). `kind` is `markdown`, `pdf`, `image` or `text`. `blob` names the file's contents in `blobs/`; a file without one is listed as too large.
- `overview`: sections shown under the task's Overview.

### Sections

Used by a task's `overview` and a trial's `panels`:

| kind | fields |
|---|---|
| `kv` | `title`, `items`: `[[key, value], …]` |
| `list` | `title`, `items`: `[text, …]` |
| `markdown` | `title`, `text` |
| `text` | `title`, `text` |
| `table` | `title`, `columns`: `[…]`, `rows`: `[[cell, …], …]`; a cell is text or `{"text": …, "status": "pass"}` to colour it |

## blobs/

File contents, named by their SHA-256 plus the original extension, so a file shared by many tasks is stored once.

## runs/&lt;run&gt;/run.json

```json
{"id": "run-1", "experiment": "baseline", "label": "my model", "model": "org/model", "agent": "terminus-2 2.0.0",
 "created": "2026-12-15T09:00:00+00:00", "note": "first try", "settings": {}, "cost_usd": 1.23,
 "links": [{"label": "Logs", "url": "…"}], "report": "report.md"}
```

## runs/&lt;run&gt;/trials.jsonl

One line per trial (one attempt at one task):

```json
{"id": "task-1__a1", "task": "task-1", "status": "partial", "reward": 0.5, "scores": {"format": 1.0},
 "turns": 6, "seconds": 310.2, "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01, "note": "AgentTimeoutError",
 "error": null, "detail": true}
```

`status` is one of `pass`, `partial`, `fail`, `error` (never reached the verifier) and `skipped` (not run). A run may hold several trials per task: pass@k uses them.

## runs/&lt;run&gt;/trials/&lt;trial&gt;.json.gz

The trial in full, gzipped JSON. Every field is optional:

```json
{
  "started_at": "…", "finished_at": "…",
  "phases": [{"key": "agent_execution", "label": "Agent running", "started_at": "…", "finished_at": "…", "seconds": 412}],
  "rewards": {"reward": 0.5, "format": 1.0},
  "exception": {"type": "AgentTimeoutError", "message": "…", "traceback": "…"},
  "tokens": {"input": 12000, "output": 900}, "cost_usd": 0.01,
  "agent": {"name": "terminus-2", "version": "2.0.0", "model_info": {"name": "org/model"}},
  "steps": [{"id": 2, "source": "agent", "time": "…", "message": "…", "analysis": "…", "plan": "…", "reasoning": "…",
             "calls": [{"name": "bash_command", "args": {"keystrokes": "ls\n"}}], "output": ["…"],
             "tokens": {"prompt_tokens": 900, "completion_tokens": 60}, "done": false}],
  "artifacts": [{"path": "app/answer.json", "size": 120, "text": "…"}],
  "logs": [{"path": "test-stdout.txt", "size": 300, "text": "…"}],
  "panels": [ <section>, … ]
}
```

Phase keys `environment_setup`, `agent_setup`, `agent_execution` and `verifier` get their own colours. `source` is `user`, `agent` or `system`. Everything here is shown as text, never as HTML.
