# PyInstaller spec — portable one-folder build: dist/IsoTYPE/IsoTYPE.exe
from PyInstaller.utils.hooks import collect_submodules, collect_data_files, collect_dynamic_libs

hidden = (collect_submodules("fontTools") + collect_submodules("ufo2ft") + collect_submodules("extractor")
          + collect_submodules("ufoLib2") + ["ttfautohint", "pathops", "cffsubr", "brotli", "unicodedata"])
datas = [("ui", "ui")]
for pkg in ("cffsubr", "ttfautohint", "fontTools", "ufo2ft", "webview"):
    datas += collect_data_files(pkg)
binaries = collect_dynamic_libs("ttfautohint") + collect_dynamic_libs("pathops") + collect_dynamic_libs("cffsubr")

a = Analysis(["isotype.py"], pathex=["."], binaries=binaries, datas=datas, hiddenimports=hidden,
             excludes=["tkinter", "matplotlib", "numpy.tests", "PyQt5", "PyQt6", "PySide2", "PySide6"], noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="IsoTYPE", console=False, icon="icon.ico",
          version="version_info.txt", upx=False)
coll = COLLECT(exe, a.binaries, a.datas, name="IsoTYPE", upx=False)
