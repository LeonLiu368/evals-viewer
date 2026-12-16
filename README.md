# evals-viewer

Agent eval results, one experiment per pull request, published as a site: **https://leonliu368.github.io/evals-viewer/**

An experiment is a set of tasks and the runs on them. For each one the site shows:

- **The experiment:** its runs ranked by mean reward, a pass@k chart with a line per model (runs of the same model, harness and settings count as attempts at the same tasks, and so do a task's seeds when the tasks have a `seed` field; pass@1 bars until a model has repeat attempts), and a task-by-run grid you can search and filter, with one square per attempt. "Models only" hides the oracle and nop columns and the tasks only they ran (on the Tasks page too).
- **Tasks:** every task across experiments, filterable by the details each experiment records (split, difficulty, tags, and so on).
- **One task:** its files as the agent got them (instructions, PDFs, solution, tests, environment) side by side with any trial, each in its own scrolling pane, stepping between trials with ‹ › (or a swipe). Drag the divider to resize the panes, or expand the trial to full width; the layout is remembered in your browser. Each trial shows the timeline, rewards, every agent step with its commands and output, the files it left, and the verifier's logs.
- **Runs:** a run's numbers, its results broken down by each task detail, every trial, and its report.

Tasks can be anything: a prompt and a reference answer, a folder of files, or a [Harbor](https://github.com/laude-institute/harbor) task. Results come from any harness as a JSONL file (one line per trial), or straight from Harbor's job folders.

## Publish an experiment

```bash
pip install git+https://github.com/LeonLiu368/evals-viewer
evals-viewer new experiments/arithmetic --title "Multi-step arithmetic"
evals-viewer add results experiments/arithmetic --file results.jsonl --run 2026-12-15-base --model org/my-model
#   or, for Harbor: evals-viewer add harbor experiments/ID --jobs jobs/run-1 --tasks tasks/ --run RUN
evals-viewer check
evals-viewer serve          # http://127.0.0.1:8000
```

Then open a pull request that adds `experiments/arithmetic/`. While it's open, the experiment shows on the site tagged with its pull request (for pull requests from the owner or a collaborator; the tag links to it); when it merges, it joins the main list. [docs/publishing.md](docs/publishing.md) walks through it, including how to have another repo's workflow open the pull request for you.

## The layout

```
experiments/<id>/experiment.yaml     the experiment: type, title, tasks, runs
experiments/<id>/tasks/<task>/       its task folders, if tasks have files
experiments/<id>/runs/<run>/         each run's trials
task-sets/<name>/<task>/             task folders shared by several experiments
site.yaml                            the site's title and links
```

[docs/experiment-format.md](docs/experiment-format.md) describes every file and field.

## How the site is built

The **Site** workflow runs `evals-viewer build --drafts` on every push to `main` and whenever a pull request with an experiment is opened, updated or closed. It reads every `experiments/*/experiment.yaml` on main, works out the numbers, looks up the pull request that added and last changed each experiment, and writes a static site to GitHub Pages. With `--drafts` it also reads the experiments in open pull requests from the owner and collaborators, and shows each tagged with its pull request. It always runs main's code: pull requests only supply data, and the page shows that data as text. Pull requests that touch `experiments/` or `task-sets/` run **Check experiments**, which runs `evals-viewer check` and builds a preview.

Pages must be set to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions). With "Deploy from a branch", GitHub publishes the repo's raw files over the site.

To use evals-viewer for a separate results repo, copy `.github/workflows/pages.yml` there and install evals-viewer with `pip install git+https://github.com/LeonLiu368/evals-viewer`.

## Develop

```bash
python -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/pytest -q
.venv/bin/evals-viewer demo /tmp/demo-repo/experiments/demo && .venv/bin/evals-viewer serve --repo /tmp/demo-repo
```

The page is plain JavaScript and CSS in `evals_viewer/static/`, with no build step; `serve` picks up edits on reload. pdf.js 3.11.174 (Apache-2.0, Mozilla) is vendored in `evals_viewer/static/vendor/pdfjs`.
