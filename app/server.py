"""Local HTTP bridge between the UI and the engine (127.0.0.1 only, token protected)."""
from __future__ import annotations

import json
import mimetypes
import os
import secrets
import shutil
import sys
import threading
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse, parse_qs

from . import engine
from .library import Library, DATA, base_dir

VERSION = "1.0.0"


def ui_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS) / "ui"
    return base_dir() / "ui"


class App:
    def __init__(self):
        self.token = secrets.token_urlsafe(24)
        self.lib = Library()
        self.window = None  # set by main when running inside pywebview
        self.jobs: dict[str, dict] = {}
        (DATA / "Fonts").mkdir(parents=True, exist_ok=True)
        lib_fonts = str(DATA / "Fonts")
        if lib_fonts not in self.lib.state["folders"]:
            self.lib.state["folders"].insert(0, lib_fonts)
            self.lib.save()

    # ------------------------------------------------------------ dialogs
    def _dialog(self, kind, **kw):
        if not self.window:
            return None
        import webview
        t = {"folder": webview.FOLDER_DIALOG, "open": webview.OPEN_DIALOG}[kind]
        return self.window.create_file_dialog(t, **kw)

    # ------------------------------------------------------------ api
    def api(self, method: str, a: dict):
        lib = self.lib
        if method == "boot":
            return {"version": VERSION, "state": lib.state, "native": bool(self.window),
                    "profiles": engine.PROFILES, "dataDir": str(DATA), "defaultOut": default_outdir()}
        if method == "families":
            return {"families": lib.families(), "scan": lib.scan, "folders": lib.state["folders"],
                    "collections": lib.state["collections"]}
        if method == "scan_status":
            return lib.scan
        if method == "rescan":
            lib.rescan()
            return True
        if method == "toggle":
            fam = a["family"]
            res = lib.toggle(a["key"], fam, a.get("on"))
            return res
        if method == "recent":
            lib.touch_recent(a["family"])
            return True
        if method == "collection":
            lib.set_collection(a["name"], a.get("family"), a.get("on", True), a.get("delete", False))
            return lib.state["collections"]
        if method == "face":
            return lib.face(a["id"])
        if method == "glyph_map":
            p, i = lib.path_of(a["id"])
            return engine.glyph_map(p, i) if p else None
        if method == "glyph":
            p, i = lib.path_of(a["id"])
            return engine.glyph_detail(p, i, a["name"]) if p else None
        if method == "pref":
            lib.state.update({k: v for k, v in a.items() if k in ("theme", "sample", "includeSystem", "outDir")})
            lib.save()
            if "includeSystem" in a:
                lib.rescan()
            return True
        if method == "add_folder":
            path = a.get("path")
            if not path:
                res = self._dialog("folder")
                path = res[0] if res else None
            if path and Path(path).is_dir() and path not in lib.state["folders"]:
                lib.state["folders"].append(path)
                lib.save()
                lib.rescan()
            return path
        if method == "remove_folder":
            if a["path"] in lib.state["folders"] and a["path"] != str(DATA / "Fonts"):
                lib.state["folders"].remove(a["path"])
                lib.save()
                lib.rescan()
            return True
        if method == "add_files":
            files = self._dialog("open", allow_multiple=True,
                                 file_types=("Fontes (*.ttf;*.otf;*.ttc;*.otc;*.woff;*.woff2)", "Todos (*.*)"))
            return self._import(files or [])
        if method == "import_files":  # drag & drop from the UI
            import base64
            n = 0
            for f in a.get("files", []):
                name = Path(f["name"]).name
                if Path(name).suffix.lower() in engine.FONT_EXT:
                    (DATA / "Fonts" / name).write_bytes(base64.b64decode(f["data"]))
                    n += 1
            if n:
                lib.rescan()
            return n
        if method == "open_url":
            url = a.get("url", "")
            if url.startswith("https://github.com/"):
                import webbrowser
                webbrowser.open(url)
            return True
        if method == "pick_outdir":
            res = self._dialog("folder")
            if res:
                lib.state["outDir"] = res[0]
                lib.save()
            return lib.state.get("outDir")
        if method == "open_path":
            p = a.get("path") or lib.state.get("outDir") or default_outdir()
            if Path(p).exists():
                os.startfile(p) if os.name == "nt" else None
            return True
        if method == "convert":
            return self.start_job(a)
        if method == "job":
            return self.jobs.get(a["id"])
        raise ValueError(f"unknown method {method}")

    def _import(self, files):
        n = 0
        for f in files:
            if Path(f).suffix.lower() in engine.FONT_EXT:
                shutil.copy2(f, DATA / "Fonts" / Path(f).name)
                n += 1
        if n:
            self.lib.rescan()
        return n

    # ------------------------------------------------------------ conversion jobs
    def start_job(self, a):
        jid = uuid.uuid4().hex[:8]
        outdir = a.get("outDir") or self.lib.state.get("outDir") or default_outdir()
        job = {"id": jid, "items": [{"id": x, "status": "queued", "files": []} for x in a["items"]],
               "log": [], "done": False, "outDir": outdir}
        self.jobs[jid] = job
        threading.Thread(target=self._run, args=(job, a), daemon=True).start()
        return jid

    def _run(self, job, a):
        opts = a.get("options", {})
        profile = a.get("profile", "otf")
        for it in job["items"]:
            it["status"] = "running"
            p, i = self.lib.path_of(it["id"])
            if not p:
                it["status"] = "error"
                it["error"] = "Fonte não encontrada"
                continue
            try:
                it["files"] = engine.convert_face(p, i, profile, job["outDir"], opts, job["log"].append)
                it["status"] = "done"
            except Exception as e:
                it["status"] = "error"
                it["error"] = str(e)[:300]
                job["log"].append(f"✗ {Path(p).name}: {e}")
                traceback.print_exc()
        job["done"] = True


