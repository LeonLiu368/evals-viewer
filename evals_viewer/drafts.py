"""Experiments in open pull requests, shown on the site as drafts before they merge (`evals-viewer build --drafts`).

Only pull requests opened by the repo's owner, its organization's members or its collaborators count: adding someone
as a collaborator is how they're approved. Anyone else's pull request is still checked, but never shown.

Nothing from a pull request runs. Its experiment folders (and the task set each one names) are copied out of the
pull request's head commit with `git archive` and read as data by the build, which always runs main's code.
"""

from __future__ import annotations

import io
import json
import subprocess
import tarfile
import urllib.request
from pathlib import Path

import yaml

from evals_viewer.experiment import check, safe_id

APPROVED = {"OWNER", "MEMBER", "COLLABORATOR"}


def open_pulls(repo_slug: str, token: str | None) -> list[dict]:
    """Open pull requests, newest first (up to 100)."""
    req = urllib.request.Request(f"https://api.github.com/repos/{repo_slug}/pulls?state=open&per_page=100",
                                 headers={"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=30) as resp:
        pulls = json.loads(resp.read())
    return [p for p in pulls if isinstance(p, dict)] if isinstance(pulls, list) else []


def _git(repo: Path, *args: str, binary: bool = False):
    out = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, timeout=600, check=True)
    return out.stdout if binary else out.stdout.decode()


def _extract(repo: Path, ref: str, path: str, dest: Path) -> None:
    data = _git(repo, "archive", "--format=tar", ref, "--", path, binary=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        for member in tar.getmembers():  # only plain files and folders under `path`
            if not (member.isfile() or member.isdir()) or member.name.startswith("/") or ".." in member.name.split("/"):
                continue
            tar.extract(member, dest, filter="data")


def fetch_drafts(repo: Path, workdir: Path, repo_slug: str, token: str | None, log=print) -> list[dict]:
    """Copy the experiments in approved open pull requests into `workdir`. Returns
    [{"dir": experiment folder, "root": where its task set is, "pr": {...}}], skipping any that fail `check`."""
    repo, workdir = Path(repo), Path(workdir)
    try:
        pulls = open_pulls(repo_slug, token)
    except Exception as exc:  # offline or rate-limited: build without drafts
        log(f"drafts: couldn't list pull requests ({type(exc).__name__}); building without them")
        return []
    drafts = []
    for pull in pulls:
        number, who = pull.get("number"), (pull.get("user") or {}).get("login")
        if pull.get("author_association") not in APPROVED:
            log(f"drafts: skipping #{number} by {who}: not a collaborator")
            continue
        ref = f"refs/drafts/{number}"
        try:
            _git(repo, "fetch", "--quiet", "--no-tags", "origin", f"+refs/pull/{number}/head:{ref}")
            changed = _git(repo, "diff", "--name-only", f"HEAD...{ref}", "--", "experiments").split()
        except subprocess.SubprocessError as exc:
            log(f"drafts: skipping #{number}: {type(exc).__name__}")
            continue
        ids = sorted({p.split("/")[1] for p in changed if p.count("/") >= 2 and safe_id(p.split("/")[1])})
        pr = {"number": number, "url": pull.get("html_url"), "title": pull.get("title"), "author": who,
              "updated_at": pull.get("updated_at")}
        for eid in ids:
            root = workdir / f"pr{number}"
            try:
                meta = yaml.safe_load(_git(repo, "show", f"{ref}:experiments/{eid}/experiment.yaml"))
            except subprocess.SubprocessError:
                continue  # the pull request deletes it
            try:
                _extract(repo, ref, f"experiments/{eid}", root)
                shared = ((meta or {}).get("tasks") or {}).get("from") if isinstance(meta, dict) else None
                if shared and all(safe_id(part) for part in str(shared).split("/")) and not (root / shared).exists():
                    _extract(repo, ref, str(shared), root)
            except (subprocess.SubprocessError, tarfile.TarError, OSError) as exc:
                log(f"drafts: skipping {eid} in #{number}: {type(exc).__name__}")
                continue
            problems = check(root / "experiments" / eid, root)
            if problems:
                log(f"drafts: skipping {eid} in #{number}: {len(problems)} problems, e.g. {problems[0]}")
                continue
            drafts.append({"dir": root / "experiments" / eid, "root": root, "pr": pr})
            log(f"drafts: {eid} from #{number} by {who}")
    return drafts
