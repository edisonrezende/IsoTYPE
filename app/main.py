"""IsoTYPE entry point.

    IsoTYPE.exe            → native window (WebView2)
    IsoTYPE.exe --browser  → dev mode: serve the UI and print its URL
"""
from __future__ import annotations

import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from app.server import App, serve, ui_dir  # type: ignore
else:
    from .server import App, serve, ui_dir


def _fix_streams():
    """Windowed (no-console) builds have no stdout/stderr: log to data/isotype.log instead."""
    if sys.stdout is None or sys.stderr is None:
        from app.library import DATA  # noqa
        DATA.mkdir(parents=True, exist_ok=True)
        log = open(DATA / "isotype.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stdout or log
        sys.stderr = sys.stderr or log


def main():
    _fix_streams()
    app = App()
    browser = "--browser" in sys.argv
    if browser:  # dev mode: fixed token so a normal browser can open http://127.0.0.1:5179/
        app.token, app.dev = "dev", True
    port = 5179 if browser else 0
    srv = serve(app, port)
    url = f"http://127.0.0.1:{srv.server_address[1]}/index.html?t={app.token}"
    app.lib.rescan()

    if browser:
        print(url, flush=True)
        try:
            import threading
            threading.Event().wait()
        except KeyboardInterrupt:
            pass
        return

    import webview
    win = webview.create_window("IsoTYPE", url, width=1360, height=860, min_size=(980, 620),
                                background_color="#121214", text_select=True)
    app.window = win

    def after_start():
        import time
        while app.lib.scan["running"]:
            time.sleep(.3)
        app.lib.restore_activation()

    try:
        webview.start(after_start, gui="edgechromium", icon=str(ui_dir() / "icon.ico"))
    finally:
        app.lib.shutdown()
        srv.shutdown()


if __name__ == "__main__":
    main()