def default_outdir():
    home = Path(os.environ.get("USERPROFILE", Path.home()))
    desk = home / "Desktop"
    if not desk.exists():
        desk = home / "OneDrive" / "Desktop"
    return str((desk if desk.exists() else home) / "IsoTYPE")


def make_handler(app: App):
    root = ui_dir()

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body: bytes, ctype="application/json", cache=False):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=86400" if cache else "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            if u.path == "/" and getattr(app, "dev", False):
                self.send_response(302)
                self.send_header("Location", "/index.html?t=dev")
                self.end_headers()
                return
            if u.path.startswith("/font/"):
                if q.get("t", [""])[0] != app.token:
                    return self._send(403, b"{}")
                fid = unquote(u.path[6:])
                f = app.lib.face(fid)
                if not f:
                    return self._send(404, b"{}")
                data = Path(f["path"]).read_bytes()
                if f["path"].lower().endswith((".ttc", ".otc")):
                    data = _extract_face(f["path"], f["index"])
                return self._send(200, data, "font/ttf", cache=True)
            rel = u.path.lstrip("/") or "index.html"
            target = (root / rel).resolve()
            if root.resolve() not in target.parents and target != root.resolve() or not target.is_file():
                return self._send(404, b"not found", "text/plain")
            ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            self._send(200, target.read_bytes(), ctype)

        def do_POST(self):
            u = urlparse(self.path)
            if self.headers.get("X-Iso-Token") != app.token or not u.path.startswith("/api/"):
                return self._send(403, b'{"error":"forbidden"}')
            n = int(self.headers.get("Content-Length", 0))
            try:
                args = json.loads(self.rfile.read(n) or b"{}")
                res = app.api(u.path[5:], args)
                self._send(200, json.dumps({"ok": True, "data": res}, ensure_ascii=False, default=list).encode())
            except Exception as e:
                traceback.print_exc()
                self._send(200, json.dumps({"ok": False, "error": str(e)}).encode())

    return H


_ttc_cache: dict = {}


def _extract_face(path, index):
    key = (path, index)
    if key not in _ttc_cache:
        import io
        f = engine.load(path, index)
        buf = io.BytesIO()
        f.save(buf)
        _ttc_cache[key] = buf.getvalue()
    return _ttc_cache[key]


def serve(app: App, port: int = 0):
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler(app))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv
