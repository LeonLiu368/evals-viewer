"""`evals-viewer serve`: the site for a folder of experiments, rebuilt whenever one changes.

For looking at results locally, or before opening a PR. It builds into a temporary folder and serves that.
"""

from __future__ import annotations

import mimetypes
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from evals_viewer.experiment import safe_id
from evals_viewer.site import STATIC, build

mimetypes.add_type("text/markdown", ".md")
mimetypes.add_type("application/gzip", ".gz")


def stamp(repo: Path, experiments_dir: Path) -> tuple:
    """Changes when anything the site depends on changes (not task file contents: restart for those)."""
    paths = [repo / "site.yaml", *experiments_dir.glob("*/experiment.yaml"), *experiments_dir.glob("*/runs/*/trials.jsonl")]
    return tuple(sorted((str(p), p.stat().st_mtime_ns) for p in paths if p.is_file()))


class ViewerServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, repo: Path, experiments_dir: Path | None = None):
        super().__init__(address, Handler)
        self.repo = repo.resolve()
        self.experiments_dir = (experiments_dir or self.repo / "experiments").resolve()
        self.site = Path(tempfile.mkdtemp(prefix="evals-viewer-")) / "site"
        self.lock = threading.Lock()
        self._stamp, self._checked = None, 0.0
        self.refresh(force=True)

    def refresh(self, force: bool = False) -> None:
        with self.lock:
            if not force and time.monotonic() - self._checked < 2:
                return
            self._checked = time.monotonic()
            current = stamp(self.repo, self.experiments_dir)
            if force or current != self._stamp:
                build(self.repo, self.site, experiments_dir=self.experiments_dir, links=False, repo_slug="")
                self._stamp = current


class Handler(BaseHTTPRequestHandler):
    server: ViewerServer

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} {fmt % args}")

    def _send(self, status: int, body: bytes, ctype: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path.startswith(("/data/", "/blobs/")):
            self.server.refresh()
        parts = [p for p in (path.lstrip("/") or "index.html").split("/") if p]
        if not parts or not all(safe_id(p) for p in parts):
            return self._send(404, b"not found", "text/plain")
        # The page itself comes straight from the package, so edits to it show up on reload.
        root = (STATIC if (STATIC / parts[0]).exists() else self.server.site).resolve()
        target = (root / "/".join(parts)).resolve()
        if not target.is_relative_to(root) or not target.is_file():
            return self._send(404, b"not found", "text/plain")
        return self._send(200, target.read_bytes(), mimetypes.guess_type(target.name)[0] or "application/octet-stream")
