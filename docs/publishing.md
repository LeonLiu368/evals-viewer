# Publishing an experiment

Every experiment on the site is a folder under `experiments/`, added by a pull request to this repo. When the pull request merges, the site rebuilds and the experiment's page says which pull request added it, with a link.

There are two ways to open that pull request: by hand from your own machine, or from a workflow in the repo where your evals run.

## By hand

### 1. Run your evals

With Harbor, each run writes a job folder:

```bash
harbor run -p tasks/ -a terminus-2 -m openai/my-model -o jobs/2026-12-15-my-model
```

### 2. Write the experiment

Clone this repo and install it:

```bash
git clone https://github.com/LeonLiu368/evals-viewer && cd evals-viewer
python -m venv .venv && . .venv/bin/activate && pip install -e .
git checkout -b add-csv-fixing
```

Start the experiment, then add each run:

```bash
evals-viewer new experiments/csv-fixing --title "Fixing CSV files" \
  --description "Twelve data-cleaning tasks. Does fine-tuning help, and does it still help without tools?"

evals-viewer add harbor experiments/csv-fixing \
  --jobs ~/work/jobs/2026-12-15-my-model --tasks ~/work/tasks \
  --run 2026-12-15-base --name "my-model" --note "base model"
```

`add harbor` reads every trial under `--jobs`, copies the task folders those trials ran from `--tasks`, and records the run. Run it again with a new `--run` for each model or setting you want to compare. Using an existing `--run` replaces that run.

| Option | Meaning |
|---|---|
| `--jobs` | Job folders written by `harbor run -o` (every trial under them is read) |
| `--tasks` | Task folders, or folders that hold them |
| `--run` | The run's id, e.g. `2026-12-15-base` |
| `--name`, `--note` | How the run is named and described in tables (the name defaults to the model) |
| `--model`, `--harness` | Default to what Harbor recorded |
| `--reward-key` | The verifier reward that decides pass or fail (default `reward`) |
| `--pass-at` | A reward at or above this passes (default 0.999); between 0 and this is partial |

Then open `experiments/csv-fixing/experiment.yaml` and fill in what the commands can't know: a description that tells a reader what's being compared, the `source` (where the tasks come from), and the task `fields` worth filtering by. [experiment-format.md](experiment-format.md) lists every field.

### 3. Check it and look at it

```bash
evals-viewer check experiments/csv-fixing
evals-viewer serve                                   # http://127.0.0.1:8000
```

`serve` rebuilds when an experiment changes, so you can edit the YAML and reload.

### 4. Open the pull request

```bash
git add experiments/csv-fixing
git commit -m "Add csv-fixing: base vs tuned on twelve CSV tasks"
git push -u origin add-csv-fixing
```

Open a pull request with one experiment in it. The **Check experiments** workflow runs `evals-viewer check` on it and builds the site; the built site is attached to the run as `site-preview` if you want to look before merging (unzip it and run `python -m http.server` inside). Once it merges, the site updates within a few minutes.

## From another repo's workflow

If your evals run in another repo, a workflow there can open the pull request for you.

**Once:** make a fine-grained personal access token at GitHub → Settings → Developer settings → Fine-grained tokens, with access to this repo only and these permissions: **Contents: read and write**, **Pull requests: read and write**. Save it in the other repo as an Actions secret named `EVALS_VIEWER_TOKEN` (Settings → Secrets and variables → Actions). Never paste it anywhere else.

Then add a workflow like this to the other repo:

```yaml
name: Publish to evals-viewer
on: workflow_dispatch
permissions:
  contents: read
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: LeonLiu368/evals-viewer
          token: ${{ secrets.EVALS_VIEWER_TOKEN }}
          path: evals-viewer
      - uses: actions/setup-python@v5
        with:
          python-version: "3.12"
      - run: pip install ./evals-viewer
      - name: Write the experiment
        run: |
          evals-viewer add harbor evals-viewer/experiments/csv-fixing \
            --jobs jobs/2026-12-15-my-model --tasks tasks --run 2026-12-15-base --name my-model
          evals-viewer check --repo evals-viewer
      - uses: peter-evans/create-pull-request@v7
        with:
          token: ${{ secrets.EVALS_VIEWER_TOKEN }}
          path: evals-viewer
          branch: experiment/csv-fixing
          title: "Add csv-fixing"
          commit-message: "Add csv-fixing"
          body: "Published from ${{ github.repository }}@${{ github.sha }}."
```

Run it from the Actions tab. Running it again updates the same pull request (same `branch`) until it merges; after that it opens a new one, and the experiment's page says which pull request last changed it.

If your harness isn't Harbor, write the experiment with the Python API instead of `add harbor` (see the end of [experiment-format.md](experiment-format.md)).

## Before you publish

- **Everything here is public.** Task files, trajectories, the agent's answers and the reports all go on the site. Leave out hidden test answers, training data, private documents and keys.
- **Keep it small.** GitHub refuses files over 100 MB and the whole repo gets cloned for every build. Trial details are gzipped; task files over 5 MB are listed but not shown. If several experiments run the same tasks, put them in `task-sets/` once (see [experiment-format.md](experiment-format.md#task-sets)).
- **One experiment per pull request**, so each experiment's page links to the pull request that explains it.
