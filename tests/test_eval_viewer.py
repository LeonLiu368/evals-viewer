"""Experiments, the Harbor adapter, the site build and the server. No network."""

import gzip
import http.client
import json
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone

import pytest
import yaml

from evals_viewer.demo import make_demo, make_job, make_tasks
from evals_viewer.experiment import Experiment, ExperimentError, check, load, status_of
from evals_viewer.harbor import add_harbor, split_message, steps_from_atif
from evals_viewer.site import build, pass_at_k, provenance


@pytest.fixture(scope="module")
def repo(tmp_path_factory):
    root = tmp_path_factory.mktemp("repo")
    make_demo(root / "experiments" / "demo")
    return root


def small_task(path, text="# Do it\n"):
    path.mkdir(parents=True)
    (path / "instruction.md").write_text(text)
    (path / "task.toml").write_text('[metadata]\ndifficulty = "easy"\n')
    return path


def test_status_from_reward():
    assert status_of(1.0) == "pass" and status_of(0.4) == "partial" and status_of(0.0) == "fail"
    assert status_of(None) == "skipped" and status_of(1.0, error=True) == "error"
    assert status_of(0.8, pass_at=0.75) == "pass"


def test_experiment_writes_yaml_trials_and_details(tmp_path):
    exp = Experiment(tmp_path / "experiments" / "e1", title="First", description="What it tests.")
    exp.set_fields([{"key": "split", "name": "Split"}, {"key": "tags", "name": "Tags", "many": True}])
    exp.add_task("t1", folder=small_task(tmp_path / "src" / "t1"), title="Task one", fields={"split": "test", "tags": ["a", "b"]})
    exp.add_task("t2", folder=small_task(tmp_path / "src" / "t2"))
    exp.add_run("r1", name="model one", model="org/m1", date="2026-12-01", report="# Notes\n")
    exp.add_trial("r1", "t1", reward=1.0, detail={"steps": [{"source": "agent", "message": "hi"}]})
    exp.add_trial("r1", "t2", trial_id="t2__a", reward=0.0)
    exp.add_trial("r1", "t2", trial_id="t2__b", reward=0.5)
    exp.save()

    meta = yaml.safe_load((tmp_path / "experiments" / "e1" / "experiment.yaml").read_text())
    assert list(meta)[:4] == ["schema", "id", "type", "title"] and meta["id"] == "e1" and meta["type"] == "generic"
    assert [t["id"] for t in meta["tasks"]["list"]] == ["t1", "t2"] and meta["tasks"]["fields"][1]["many"] is True
    assert meta["runs"][0] == {"id": "r1", "name": "model one", "model": "org/m1", "date": "2026-12-01"}
    data = load(tmp_path / "experiments" / "e1")
    assert [t["status"] for t in data["runs"]["r1"]["trials"]] == ["pass", "fail", "partial"]
    assert (data["tasks"]["t1"]["folder"] / "instruction.md").is_file()
    detail = json.loads(gzip.decompress((tmp_path / "experiments/e1/runs/r1/trials/t1.json.gz").read_bytes()))
    assert detail["steps"][0]["message"] == "hi" and detail["status"] == "pass"
    assert (tmp_path / "experiments/e1/runs/r1/report.md").read_text() == "# Notes\n"
    assert check(tmp_path / "experiments" / "e1", tmp_path) == []

    again = Experiment(tmp_path / "experiments" / "e1")  # reopening keeps what's there
    assert again.meta["title"] == "First" and again.has_task("t2")


@pytest.mark.parametrize("bad", ["", "..", "a/b", ".hidden", "x..y", "a b", "-x"])
def test_ids_must_be_plain_names(tmp_path, bad):
    exp = Experiment(tmp_path / "e")
    with pytest.raises(ExperimentError):
        exp.add_task(bad)


