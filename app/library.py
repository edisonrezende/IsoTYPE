"""Font library: scanning, cache, collections, favourites and activation.

Everything is stored in <app folder>/data so the app stays portable.
"""
from __future__ import annotations

import ctypes
import json
import os
import sys
import threading
import time
from pathlib import Path

from . import engine


def base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


DATA = base_dir() / "data"
SYSTEM_DIRS = [Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts",
               Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "Windows" / "Fonts"]


class Library:
    def __init__(self):
        DATA.mkdir(parents=True, exist_ok=True)
        self.state_file = DATA / "library.json"
        self.cache_file = DATA / "cache.json"
        self.lock = threading.RLock()
        self.state = {"folders": [], "collections": {}, "favorites": [], "active": [],
                      "recent": [], "theme": "dark", "sample": "", "includeSystem": True}
        self.cache: dict[str, dict] = {}
        self.faces: list[dict] = []
        self.scan = {"running": False, "done": 0, "total": 0, "current": ""}
        self._load()
        self._activated: set[str] = set()

    # ---------------------------------------------------------- persistence
    def _load(self):
        for f, attr in ((self.state_file, "state"), (self.cache_file, "cache")):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                if attr == "state":
                    self.state.update(data)
                else:
                    self.cache = data
            except Exception:
                pass

    def save(self):
        with self.lock:
            tmp = self.state_file.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.state, ensure_ascii=False, indent=1), encoding="utf-8")
            tmp.replace(self.state_file)

    def _save_cache(self):
        tmp = self.cache_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.cache, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.cache_file)

    # ---------------------------------------------------------- scanning
    def _files(self):
        roots = []
        if self.state.get("includeSystem", True):
            roots += [(d, "system") for d in SYSTEM_DIRS if d.is_dir()]
        roots += [(Path(d), "folder") for d in self.state["folders"] if Path(d).is_dir()]
        seen = set()
        for root, src in roots:
            walker = [(root, [], [p.name for p in root.iterdir() if p.is_file()])] if src == "system" else os.walk(root)
            for dirpath, _dirs, files in walker:
                for fn in files:
                    if Path(fn).suffix.lower() in engine.FONT_EXT:
                        p = str(Path(dirpath) / fn)
                        if p.lower() not in seen:
                            seen.add(p.lower())
                            yield p, src, str(root)

    def rescan(self, background=True):
        if self.scan["running"]:
            self._pending = True
            return
        t = threading.Thread(target=self._rescan, daemon=True)
        t.start()
        if not background:
            t.join()

    def _rescan(self):
        self.scan.update(running=True, done=0, total=0, current="")
        try:
            files = list(self._files())
            self.scan["total"] = len(files)
            faces, dirty = [], False
            for i, (p, src, root) in enumerate(files):
                self.scan.update(done=i, current=Path(p).name)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                key = f"{st.st_size}:{int(st.st_mtime)}"
                entry = self.cache.get(p)
                if not entry or entry.get("key") != key:
                    try:
                        entry = {"key": key, "faces": engine.scan_file(p)}
                    except Exception as e:
                        entry = {"key": key, "faces": [], "error": str(e)[:200]}
                    self.cache[p] = entry
                    dirty = True
                for f in entry["faces"]:
                    faces.append(dict(f, source=src, root=root, id=f"{p}#{f['index']}"))
            with self.lock:
                self.faces = faces
            if dirty:
                self._save_cache()
        finally:
            if getattr(self, "_pending", False):
                self._pending = False
                self._rescan()
                return
            self.scan.update(running=False, done=self.scan["total"], current="")

    # ---------------------------------------------------------- queries
    def families(self):
        """Group faces into families for the library list."""
        fams: dict[str, dict] = {}
        fav, act, rec = set(self.state["favorites"]), set(self.state["active"]), self.state["recent"]
        for f in self.faces:
            fam = fams.setdefault(f["family"], {"family": f["family"], "faces": [], "category": f["category"],
                                               "sources": set(), "formats": set(), "roots": set()})
            fam["faces"].append({k: f[k] for k in ("id", "style", "weight", "italic", "format", "axes", "source", "path")})
            fam["sources"].add(f["source"])
            fam["formats"].add(f["format"])
            fam["roots"].add(f["root"])
        out = []
        for name, fam in fams.items():
            fam["faces"].sort(key=lambda x: (x["italic"], abs(x["weight"] - 400) if x["axes"] else x["weight"]))
            rep = next((x for x in fam["faces"] if not x["italic"] and x["weight"] == 400), fam["faces"][0])
            out.append({
                "family": name, "category": fam["category"], "count": len(fam["faces"]),
                "rep": rep["id"], "faces": fam["faces"], "formats": sorted(fam["formats"]),
                "variable": any(x["axes"] for x in fam["faces"]),
                "system": "system" in fam["sources"], "roots": sorted(fam["roots"]),
                "fav": name in fav, "active": "system" in fam["sources"] or name in act,
                "recent": rec.index(name) if name in rec else -1,
                "collections": [c for c, members in self.state["collections"].items() if name in members],
            })
        out.sort(key=lambda x: x["family"].lower())
        return out

    def face(self, fid: str) -> dict | None:
        for f in self.faces:
            if f["id"] == fid:
                return f
        return None

    def path_of(self, fid: str):
        f = self.face(fid)
        return (f["path"], f["index"]) if f else (None, 0)

    # ---------------------------------------------------------- mutations
    def toggle(self, key: str, family: str, on: bool | None = None):
        with self.lock:
            lst = self.state[key]
            has = family in lst
            want = (not has) if on is None else on
            if want and not has:
                lst.append(family)
            if not want and has:
                lst.remove(family)
            if key == "active":
                self._apply_activation(family, want)
            self.save()
            return want

    def touch_recent(self, family: str):
        with self.lock:
            rec = self.state["recent"]
            if family in rec:
                rec.remove(family)
            rec.insert(0, family)
            del rec[100:]
            self.save()

    def set_collection(self, name: str, family: str | None = None, on: bool = True, delete=False):
        with self.lock:
            cols = self.state["collections"]
            if delete:
                cols.pop(name, None)
            else:
                members = cols.setdefault(name, [])
                if family:
                    if on and family not in members:
                        members.append(family)
                    if not on and family in members:
                        members.remove(family)
            self.save()

    # ---------------------------------------------------------- activation (Windows)
    def _apply_activation(self, family: str, on: bool):
        """Temporarily (until logoff) register a library family's files with Windows."""
        if os.name != "nt":
            return
        gdi = ctypes.windll.gdi32
        paths = {f["path"] for f in self.faces if f["family"] == family and f["source"] != "system"}
        for p in paths:
            if on:
                gdi.AddFontResourceW(p)
                self._activated.add(p)
            else:
                gdi.RemoveFontResourceW(p)
                self._activated.discard(p)
        try:
            HWND_BROADCAST, WM_FONTCHANGE = 0xFFFF, 0x001D
            ctypes.windll.user32.SendMessageTimeoutW(HWND_BROADCAST, WM_FONTCHANGE, 0, 0, 2, 1000, None)
        except Exception:
            pass

    def restore_activation(self):
        for fam in list(self.state["active"]):
            self._apply_activation(fam, True)

    def shutdown(self):
        if os.name == "nt":
            for p in list(self._activated):
                ctypes.windll.gdi32.RemoveFontResourceW(p)
