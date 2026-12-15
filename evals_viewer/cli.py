"""evals-viewer: look at agent evals.

  evals-viewer add harbor --bundle B --jobs JOB... --tasks TASKS... --run ID --experiment EXP
  evals-viewer build --bundle B [--out _site]
  evals-viewer serve --bundle B [--port 8000]
  evals-viewer validate --bundle B
  evals-viewer demo --bundle B        a small made-up bundle, to try the viewer
"""

from __future__ import annotations

import argparse
import ipaddress
import sys
from pathlib import Path

from evals_viewer.bundle import Bundle, BundleError, validate


def _loopback(host: str) -> bool:
    try:
        return host == "localhost" or ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="evals-viewer", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    add = sub.add_parser("add", help="add results to a bundle")
    addsub = add.add_subparsers(dest="kind", required=True)
    h = addsub.add_parser("harbor", help="a Harbor run: its job folders and the task folders it ran")
    h.add_argument("--bundle", type=Path, required=True, help="the bundle folder (created if new)")
    h.add_argument("--jobs", type=Path, nargs="+", required=True, help="job folders written by `harbor run -o`")
    h.add_argument("--tasks", type=Path, nargs="*", default=[], help="task folders, or folders holding them")
    h.add_argument("--run", required=True, help="an id for this run, e.g. 20261215-qwen3-4b")
    h.add_argument("--experiment", required=True, help="the experiment it belongs to; runs in one are ranked together")
    h.add_argument("--experiment-title", default=None)
    h.add_argument("--label", default=None, help="how the run is named in leaderboards (default: the model)")
    h.add_argument("--model", default=None, help="default: the model in Harbor's results")
    h.add_argument("--note", default=None)
    h.add_argument("--title", default=None, help="the bundle's title")
    h.add_argument("--reward-key", default="reward", help="the verifier reward that decides pass/fail")
    h.add_argument("--pass-at", type=float, default=0.999, help="a reward at or above this passes (default 0.999)")
    h.add_argument("--keep-tasks", action="store_true", help="don't re-read tasks already in the bundle")

    for name, text in (("build", "write the static site"), ("serve", "serve the site locally, rebuilding as the bundle changes"),
                       ("validate", "check a bundle"), ("demo", "write a small made-up bundle to try the viewer")):
        p = sub.add_parser(name, help=text)
        p.add_argument("--bundle", type=Path, required=True)
        if name == "build":
            p.add_argument("--out", type=Path, default=Path("_site"))
        if name == "serve":
            p.add_argument("--host", default="127.0.0.1")
            p.add_argument("--port", type=int, default=8000)
    args = parser.parse_args(argv)

    try:
        if args.command == "add":
            from evals_viewer.harbor import add_harbor

            bundle = Bundle(args.bundle, title=args.title)
            if args.experiment_title:
                bundle.add_experiment(args.experiment, title=args.experiment_title)
            counts = add_harbor(bundle, jobs=args.jobs, tasks=args.tasks, run_id=args.run, experiment=args.experiment,
                                label=args.label, model=args.model, note=args.note, reward_key=args.reward_key,
                                pass_at=args.pass_at, refresh_tasks=not args.keep_tasks)
            bundle.save()
            print(f"run {args.run}: {counts['trials']} trials, {counts['tasks']} task folders read")
            if counts["missing_tasks"]:
                print(f"no task folder for {len(counts['missing_tasks'])} tasks (pass --tasks): {counts['missing_tasks'][:5]}")
            return 0
        if args.command == "validate":
            problems = validate(args.bundle)
            for p in problems:
                print(p)
            print("bundle ok" if not problems else f"{len(problems)} problems")
            return 0 if not problems else 1
        if args.command == "demo":
            from evals_viewer.demo import make_demo

            make_demo(args.bundle)
            print(f"demo bundle written to {args.bundle}")
            return 0
        if args.command == "build":
            from evals_viewer.site import build

            result = build(args.bundle, args.out)
            print(f"wrote {result['tasks']} tasks, {result['runs']} runs and {result['trials']} trials to {result['out']}")
            return 0
        from evals_viewer.server import ViewerServer

        if not _loopback(args.host):
            print(f"note: serving on {args.host}: anyone who can reach it can read the bundle", file=sys.stderr)
        server = ViewerServer((args.host, args.port), args.bundle)
        print(f"evals-viewer on http://{args.host}:{server.server_address[1]}/ (bundle {args.bundle})")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return 0
    except BundleError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