def test_unknown_type_wrong_id_and_trial_before_run_are_refused(tmp_path):
    with pytest.raises(ExperimentError, match="type"):
        Experiment(tmp_path / "e", type="spreadsheet")
    (tmp_path / "f").mkdir()
    (tmp_path / "f" / "experiment.yaml").write_text("schema: 1\nid: not-f\ntype: harbor\ntitle: x\n")
    with pytest.raises(ExperimentError, match="folder name"):
        Experiment(tmp_path / "f")
    with pytest.raises(ExperimentError, match="add_run"):
        Experiment(tmp_path / "g").add_trial("r", "t", reward=1.0)


def test_check_reports_what_would_break_the_site(tmp_path):
    exp = Experiment(tmp_path / "experiments" / "e")
    exp.set_fields([{"key": "split", "name": "Split"}])
    exp.add_task("has-folder", folder=small_task(tmp_path / "src" / "has-folder"), fields={"split": "x", "colour": "red"})
    exp.add_task("no-folder")
    exp.add_task("summary-only", summary="Only the trajectory was kept.")
    exp.add_run("r")
    exp.add_trial("r", "unknown-task", reward=1.0)
    exp.save()
    problems = "\n".join(check(tmp_path / "experiments" / "e", tmp_path))
    assert "no-folder has no folder" in problems and "summary-only" not in problems
    assert "colour" in problems and "unknown-task" in problems


def test_tasks_can_come_from_a_shared_task_set(tmp_path):
    small_task(tmp_path / "task-sets" / "shared" / "t1")
    for eid in ("a", "b"):
        exp = Experiment(tmp_path / "experiments" / eid, title=eid, task_set="task-sets/shared")
        exp.add_task("t1", folder=tmp_path / "task-sets" / "shared" / "t1", copy=False)
        exp.add_run("r")
        exp.add_trial("r", "t1", reward=1.0)
        exp.save()
        assert check(tmp_path / "experiments" / eid, tmp_path) == []
    assert not (tmp_path / "experiments" / "a" / "tasks").exists()
    out = tmp_path / "site"
    assert build(tmp_path, out, links=False)["tasks"] == 2
    files = json.loads((out / "data/e/a/t/t1.json").read_text())["files"]
    assert {f["path"] for f in files} == {"instruction.md", "task.toml"}
    assert len(list((out / "blobs").iterdir())) == 2  # the same files, stored once for both experiments


def test_agent_messages_split_into_analysis_and_plan():
    assert split_message('{"analysis": "a", "plan": "p", "task_complete": true}') == {"analysis": "a", "plan": "p", "done": True}
    assert split_message("Analysis: look\nmore\nPlan: do x") == {"analysis": "look\nmore", "plan": "do x"}
    assert split_message("just text") == {}


def test_atif_steps_keep_commands_output_and_tokens():
    steps = steps_from_atif({"steps": [{
        "step_id": 2, "source": "agent", "timestamp": "2026-01-01T00:00:00Z", "message": '{"analysis": "a", "plan": "b"}',
        "tool_calls": [{"function_name": "bash", "arguments": {"keystrokes": "ls\n"}}],
        "observation": {"results": [{"content": [{"type": "text", "text": "out"}]}]},
        "metrics": {"prompt_tokens": 10, "completion_tokens": 2}}]})
    s = steps[0]
    assert s["analysis"] == "a" and s["plan"] == "b" and s["calls"][0]["args"]["keystrokes"] == "ls\n"
    assert s["output"] == ["out"] and s["tokens"] == {"prompt_tokens": 10, "completion_tokens": 2}


def test_atif_steps_merge_a_started_command_into_its_result():
    call = {"tool_call_id": "c1", "function_name": "shell", "arguments": {"command": "ls"}}
    steps = steps_from_atif({"steps": [
        {"step_id": 1, "source": "agent", "message": "Started", "tool_calls": [call], "extra": {"status": "in_progress"}},
        {"step_id": 2, "source": "agent", "message": "Executed", "tool_calls": [call],
         "observation": {"results": [{"source_call_id": "c1", "content": "a"}]}, "extra": {"status": "completed"}},
        {"step_id": 3, "source": "agent", "message": "Started, never finished", "extra": {"status": "in_progress"},
         "tool_calls": [{"tool_call_id": "c2", "function_name": "shell", "arguments": {"command": "sleep 9"}}]},
        {"step_id": 4, "source": "agent", "message": "Done"}]})
    assert [(s["id"], s["message"]) for s in steps] == [(1, "Executed"), (2, "Started, never finished"), (3, "Done")]
    assert steps[0]["output"] == ["a"]


