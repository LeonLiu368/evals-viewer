"""The bundle format, the Harbor adapter, the site build and the server. No network."""

import gzip
import http.client
import json
import threading

import pytest

from evals_viewer.bundle import Bundle, BundleError, load, status_of, validate
from evals_viewer.demo import make_demo, make_job, make_tasks
from evals_viewer.harbor import add_harbor, split_message, steps_from_atif
from evals_viewer.site import build, pass_at_k


@pytest.fixture(scope="module")
def demo(tmp_path_factory):
    root = tmp_path_factory.mktemp("demo") / "bundle"
    make_demo(root)
    return root


def test_status_from_reward():
    assert status_of(1.0) == "pass" and status_of(0.4) == "partial" and status_of(0.0) == "fail"
    assert status_of(None) == "skipped" and status_of(1.0, error=True) == "error"
    assert status_of(0.8, pass_at=0.75) == "pass"


def test_bundle_writes_tasks_runs_and_trials(tmp_path):
    b = Bundle(tmp_path / "b", title="T")
    (tmp_path / "task").mkdir()
    (tmp_path / "task" / "instruction.md").write_text("# Do it\n")
    (tmp_path / "task" / "shared.txt").write_text("same\n")
    b.add_task("t1", files_from=tmp_path / "task", facets={"split": "test"})
    b.add_task("t2", files_from=tmp_path / "task")
    b.add_run("r1", experiment="e1", model="m")
    b.add_trial("r1", "t1", reward=1.0, detail={"steps": [{"source": "agent", "message": "hi"}]})
    b.add_trial("r1", "t2", trial_id="t2__a", reward=0.0)
    b.add_trial("r1", "t2", trial_id="t2__b", reward=0.5)
    b.save()
    data = load(tmp_path / "b")
    assert data["meta"]["title"] == "T" and set(data["tasks"]) == {"t1", "t2"}
    assert data["tasks"]["t1"]["default_file"] == "instruction.md"
    blobs = {f["blob"] for t in data["tasks"].values() for f in t["files"]}
    assert len(blobs) == 2  # identical files stored once
    assert [t["status"] for t in data["runs"]["r1"]["trials"]] == ["pass", "fail", "partial"]
    detail = json.loads(gzip.decompress((tmp_path / "b" / "runs" / "r1" / "trials" / "t1.json.gz").read_bytes()))
    assert detail["steps"][0]["message"] == "hi" and detail["status"] == "pass"
    assert validate(tmp_path / "b") == []


@pytest.mark.parametrize("bad", ["", "..", "a/b", ".hidden", "x..y", "a b", "-x"])
def test_ids_must_be_plain_names(tmp_path, bad):
    b = Bundle(tmp_path / "b")
    with pytest.raises(BundleError):
        b.add_task(bad)


def test_unknown_category_and_trial_before_run_are_refused(tmp_path):
    b = Bundle(tmp_path / "b")
    with pytest.raises(BundleError, match="unknown category"):
        b.add_task("t", category="nope")
    with pytest.raises(BundleError, match="add_run"):
        b.add_trial("r", "t", reward=1.0)


def test_validate_reports_broken_references(tmp_path):
    b = Bundle(tmp_path / "b")
    b.add_task("t1")
    b.add_run("r1", experiment="e")
    b.add_trial("r1", "missing-task", reward=1.0)
    b.save()
    assert any("unknown task" in p for p in validate(tmp_path / "b"))
    assert validate(tmp_path / "nothing") and "no bundle.json" in validate(tmp_path / "nothing")[0]


def test_agent_messages_split_into_analysis_and_plan():
    assert split_message('{"analysis": "a", "plan": "p", "task_complete": true}') == {"analysis": "a", "plan": "p", "done": True}
    assert split_message("Analysis: look\nmore\nPlan: do x") == {"analysis": "look\nmore", "plan": "do x"}
    assert split_message("just text") == {}


def test_atif_steps_keep_commands_output_and_tokens():
    steps = steps_from_atif({"steps": [{"step_id": 2, "source": "agent", "message": "Analysis: a\nPlan: b",
        "tool_calls": [{"function_name": "bash", "arguments": {"keystrokes": "ls\n"}}],
        "observation": {"results": [{"content": [{"type": "text", "text": "out"}]}]},
        "metrics": {"prompt_tokens": 10, "completion_tokens": 2}}]})
    s = steps[0]
    assert s["analysis"] == "a" and s["plan"] == "b" and s["calls"][0]["args"]["keystrokes"] == "ls\n"
    assert s["output"] == ["out"] and s["tokens"] == {"prompt_tokens": 10, "completion_tokens": 2}


