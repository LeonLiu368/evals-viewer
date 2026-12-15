"""`evals-viewer serve`: the site, rebuilt whenever the bundle changes, for looking at results while they come in.

The pages and summaries are built into a temporary folder; /bundle/ is served straight from the bundle, so large
task files and trial details aren't copied.
"""

from __future__ import annotations

import mimetypes
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from evals_viewer.bundle import safe_id
from evals_viewer.site import build

mimetypes.add_type("text/markdown", ".md")
mimetypes.add_type("application/gzip", ".gz")


def stamp(bundle: Path) -> tuple:
    """Changes when anything the summaries depend on changes."""
    paths = [bundle / "bundle.json", *bundle.glob("runs/*/run.json"), *bundle.glob("runs/*/trials.jsonl"),
             *bundle.glob("tasks/*/task.json")]
    return tuple(sorted((str(p), p.stat().st_mtime_ns) for p in paths if p.is_file()))


class ViewerServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, bundle: Path):
        super().__init__(address, Handler)
        self.bundle = bundle.resolve()
        self.site = Path(tempfile.mkdtemp(prefix="evals-viewer-")) / "site"
        self.lock = threading.Lock()
        self._stamp, self._checked = None, 0.0
        self.refresh(force=True)

    def refresh(self, force: bool = False) -> None:
        with self.lock:
            if not force and time.monotonic() - self._checked < 2:
                return
            self._checked = time.monotonic()
            current = stamp(self.bundle)
            if force or current != self._stamp:
                build(self.bundle, self.site, copy_bundle=False)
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

    def _file(self, root: Path, rel: str) -> None:
        parts = [p for p in rel.split("/") if p]
        if not parts or not all(safe_id(p) for p in parts):
            return self._send(404, b"not found", "text/plain")
        target = (root / "/".join(parts)).resolve()
        if not target.is_relative_to(root.resolve()) or not target.is_file():
            return self._send(404, b"not found", "text/plain")
        return self._send(200, target.read_bytes(), mimetypes.guess_type(target.name)[0] or "application/octet-stream")

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path.startswith("/bundle/"):
            rel = path[len("/bundle/"):]
            parts = rel.split("/")
            allowed = parts[0] in ("tasks", "blobs") or (parts[0] == "runs" and len(parts) >= 3 and parts[2] in ("trials", "report.md"))
            return self._file(self.server.bundle, rel) if allowed else self._send(404, b"not found", "text/plain")
        if path.startswith("/data/"):
            self.server.refresh()
        return self._file(self.server.site, path.lstrip("/") or "index.html")