def test_harbor_adapter_reads_job_and_task_folders(tmp_path):
    ids = make_tasks(tmp_path / "tasks")[:3]
    make_job(tmp_path / "job", tmp_path / "tasks", ids, model="m1", skill=0.5, attempts=2, seed=7,
             start=datetime(2026, 1, 1, tzinfo=timezone.utc))
    exp = Experiment(tmp_path / "experiments" / "e", title="E", type="harbor")
    counts = add_harbor(exp, jobs=[tmp_path / "job"], tasks=[tmp_path / "tasks"], run_id="r", expected=ids + ["never-ran"])
    exp.save()
    assert counts["trials"] == 6 and counts["tasks"] == 3 and counts["missing_tasks"] == ["never-ran"]
    data = load(tmp_path / "experiments" / "e")
    run = data["runs"]["r"]
    assert run["model"] == "m1" and run["harness"] == "terminus-2 2.0.0" and run["date"] == "2026-01-01"
    assert sum(t["task"] == ids[0] for t in run["trials"]) == 2
    assert any(t["status"] == "skipped" and t["task"] == "never-ran" for t in run["trials"])
    task = data["tasks"][ids[0]]
    assert task["fields"]["difficulty"] and (task["folder"] / "task.toml").is_file()
    trial = next(t for t in run["trials"] if t.get("detail"))
    detail = json.loads(gzip.decompress((tmp_path / f"experiments/e/runs/r/trials/{trial['id']}.json.gz").read_bytes()))
    assert detail["phases"][0]["label"] == "Environment setup" and detail["steps"][0]["source"] == "user"
    problems = check(tmp_path / "experiments" / "e", tmp_path)
    assert len(problems) == 1 and "task never-ran has no folder" in problems[0]


def test_no_trials_is_an_error(tmp_path):
    (tmp_path / "empty").mkdir()
    with pytest.raises(ExperimentError, match="no Harbor trials"):
        add_harbor(Experiment(tmp_path / "e"), jobs=[tmp_path / "empty"], run_id="r")


def test_pass_at_k_is_unbiased():
    trials = [{"task": "a", "status": s} for s in ("pass", "fail", "fail")] + [{"task": "b", "status": s} for s in ("pass", "pass", "pass")]
    p = pass_at_k(trials)
    assert p["1"] == round((1 / 3 + 1) / 2, 4) and p["3"] == 1.0


def test_site_build_writes_every_page_the_frontend_reads(repo, tmp_path):
    out = tmp_path / "site"
    result = build(repo, out, links=False)
    assert result["experiments"] == 1 and result["tasks"] == 12 and result["runs"] == 3
    for name in ("index.html", "app.js", "style.css", "vendor/pdfjs/pdf.min.js", "data/site.json", "data/experiments.json",
                 "data/tasks.json", "data/runs.json", "data/e/demo.json", ".nojekyll"):
        assert (out / name).is_file(), name
    site = json.loads((out / "data/site.json").read_text())
    assert site["counts"] == {"experiments": 1, "runs": 3, "tasks": 12, "trials": 60}
    assert site["experiments"][0]["fields"][0]["key"] == "difficulty"
    exp = json.loads((out / "data/e/demo.json").read_text())
    assert exp["leaderboard"][0]["name"] == "tuned model" and exp["attempts"] == 3
    assert len(exp["rows"]) == 12 and len(exp["rows"][0]["cells"]["base-k3"]) == 3
    run = json.loads((out / "data/e/demo/r/base-k3.json").read_text())
    assert set(run["pass_at_k"]) == {"1", "2", "3"} and run["by_field"][0]["key"] == "difficulty" and len(run["trial_rows"]) == 36
    task = json.loads((out / "data/e/demo/t/demo-00-csv-dedupe.json").read_text())
    assert all((out / "blobs" / f["blob"]).is_file() for f in task["files"])
    assert {f["group"] for f in task["files"]} >= {"Prompt", "Verification", "Reference solution"}
    assert any((out / "data/e/demo/r/base-k3/trials").glob("*.json.gz"))


