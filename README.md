# evals-viewer

Agent eval results, one experiment per pull request, published as a site: **https://leonliu368.github.io/evals-viewer/**

An experiment is a set of tasks and the runs on them. For each one the site shows:

- **The experiment:** its runs ranked by mean reward, pass@k when runs made several attempts, and a task-by-run grid you can search and filter, with one square per attempt.
- **Tasks:** every task across experiments, filterable by the details each experiment records (split, difficulty, tags, and so on).
- **One task:** its files as the agent got them (instructions, PDFs, solution, tests, environment) beside any trial: the timeline, rewards, every agent step with its commands and output, the files it left, and the verifier's logs.
- **Runs:** a run's numbers, its results broken down by each task detail, every trial, and its report.

[Harbor](https://github.com/laude-institute/harbor) tasks are the first type it knows. Others can be added (see [docs/experiment-format.md](docs/experiment-format.md#adding-a-type)).

## Publish an experiment

```bash
pip install git+https://github.com/LeonLiu368/evals-viewer
evals-viewer new experiments/csv-fixing --title "Fixing CSV files"
evals-viewer add harbor experiments/csv-fixing --jobs jobs/run-1 --tasks tasks/ --run 2026-12-15-base --name my-model
evals-viewer check
evals-viewer serve          # http://127.0.0.1:8000
```

Then open a pull request that adds `experiments/csv-fixing/`. [docs/publishing.md](docs/publishing.md) walks through it, including how to have another repo's workflow open the pull request for you.

## The layout

```
experiments/<id>/experiment.yaml     the experiment: type, title, tasks, runs
experiments/<id>/tasks/<task>/       its task folders
experiments/<id>/runs/<run>/         each run's trials
task-sets/<name>/<task>/             task folders shared by several experiments
site.yaml                            the site's title and links
```

[docs/experiment-format.md](docs/experiment-format.md) describes every file and field.

## How the site is built

On every push to `main`, the **Site** workflow runs `evals-viewer build`, which reads every `experiments/*/experiment.yaml`, works out the numbers, looks up the pull request that added and last changed each experiment, and writes a static site to GitHub Pages. Pull requests that touch `experiments/` or `task-sets/` run **Check experiments**, which runs `evals-viewer check` and builds a preview.

Pages must be set to deploy from GitHub Actions (Settings → Pages → Source: GitHub Actions). With "Deploy from a branch", GitHub publishes the repo's raw files over the site.

To use evals-viewer for a separate results repo, copy `.github/workflows/pages.yml` there and install evals-viewer with `pip install git+https://github.com/LeonLiu368/evals-viewer`.

## Develop

```bash
python -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/pytest -q
.venv/bin/evals-viewer demo /tmp/demo-repo/experiments/demo && .venv/bin/evals-viewer serve --repo /tmp/demo-repo
```

The page is plain JavaScript and CSS in `evals_viewer/static/`, with no build step; `serve` picks up edits on reload. pdf.js 3.11.174 (Apache-2.0, Mozilla) is vendored in `evals_viewer/static/vendor/pdfjs`.
