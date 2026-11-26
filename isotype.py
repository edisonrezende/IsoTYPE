import os
import sys


def _unblock_portable_folder():
    """Remove the Windows "downloaded from the internet" mark from the app's own files.

    When the portable .zip is downloaded and extracted with Explorer, every file gets a
    Zone.Identifier stream. .NET then refuses to load Python.Runtime.dll (pywebview's
    WinForms/WebView2 bridge) and the app crashes on start. Deleting the stream is what
    "Properties → Unblock" does; we only touch files inside our own folder.
    """
    if os.name != "nt" or not getattr(sys, "frozen", False):
        return
    root = os.path.dirname(os.path.abspath(sys.executable))
    for dirpath, _dirs, files in os.walk(root):
        if os.path.basename(dirpath).lower() == "data" and os.path.dirname(dirpath) == root:
            continue
        for name in files:
            try:
                os.remove(os.path.join(dirpath, name) + ":Zone.Identifier")
            except OSError:
                pass  # no mark on this file (or not NTFS)


_unblock_portable_folder()

from app.main import main  # noqa: E402  (must run after unblocking)

if __name__ == "__main__":
    main()