def test_provenance_comes_from_git_and_goes_without_github(tmp_path, monkeypatch):
    import evals_viewer.site as site

    def git(*args):
        subprocess.run(["git", "-C", str(tmp_path), *args], check=True, capture_output=True,
                       env={"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "t",
                            "GIT_COMMITTER_EMAIL": "t@example.com", "PATH": "/usr/bin:/bin"})

    git("init", "-q")
    make_demo(tmp_path / "experiments" / "demo")
    git("add", ".")
    git("commit", "-qm", "add demo")
    offline = provenance(tmp_path, tmp_path / "experiments" / "demo", None, None)
    assert set(offline) == {"added"} and "pr" not in offline["added"] and "commit_url" not in offline["added"]

    monkeypatch.setattr(site, "_pull", lambda slug, sha, token: {"number": 7, "url": f"https://github.com/{slug}/pull/7", "author": "me"})
    linked = provenance(tmp_path, tmp_path / "experiments" / "demo", "o/r", None)
    assert linked["added"]["pr"]["number"] == 7 and linked["added"]["commit_url"].startswith("https://github.com/o/r/commit/")
    monkeypatch.setattr(site, "_pull", lambda slug, sha, token: None)  # what an offline or rate-limited lookup returns
    assert "pr" not in provenance(tmp_path, tmp_path / "experiments" / "demo", "o/r", None)["added"]


@pytest.fixture()
def server(repo):
    from evals_viewer.server import ViewerServer

    srv = ViewerServer(("127.0.0.1", 0), repo)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield srv
    srv.shutdown()


def get(srv, path):
    conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=20)
    conn.request("GET", path)
    resp = conn.getresponse()
    body = resp.read()
    conn.close()
    return resp.status, body


def test_server_serves_the_page_data_and_files(server):
    assert get(server, "/")[0] == 200 and b"app.js" in get(server, "/")[1]
    assert get(server, "/style.css")[0] == 200
    assert json.loads(get(server, "/data/site.json")[1])["counts"]["tasks"] == 12
    task = json.loads(get(server, "/data/e/demo/t/demo-00-csv-dedupe.json")[1])
    assert get(server, "/blobs/" + task["files"][0]["blob"])[0] == 200
    run = json.loads(get(server, "/data/e/demo/r/base-k3.json")[1])
    trial = next(t["id"] for t in run["trial_rows"] if t.get("detail"))
    assert get(server, f"/data/e/demo/r/base-k3/trials/{trial}.json.gz")[0] == 200


@pytest.mark.parametrize("path", ["/../pyproject.toml", "/%2e%2e/x", "/data/../../etc/passwd", "/blobs/..%2f..%2fx",
                                  "/experiments/demo/experiment.yaml", "/data/%2e%2e/%2e%2e/x"])
def test_server_refuses_paths_outside_what_it_serves(server, path):
    assert get(server, path)[0] == 404


def test_server_rebuilds_when_an_experiment_changes(repo, tmp_path):
    from evals_viewer.server import ViewerServer

    copy = tmp_path / "repo"
    shutil.copytree(repo, copy)
    srv = ViewerServer(("127.0.0.1", 0), copy)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        assert json.loads(get(srv, "/data/site.json")[1])["counts"]["tasks"] == 12
        time.sleep(0.05)
        exp = Experiment(copy / "experiments" / "demo")
        exp.add_task("added-later", title="New")
        exp.save()
        time.sleep(2.1)
        assert json.loads(get(srv, "/data/site.json")[1])["counts"]["tasks"] == 13
    finally:
        srv.shutdown()


def test_cli_new_check_and_help(tmp_path, capsys):
    from evals_viewer.cli import main

    assert main(["new", str(tmp_path / "experiments" / "x"), "--title", "X"]) == 0
    assert main(["new", str(tmp_path / "experiments" / "x"), "--title", "X"]) == 2  # won't overwrite
    assert main(["check", "--repo", str(tmp_path)]) == 1  # no tasks or runs yet
    assert "tasks.list is empty" in capsys.readouterr().out
    for args in (["--help"], ["add", "harbor", "--help"], ["check", "--help"], ["build", "--help"], ["serve", "--help"]):
        with pytest.raises(SystemExit) as exc:
            main(args)
        assert exc.value.code == 0


