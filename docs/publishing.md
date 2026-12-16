# Publishing an experiment

Every experiment on the site is a folder under `experiments/`, added by a pull request to this repo.

- **While the pull request is open,** its experiments appear on the site tagged with the pull request (e.g. "PR #7", linking to it), if you're the repo's owner or a collaborator. Anyone else's pull request is checked but not shown.
- **When it merges,** the experiment moves into the main list, and its page links to the pull request that added it.

To approve someone, add them as a collaborator: Settings → Collaborators → Add people. Their GitHub account is their identity; there's nothing else to sign up for.

There are two ways to open the pull request: by hand from your own machine, or from a workflow in the repo where your evals run.

## By hand

### 1. Install evals-viewer and start a branch

```bash
git clone https://github.com/LeonLiu368/evals-viewer && cd evals-viewer
python -m venv .venv && . .venv/bin/activate && pip install -e .
git checkout -b add-arithmetic
```

### 2. Write the experiment

Start it:

```bash
evals-viewer new experiments/arithmetic --title "Multi-step arithmetic" \
  --description "200 word problems. Does a step-by-step prompt help a small model?"
```

Then add one run for each model or setting you want to compare. How depends on what your harness writes.

**Any harness:** write one JSON line per trial, with the task's id and whatever else you have, and add the file:

```json
{"task": "q1", "prompt": "What is 17 + 25 + 8?", "reference": "50", "reward": 1.0, "output": "50"}
{"task": "q2", "prompt": "Name a prime over 10.", "reward": 0.0, "output": "9", "note": "not prime"}
```

```bash
evals-viewer add results experiments/arithmetic --file results.jsonl \
  --run 2026-12-15-base --model org/my-model --note "plain prompt"
```

Tasks that aren't in the experiment yet are added, with the `prompt` and `reference` from their first line. A line can also carry the whole transcript (`steps`), files the model produced (`artifacts`), grader output (`logs`) and extra tables (`panels`). [experiment-format.md](experiment-format.md#results-files) lists every field. If your tasks are folders of files, put them in `experiments/arithmetic/tasks/<task id>/`.

**Harbor:** each `harbor run -o` writes a job folder. Add it, with the task folders it ran:

```bash
evals-viewer new experiments/csv-fixing --type harbor --title "Fixing CSV files"
evals-viewer add harbor experiments/csv-fixing \
  --jobs ~/work/jobs/2026-12-15-my-model --tasks ~/work/tasks \
  --run 2026-12-15-base --name "my-model" --note "base model"
```

| Option | Meaning |
|---|---|
| `--run` | The run's id, e.g. `2026-12-15-base`. Adding a run with an id that's already there replaces it |
| `--name`, `--note` | How the run is named and described in tables (the name defaults to the model) |
| `--model`, `--harness` | What ran it (Harbor fills these in from its results) |
| `--pass-at` | A reward at or above this passes (default 0.999); between 0 and this is partial |
| `--jobs`, `--tasks` | Harbor only: job folders written by `harbor run -o`, and the task folders (or folders holding them) |
| `--reward-key` | Harbor only: the verifier reward that decides pass or fail (default `reward`) |

**Python:** `evals_viewer.experiment.Experiment` writes everything directly ([example](experiment-format.md#writing-one-from-python)).

Last, open `experiments/<id>/experiment.yaml` and fill in what the commands can't know: a description that tells a reader what's being compared, the `source` (where the tasks come from), and the task `fields` worth filtering by.

### 3. Check it and look at it

```bash
evals-viewer check experiments/arithmetic
evals-viewer serve                                   # http://127.0.0.1:8000
```

`serve` rebuilds when an experiment changes, so you can edit the YAML and reload.

### 4. Open the pull request

```bash
git add experiments/arithmetic
git commit -m "Add arithmetic: plain vs step-by-step prompts"
git push -u origin add-arithmetic
```

Then open a pull request with one experiment in it. The **Check experiments** workflow runs `evals-viewer check`, builds the site as a preview (attached to the run as `site-preview`), and starts a rebuild of the public site. A few minutes later the experiment is on the site, tagged with the pull request. Pushing more commits updates it there. Once the pull request merges, it moves to the main list.

## From another repo's workflow

If your evals run in another repo, a workflow there can open the pull request for you.

**Once:** make a fine-grained personal access token at GitHub → Settings → Developer settings → Fine-grained tokens. Give it access to this repo only, with **Contents: read and write** and **Pull requests: read and write**. Save it in the other repo as an Actions secret named `EVALS_VIEWER_TOKEN` (Settings → Secrets and variables → Actions). The pull requests it opens are under your account, so they show on the site too.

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
          evals-viewer add results evals-viewer/experiments/arithmetic --file results.jsonl \
            --run 2026-12-15-base --model org/my-model
          evals-viewer check --repo evals-viewer
      - uses: peter-evans/create-pull-request@v7
        with:
          token: ${{ secrets.EVALS_VIEWER_TOKEN }}
          path: evals-viewer
          branch: experiment/arithmetic
          title: "Add arithmetic"
          commit-message: "Add arithmetic"
          body: "Published from ${{ github.repository }}@${{ github.sha }}."
```

Run it from the Actions tab. Running it again updates the same pull request (same `branch`) until it merges; after that it opens a new one, and the experiment's page says which pull request last changed it. [ttune's publish workflow](https://github.com/LeonLiu368/ttune/blob/main/.github/workflows/publish.yml) is a working example.

## Before you publish

- **Everything here is public,** including unmerged pull requests. Task files, prompts, reference answers, transcripts and reports all go on the site, and the repo is public too. Leave out hidden test answers, training data, private documents and keys.
- **Keep it small.** GitHub refuses files over 100 MB, and the whole repo is cloned for every build. Trial details are gzipped; task files over 5 MB are listed but not shown. If several experiments use the same task folders, put them in `task-sets/` once ([how](experiment-format.md#task-sets)).
- **One experiment per pull request,** so each experiment's page links to the pull request that explains it.
