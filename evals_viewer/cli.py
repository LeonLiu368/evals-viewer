"""evals-viewer: publish and browse agent evals.

  evals-viewer new experiments/ID --type harbor --title "…"     start an experiment
  evals-viewer add results experiments/ID --file results.jsonl --run RUN
                                                               add a run from any harness, one trial per line
  evals-viewer add harbor experiments/ID --jobs JOB... --tasks DIR... --run RUN
                                                               add a Harbor run (and its tasks) to it
  evals-viewer check [experiments/ID ...]                      check experiments before a PR
  evals-viewer serve [--repo .]                                browse them locally
  evals-viewer build [--repo .] [--out _site] [--drafts]       write the static site
  evals-viewer demo experiments/demo                           a made-up experiment, to try it out
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from evals_viewer.experiment import TYPES, Experiment, ExperimentError, check, find


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evals-viewer", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    n = sub.add_parser("new", help="start an experiment folder with its experiment.yaml")
    n.add_argument("path", type=Path, help="experiments/<id>; the folder name is the experiment's id")
    n.add_argument("--type", choices=TYPES, default="generic")
    n.add_argument("--title", required=True)
    n.add_argument("--description", default=None)
    n.add_argument("--task-set", default=None, help="use task folders under this path (from the repo root) instead of ./tasks")

    add = sub.add_parser("add", help="add a run to an experiment")
    addsub = add.add_subparsers(dest="kind", required=True)
    h = addsub.add_parser("harbor", help="a Harbor run: its job folders, and the task folders it ran")
    h.add_argument("path", type=Path, help="the experiment folder (created if new)")
    h.add_argument("--jobs", type=Path, nargs="+", required=True, help="job folders written by `harbor run -o`")
    h.add_argument("--tasks", type=Path, nargs="*", default=[], help="task folders, or folders holding them")
    h.add_argument("--run", required=True, help="an id for the run, e.g. 2026-12-15-qwen3-4b")
    h.add_argument("--name", default=None, help="the run's name in tables (default: the model)")
    h.add_argument("--model", default=None, help="default: the model in Harbor's results")
    h.add_argument("--harness", default=None, help="default: the agent and version in Harbor's results")
    h.add_argument("--note", default=None)
    h.add_argument("--title", default=None, help="the experiment's title, if it's new")
    h.add_argument("--reward-key", default="reward", help="the verifier reward that decides pass or fail")
    h.add_argument("--pass-at", type=float, default=0.999, help="a reward at or above this passes (default 0.999)")

    r = addsub.add_parser("results", help="a run from any harness: a JSONL file, one trial per line (see docs/experiment-format.md)")
    r.add_argument("path", type=Path, help="the experiment folder (created if new)")
    r.add_argument("--file", type=Path, required=True, help='JSONL: {"task": "t1", "reward": 0.5, "output": "...", ...} per line')
    r.add_argument("--run", required=True)
    r.add_argument("--name", default=None)
    r.add_argument("--model", default=None)
    r.add_argument("--harness", default=None)
    r.add_argument("--date", default=None, help="YYYY-MM-DD")
    r.add_argument("--note", default=None)
    r.add_argument("--title", default=None, help="the experiment's title, if it's new")
    r.add_argument("--pass-at", type=float, default=0.999, help="a reward at or above this passes (default 0.999)")

    c = sub.add_parser("check", help="check experiments (default: all of them)")
    c.add_argument("paths", type=Path, nargs="*")
    c.add_argument("--repo", type=Path, default=Path("."))

    b = sub.add_parser("build", help="write the static site")
    b.add_argument("--repo", type=Path, default=Path("."), help="the repo holding experiments/ (and task-sets/)")
    b.add_argument("--out", type=Path, default=Path("_site"))
    b.add_argument("--no-links", action="store_true", help="skip looking up the PR behind each experiment")
    b.add_argument("--drafts", action="store_true",
                   help="also show experiments in open PRs by the owner or collaborators, marked as not merged "
                        "(needs GITHUB_REPOSITORY, and an `origin` remote on GitHub)")

    s = sub.add_parser("serve", help="browse the experiments locally; rebuilds as they change")
    s.add_argument("--repo", type=Path, default=Path("."))
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8000)

    d = sub.add_parser("demo", help="write a made-up Harbor experiment, to try the viewer")
    d.add_argument("path", type=Path)
    args = parser.parse_args(argv)

    try:
        if args.command == "new":
            if (args.path / "experiment.yaml").exists():
                raise ExperimentError(f"{args.path}/experiment.yaml already exists")
            exp = Experiment(args.path, type=args.type, title=args.title, description=args.description, task_set=args.task_set)
            exp.save()
            print(f"wrote {args.path}/experiment.yaml; add runs with `evals-viewer add harbor {args.path} …`")
            return 0
        if args.command == "add" and args.kind == "results":
            from evals_viewer.experiment import add_results

            exp = Experiment(args.path, title=args.title)
            counts = add_results(exp, args.file, args.run, pass_at=args.pass_at, name=args.name, model=args.model,
                                 harness=args.harness, date=args.date, note=args.note)
            exp.save()
            print(f"run {args.run}: {counts['trials']} trials; {counts['tasks_added']} new tasks")
            return 0
        if args.command == "add":
            from evals_viewer.harbor import add_harbor

            exp = Experiment(args.path, type="harbor", title=args.title)
            counts = add_harbor(exp, jobs=args.jobs, tasks=args.tasks, run_id=args.run, name=args.name, model=args.model,
                                harness=args.harness, note=args.note, reward_key=args.reward_key, pass_at=args.pass_at)
            exp.save()
            print(f"run {args.run}: {counts['trials']} trials; {counts['tasks']} task folders copied")
            if counts["missing_tasks"]:
                print(f"no task folder for {len(counts['missing_tasks'])} tasks (pass --tasks): {counts['missing_tasks'][:5]}")
            return 0
        if args.command == "check":
            paths = args.paths or find(args.repo / "experiments")
            if not paths:
                print(f"no experiments under {args.repo / 'experiments'}")
                return 1
            problems = [p for path in paths for p in check(path, args.repo)]
            for p in problems:
                print(p)
            print(f"{len(paths)} experiment{'s' if len(paths) != 1 else ''} checked: " + ("all good" if not problems else f"{len(problems)} problems"))
            return 0 if not problems else 1
        if args.command == "demo":
            from evals_viewer.demo import make_demo

            make_demo(args.path)
            print(f"wrote a made-up experiment to {args.path}")
            return 0
        if args.command == "build":
            from evals_viewer.site import build

            if not args.drafts:
                r = build(args.repo, args.out, links=not args.no_links)
            else:
                import os
                import tempfile

                from evals_viewer.drafts import fetch_drafts

                slug = os.environ.get("GITHUB_REPOSITORY")
                if not slug:
                    raise ExperimentError("--drafts needs GITHUB_REPOSITORY (owner/repo)")
                with tempfile.TemporaryDirectory() as tmp:
                    drafts = fetch_drafts(args.repo, Path(tmp), slug, os.environ.get("GITHUB_TOKEN"))
                    r = build(args.repo, args.out, links=not args.no_links, drafts=drafts)
                print(f"{len(drafts)} draft experiments from open pull requests")
            print(f"wrote {r['experiments']} experiments, {r['runs']} runs and {r['tasks']} tasks to {r['out']}")
            return 0
        from evals_viewer.server import ViewerServer

        server = ViewerServer((args.host, args.port), args.repo)
        print(f"evals-viewer on http://{args.host}:{server.server_address[1]}/")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return 0
    except ExperimentError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