def test_generic_tasks_can_be_just_a_prompt_and_results_a_jsonl(tmp_path):
    lines = [{"task": "q1", "prompt": "What is **2+2**?", "reference": "4", "reward": 1.0, "output": "4", "seconds": 1.5},
             {"task": "q2", "prompt": "Name a prime over 10.", "reward": 0.0, "output": "9", "note": "not prime",
              "steps": [{"source": "user", "message": "Name a prime over 10."}, {"source": "agent", "message": "9"}]},
             {"task": "q2", "reward": 1.0, "output": "11"}]
    (tmp_path / "results.jsonl").write_text("".join(json.dumps(x) + "\n" for x in lines))
    from evals_viewer.cli import main

    exp_dir = tmp_path / "experiments" / "arith"
    assert main(["add", "results", str(exp_dir), "--file", str(tmp_path / "results.jsonl"), "--run", "r1",
                 "--model", "m", "--title", "Arithmetic"]) == 0
    assert check(exp_dir, tmp_path) == []
    data = load(exp_dir)
    assert data["meta"]["type"] == "generic" and data["tasks"]["q1"]["prompt"].startswith("What is")
    assert [t["id"] for t in data["runs"]["r1"]["trials"]] == ["q1", "q2", "q2__2"]
    detail = json.loads(gzip.decompress((exp_dir / "runs/r1/trials/q2.json.gz").read_bytes()))
    assert detail["panels"][0] == {"kind": "text", "title": "Output", "text": "9"} and len(detail["steps"]) == 2
    out = tmp_path / "site"
    build(tmp_path, out, links=False)
    task = json.loads((out / "data/e/arith/t/q1.json").read_text())
    assert task["files"] == [] and task["reference"] == "4"
    (tmp_path / "bad.jsonl").write_text('{"reward": 1}\n')
    with pytest.raises(ExperimentError, match="task"):
        from evals_viewer.experiment import add_results
        add_results(Experiment(tmp_path / "experiments" / "x"), tmp_path / "bad.jsonl", "r")


def test_files_a_browser_would_run_are_stored_as_text(tmp_path):
    from evals_viewer.site import Blobs

    (tmp_path / "page.html").write_text("<script>alert(1)</script>")
    (tmp_path / "pic.svg").write_text("<svg onload='x()'/>")
    blobs = Blobs(tmp_path / "out")
    assert blobs.put(tmp_path / "page.html").endswith(".html.txt") and blobs.put(tmp_path / "pic.svg").endswith(".svg.txt")


