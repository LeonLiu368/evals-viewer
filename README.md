# evals-viewer

A static viewer for agent evals. Point it at your eval results and get a site with:

- **Experiments:** runs grouped so they rank side by side, with a leaderboard, pass@k, and a task × run grid you can search and filter (one square per attempt).
- **Tasks:** every task with its results, filterable by the facets you choose.
- **One task:** its files as the agent got them (instruction, PDFs drawn with pdf.js, solution, tests, environment) beside any trial: execution timeline, rewards, every agent step with its commands and output, artifacts and verifier logs.
- **Runs:** numbers, pass@k, a breakdown by each facet, every trial, and an optional report.

It reads [Harbor](https://github.com/laude-institute/harbor) job folders directly. Other task types plug in as categories; Harbor tasks are the first.

**Try it:** the [demo](https://leonliu368.github.io/evals-viewer/) shows made-up runs on twelve toy tasks.

**In use:** [ttune's results](https://leonliu368.github.io/ttune/): 400 benefits-eligibility Harbor tasks with their PDFs, five runs and every agent trajectory.

## Install

Python 3.11 or later, no dependencies:

```bash
pip install git+https://github.com/LeonLiu368/evals-viewer
```

## Use it with Harbor

```bash
# after: harbor run -p tasks/ -a terminus-2 -m openai/my-model -o jobs/run-1
evals-viewer add harbor --bundle results --jobs jobs/run-1 --tasks tasks/ \
  --run 20261215-my-model --experiment baseline --label "my model"
evals-viewer serve --bundle results                  # http://127.0.0.1:8000, rebuilds as results change
evals-viewer build --bundle results --out _site      # a static site for GitHub Pages
```

Each `add harbor` adds one run: every trial under the job folders, and the task folders they ran. Run it again with another `--run` for the next model or harness; runs with the same `--experiment` share a leaderboard. A task run several times gets several trials, and pass@k is worked out from them.

| Option | Meaning |
|---|---|
| `--jobs` | Job folders written by `harbor run -o` (any depth; every `result.json` of a trial is read) |
| `--tasks` | Task folders, or folders holding them, so the site can show each task's files |
| `--run`, `--experiment` | Ids: letters, digits, `.`, `_`, `-` |
| `--label`, `--note` | How the run is named and described in leaderboards |
| `--reward-key` | Which verifier reward decides pass or fail (default `reward`) |
| `--pass-at` | A reward at or above this passes (default 0.999); between it and 0 is partial |

`evals-viewer validate --bundle results` checks a bundle, and `evals-viewer demo --bundle demo` writes the demo.

## Use it with anything else

Write a bundle from your own harness with the Python API:

```python
from pathlib import Path
from evals_viewer.bundle import Bundle

b = Bundle("results", title="My evals")
b.set_facets([{"key": "split", "label": "Split"}, {"key": "tags", "label": "Tags", "multi": True}])
b.add_experiment("baseline", title="Baseline", description="…")
b.add_task("task-1", title="Fix the parser", facets={"split": "test", "tags": ["parsing"]},
           files_from=Path("tasks/task-1"),
           overview=[{"kind": "kv", "title": "Details", "items": [["difficulty", "hard"]]}])
b.add_run("run-1", experiment="baseline", model="my-model", note="first try")
b.add_trial("run-1", "task-1", reward=0.5, turns=6, seconds=310,
            detail={"steps": [{"source": "agent", "analysis": "…", "plan": "…", "calls": [{"name": "bash", "args": {"command": "ls"}}],
                               "output": ["file.txt"]}],
                    "panels": [{"kind": "table", "title": "Answer vs expected", "columns": ["Field", "Got", "Expected"],
                                "rows": [["total", {"text": "41", "status": "fail"}, "42"]]}]})
b.save()
```

[docs/bundle-format.md](docs/bundle-format.md) describes every file and field.

## Publish to GitHub Pages

In the repo that holds your results:

```yaml
- run: pip install git+https://github.com/LeonLiu368/evals-viewer
- run: evals-viewer build --bundle results --out _site
- uses: actions/upload-pages-artifact@v3
  with: { path: _site }
- uses: actions/deploy-pages@v4
```

One-time setting in that repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. With "Deploy from a branch", GitHub also publishes the repo's files on every push, and that deployment replaces the site.

The site is static: everything in the bundle is published, so keep private answers or data out of it.

## Design

Dark, with one colour per kind of thing, everywhere it appears: experiments violet, tasks teal, runs and models amber, trials pink. Results are green (pass), amber (partial), red (fail), blue (error) and slate (not run).

## Develop

```bash
python -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/pytest -q
.venv/bin/evals-viewer demo --bundle demo && .venv/bin/evals-viewer serve --bundle demo
```

Adding a task category: add it to `CATEGORIES` in `evals_viewer/bundle.py` and in `evals_viewer/static/app.js` (its label and trial tabs), and write an adapter like `evals_viewer/harbor.py`.

pdf.js 3.11.174 (Apache-2.0, Mozilla) is vendored in `evals_viewer/static/vendor/pdfjs`.