def test_harbor_adapter_reads_job_and_task_folders(tmp_path):
    from datetime import datetime, timezone

    ids = make_tasks(tmp_path / "tasks")[:3]
    make_job(tmp_path / "job", tmp_path / "tasks", ids, model="m1", skill=0.5, attempts=2, seed=7,
             start=datetime(2026, 1, 1, tzinfo=timezone.utc))
    b = Bundle(tmp_path / "b")
    counts = add_harbor(b, jobs=[tmp_path / "job"], tasks=[tmp_path / "tasks"], run_id="r", experiment="e",
                        expected=ids + ["demo-11-cron-parse"])
    b.save()
    assert counts["trials"] == 6 and counts["tasks"] == 3 and not counts["missing_tasks"]
    data = load(tmp_path / "b")
    run = data["runs"]["r"]
    assert run["model"] == "m1" and run["agent"] == "terminus-2 2.0.0"
    assert sum(t["task"] == ids[0] for t in run["trials"]) == 2
    assert any(t["status"] == "skipped" and t["task"] == "demo-11-cron-parse" for t in run["trials"])
    task = data["tasks"][ids[0]]
    groups = {f["path"]: f["group"] for f in task["files"]}
    assert groups["instruction.md"] == "Prompt" and groups["tests/test.sh"] == "Verification"
    assert groups["solution/solve.sh"] == "Reference solution" and groups["task.toml"] == "Task metadata"
    assert task["facets"]["difficulty"] and task["overview"][0]["kind"] == "kv"
    trial = next(t for t in run["trials"] if t.get("detail"))
    detail = json.loads(gzip.decompress((tmp_path / "b" / "runs" / "r" / "trials" / f"{trial['id']}.json.gz").read_bytes()))
    assert detail["phases"][0]["label"] == "Environment setup" and detail["steps"][0]["source"] == "user"
    assert validate(tmp_path / "b") == []


def test_no_trials_is_an_error(tmp_path):
    (tmp_path / "empty").mkdir()
    with pytest.raises(BundleError, match="no Harbor trials"):
        add_harbor(Bundle(tmp_path / "b"), jobs=[tmp_path / "empty"], run_id="r", experiment="e")


def test_pass_at_k_is_unbiased():
    trials = [{"task": "a", "status": s} for s in ("pass", "fail", "fail")] + [{"task": "b", "status": s} for s in ("pass", "pass", "pass")]
    p = pass_at_k(trials)
    assert p["1"] == round((1 / 3 + 1) / 2, 4) and p["3"] == 1.0


def test_site_build_writes_every_page_the_frontend_reads(demo, tmp_path):
    out = tmp_path / "site"
    result = build(demo, out)
    assert result["tasks"] == 12 and result["runs"] == 3 and result["trials"] == 60
    for name in ("index.html", "app.js", "style.css", "vendor/pdfjs/pdf.min.js", "data/site.json", "data/experiments.json",
                 "data/tasks.json", "data/runs.json", ".nojekyll"):
        assert (out / name).is_file(), name
    site = json.loads((out / "data" / "site.json").read_text())
    assert site["counts"] == {"experiments": 2, "runs": 3, "tasks": 12, "trials": 60} and site["facets"][0]["key"] == "difficulty"
    exp = json.loads((out / "data" / "experiments" / "baseline.json").read_text())
    assert [b["label"] for b in exp["leaderboard"]][0] == "tuned model" and exp["attempts"] == 3
    assert len(exp["rows"]) == 12 and len(exp["rows"][0]["cells"]["20261201-base-k3"]) == 3
    run = json.loads((out / "data" / "runs" / "20261201-base-k3.json").read_text())
    assert set(run["pass_at_k"]) == {"1", "2", "3"} and run["breakdown"][0]["key"] == "difficulty" and len(run["trial_rows"]) == 36
    task = json.loads((out / "bundle" / "tasks" / "demo-00-csv-dedupe" / "task.json").read_text())
    assert all((out / "bundle" / "blobs" / f["blob"]).is_file() for f in task["files"])
    assert any((out / "bundle" / "runs" / "20261201-base-k3" / "trials").glob("*.json.gz"))


@pytest.fixture()
def server(demo):
    from evals_viewer.server import ViewerServer

    srv = ViewerServer(("127.0.0.1", 0), demo)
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


def test_server_serves_pages_data_and_bundle_files(server):
    assert get(server, "/")[0] == 200 and b"evals-viewer" in get(server, "/")[1]
    assert json.loads(get(server, "/data/site.json")[1])["counts"]["tasks"] == 12
    task = json.loads(get(server, "/bundle/tasks/demo-00-csv-dedupe/task.json")[1])
    blob = task["files"][0]["blob"]
    assert get(server, f"/bundle/blobs/{blob}")[0] == 200
    run = json.loads(get(server, "/data/runs/20261201-base-k3.json")[1])
    trial = run["trial_rows"][0]["id"]
    assert get(server, f"/bundle/runs/20261201-base-k3/trials/{trial}.json.gz")[0] == 200


@pytest.mark.parametrize("path", ["/../pyproject.toml", "/%2e%2e/x", "/bundle/bundle.json", "/bundle/runs/x/run.json",
                                  "/bundle/tasks/../bundle.json", "/bundle/blobs/..%2f..%2fx", "/data/../../etc/passwd"])
def test_server_refuses_paths_outside_what_it_serves(server, path):
    assert get(server, path)[0] == 404


def test_server_rebuilds_when_the_bundle_changes(demo, tmp_path):
    import shutil
    import time

    from evals_viewer.server import ViewerServer

    copy = tmp_path / "bundle"
    shutil.copytree(demo, copy)
    srv = ViewerServer(("127.0.0.1", 0), copy)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        assert json.loads(get(srv, "/data/site.json")[1])["counts"]["tasks"] == 12
        Bundle(copy).add_task("added-later", title="New")
        time.sleep(2.1)
        assert json.loads(get(srv, "/data/site.json")[1])["counts"]["tasks"] == 13
    finally:
        srv.shutdown()


def test_cli_help_renders():
    from evals_viewer.cli import main

    for args in (["--help"], ["add", "harbor", "--help"], ["build", "--help"], ["serve", "--help"]):
        with pytest.raises(SystemExit) as exc:
            main(args)
        assert exc.value.code == 0