def test_drafts_come_from_approved_open_pull_requests_only(tmp_path, monkeypatch):
    import evals_viewer.drafts as drafts

    env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "t",
           "GIT_COMMITTER_EMAIL": "t@example.com", "PATH": "/usr/bin:/bin", "HOME": str(tmp_path)}

    def git(where, *args):
        return subprocess.run(["git", "-C", str(where), *args], check=True, capture_output=True, text=True, env=env).stdout

    origin, work = tmp_path / "origin.git", tmp_path / "work"
    git(tmp_path, "init", "-q", "--bare", "-b", "main", str(origin))
    git(tmp_path, "clone", "-q", str(origin), str(work))
    make_demo(work / "experiments" / "demo")
    git(work, "add", ".")
    git(work, "commit", "-qm", "demo")
    git(work, "push", "-q", "origin", "HEAD:main")
    for n, eid in ((1, "from-a-collaborator"), (2, "from-a-stranger")):
        git(work, "checkout", "-q", "-b", f"b{n}", "main")
        exp = Experiment(work / "experiments" / eid, title=eid)
        exp.add_task("t", prompt="Say hi.")
        exp.add_run("r")
        exp.add_trial("r", "t", reward=1.0)
        exp.save()
        git(work, "add", ".")
        git(work, "commit", "-qm", eid)
        git(work, "push", "-q", "origin", f"HEAD:refs/pull/{n}/head")
    git(work, "checkout", "-q", "main")
    pulls = [{"number": 1, "author_association": "COLLABORATOR", "user": {"login": "friend"}, "html_url": "https://github.com/o/r/pull/1"},
             {"number": 2, "author_association": "NONE", "user": {"login": "stranger"}, "html_url": "https://github.com/o/r/pull/2"}]
    monkeypatch.setattr(drafts, "open_pulls", lambda slug, token: pulls)
    found = drafts.fetch_drafts(work, tmp_path / "drafts", "o/r", None, log=lambda *_: None)
    assert [d["dir"].name for d in found] == ["from-a-collaborator"] and found[0]["pr"]["author"] == "friend"
    out = tmp_path / "site"
    assert build(work, out, links=False, drafts=found)["experiments"] == 2
    exps = {e["id"]: e for e in json.loads((out / "data/experiments.json").read_text())}
    assert exps["from-a-collaborator"]["draft"] and exps["from-a-collaborator"]["origin"]["draft"]["number"] == 1
    assert not exps["demo"]["draft"]

    monkeypatch.setattr(drafts, "open_pulls", lambda slug, token: (_ for _ in ()).throw(OSError("offline")))
    assert drafts.fetch_drafts(work, tmp_path / "d2", "o/r", None, log=lambda *_: None) == []


def test_trials_remember_the_task_version_they_ran_on(tmp_path):
    root = tmp_path / "repo"
    exp = Experiment(root / "experiments" / "v", type="generic", title="Versions")
    exp.add_task("t1", prompt="Do it.", version="1")
    exp.add_run("old", model="openai/gpt-x")
    exp.add_trial("old", "t1", reward=1.0)
    exp.add_task("t1", prompt="Do it, properly.", version=2)
    exp.add_run("new", model="qwen/qwen3-4b")
    exp.add_trial("new", "t1", reward=0.0)
    exp.add_trial("new", "t1", trial_id="t1__pinned", reward=0.5, task_version="1")
    exp.save()
    assert check(root / "experiments" / "v") == []
    data = load(root / "experiments" / "v")
    assert data["tasks"]["t1"]["version"] == "2"
    assert [t["task_version"] for t in data["runs"]["old"]["trials"]] == ["1"]
    assert sorted(t["task_version"] for t in data["runs"]["new"]["trials"]) == ["1", "2"]
    build(root, tmp_path / "site", links=False)
    row = json.loads((tmp_path / "site/data/e/v.json").read_text())["rows"][0]
    assert row["version"] == "2" and row["cells"]["old"][0]["task_version"] == "1"
    assert json.loads((tmp_path / "site/data/e/v/t/t1.json").read_text())["version"] == "2"


def test_oracle_and_nop_are_baselines_never_best(tmp_path):
    root = tmp_path / "repo"
    exp = Experiment(root / "experiments" / "b", type="generic", title="Baselines")
    exp.add_task("t1", prompt="Do it.")
    for run_id, name, harness, reward in (("oracle", None, None, 1.0), ("noop", "noop", None, 0.0),
                                          ("run-a", "Oracle (scripted)", "oracle 1.0.0", 1.0),
                                          ("run-b", "No-op agent", "nop 1.0.0", 0.0), ("m", "qwen/qwen3-4b", None, 0.5)):
        exp.add_run(run_id, name=name, harness=harness)
        exp.add_trial(run_id, "t1", reward=reward)
    exp.save()
    build(root, tmp_path / "site", links=False)
    x = json.loads((tmp_path / "site/data/e/b.json").read_text())
    assert {b["id"]: b.get("baseline") for b in x["leaderboard"]} == {
        "oracle": "oracle", "noop": "nop", "run-a": "oracle", "run-b": "nop", "m": None}
    names = {b["id"]: b["name"] for b in x["leaderboard"]}
    assert names["noop"] == "nop" and names["run-a"] == "oracle" and names["run-b"] == "nop"
    assert x["best"] == "qwen/qwen3-4b" and x["best_reward"] == 0.5
