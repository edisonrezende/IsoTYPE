"""IsoTYPE font engine — reading, inspecting and converting fonts.

Built on fontTools. Pipeline: read → (instance) → (rename) → (subset)
→ outline conversion CFF⇄TrueType → (remove overlaps) → write → (autohint).
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from fontTools.ttLib import TTFont, TTCollection, newTable
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen

FONT_EXT = {".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"}

FS_TYPE = {
    0: "Instalável — sem restrições",
    2: "Restrito — sem embed",
    4: "Prévia e impressão",
    8: "Editável",
}


# --------------------------------------------------------------------- read
def _name(font: TTFont, *ids: int) -> str:
    table = font.get("name")
    if not table:
        return ""
    for nid in ids:
        rec = table.getDebugName(nid)
        if rec:
            return str(rec).strip()
    return ""


def classify(font: TTFont) -> str:
    """Rough classification for automatic grouping (Serif, Sans-serif …)."""
    post = font.get("post")
    if post is not None and getattr(post, "isFixedPitch", 0):
        return "Mono"
    os2 = font.get("OS/2")
    if os2 is not None:
        cls = (getattr(os2, "sFamilyClass", 0) >> 8) & 0xFF
        if cls in (1, 2, 3, 4, 5, 7):
            return "Serif"
        if cls == 8:
            return "Sans-serif"
        if cls == 10:
            return "Script"
        if cls in (9, 12):
            return "Display"
        panose = getattr(os2, "panose", None)
        if panose is not None:
            fam = getattr(panose, "bFamilyType", 0)
            serif = getattr(panose, "bSerifStyle", 0)
            if fam == 3:
                return "Script"
            if fam in (4, 5):
                return "Display"
            if fam == 2:
                if serif in (11, 12, 13):
                    return "Sans-serif"
                if 2 <= serif <= 10:
                    return "Serif"
    name = _name(font, 16, 1).lower()
    for key, cat in (("mono", "Mono"), ("code", "Mono"), ("serif", "Serif"), ("sans", "Sans-serif"),
                     ("grotesk", "Sans-serif"), ("gothic", "Sans-serif"), ("script", "Script"),
                     ("hand", "Script"), ("display", "Display"), ("poster", "Display")):
        if key in name:
            if key == "serif" and "sans" in name:
                continue
            return cat
    return "Sans-serif"


def describe(font: TTFont, path: str, index: int = 0) -> dict:
    os2 = font.get("OS/2")
    head = font["head"]
    weight = getattr(os2, "usWeightClass", 400) if os2 is not None else 400
    italic = bool(head.macStyle & 2) or bool(os2 is not None and os2.fsSelection & 1)
    axes, instances = [], []
    if "fvar" in font:
        for a in font["fvar"].axes:
            axes.append({"tag": a.axisTag, "min": a.minValue, "default": a.defaultValue,
                         "max": a.maxValue, "name": _name_id(font, a.axisNameID) or a.axisTag})
        for inst in font["fvar"].instances:
            instances.append({"name": _name_id(font, inst.subfamilyNameID) or "",
                              "coords": dict(inst.coordinates)})
    feats = set()
    for tag in ("GSUB", "GPOS"):
        t = font.get(tag)
        if t is not None and getattr(t.table, "FeatureList", None):
            feats.update(fr.FeatureTag for fr in t.table.FeatureList.FeatureRecord)
    fs_type = getattr(os2, "fsType", 0) if os2 is not None else 0
    perm = fs_type & 0xE
    flavor = getattr(font, "flavor", None)
    ext = Path(path).suffix.lower().lstrip(".")
    return {
        "path": path,
        "index": index,
        "family": _name(font, 16, 1) or Path(path).stem,
        "style": _name(font, 17, 2) or "Regular",
        "full": _name(font, 4),
        "ps": _name(font, 6),
        "designer": _name(font, 9, 8),
        "vendor": (getattr(os2, "achVendID", "") or "").strip() if os2 is not None else "",
        "version": _name(font, 5).replace("Version ", ""),
        "license": _name(font, 13)[:600],
        "licenseUrl": _name(font, 14),
        "fsType": FS_TYPE.get(perm & 0xE if perm in (2, 4, 8) else 0, "Instalável — sem restrições"),
        "restricted": perm == 2,
        "weight": weight,
        "italic": italic,
        "outline": "CFF2" if "CFF2" in font else ("CFF" if "CFF " in font else "TrueType"),
        "format": flavor.upper() if flavor else ("OTC" if ext == "otc" else "TTC" if ext == "ttc" else
                                                   ("OTF" if "CFF " in font or "CFF2" in font else "TTF")),
        "glyphs": font["maxp"].numGlyphs,
        "upm": head.unitsPerEm,
        "axes": axes,
        "instances": instances,
        "features": sorted(feats),
        "category": classify(font),
    }


def _name_id(font, nid):
    rec = font["name"].getDebugName(nid) if "name" in font else None
    return str(rec) if rec else ""


def scan_file(path: str) -> list[dict]:
    """Describe every face in a file (collections included)."""
    ext = Path(path).suffix.lower()
    if ext in (".ttc", ".otc"):
        coll = TTCollection(path, lazy=True)
        try:
            return [describe(f, path, i) for i, f in enumerate(coll.fonts)]
        finally:
            coll.close()
    font = TTFont(path, lazy=True, fontNumber=0)
    try:
        return [describe(font, path, 0)]
    finally:
        font.close()


def load(path: str, index: int = 0, lazy: bool | None = None) -> TTFont:
    return TTFont(path, fontNumber=index, lazy=lazy)


# ------------------------------------------------------------- glyph map
def glyph_map(path: str, index: int = 0) -> dict:
    font = load(path, index, lazy=True)
    try:
        cmap = font.getBestCmap() or {}
        order = font.getGlyphOrder()
        rev = {}
        for cp, gn in cmap.items():
            rev.setdefault(gn, cp)
        hmtx = font["hmtx"].metrics
        import unicodedata
        glyphs = []
        for gn in order:
            cp = rev.get(gn)
            un = unicodedata.name(chr(cp), "") if cp is not None else ""
            glyphs.append({"n": gn, "u": cp, "un": un, "w": hmtx.get(gn, (0, 0))[0]})
        os2 = font.get("OS/2")
        hhea = font["hhea"]
        metrics = {
            "upm": font["head"].unitsPerEm,
            "asc": getattr(os2, "sTypoAscender", hhea.ascent) if os2 is not None else hhea.ascent,
            "desc": getattr(os2, "sTypoDescender", hhea.descent) if os2 is not None else hhea.descent,
            "xh": getattr(os2, "sxHeight", 0) if os2 is not None else 0,
            "cap": getattr(os2, "sCapHeight", 0) if os2 is not None else 0,
        }
        return {"glyphs": glyphs, "metrics": metrics, "encoded": len(cmap)}
    finally:
        font.close()


def glyph_detail(path: str, index: int, name: str) -> dict:
    font = load(path, index, lazy=True)
    try:
        gs = font.getGlyphSet()
        if name not in gs:
            return {}
        g = gs[name]
        pen = SVGPathPen(gs)
        g.draw(pen)
        bp = BoundsPen(gs)
        g.draw(bp)
        lsb = font["hmtx"].metrics.get(name, (g.width, 0))[1]
        b = bp.bounds or (0, 0, 0, 0)
        return {"d": pen.getCommands(), "w": g.width, "lsb": lsb,
                "rsb": g.width - b[2] if bp.bounds else g.width, "bounds": b}
    finally:
        font.close()


# ------------------------------------------------------------- convert
PROFILES = {
    "otf": "OpenType PS (.otf)",
    "ttf": "OpenType TT (.ttf)",
    "web": "Webfont kit (.woff2 + .woff + CSS)",
    "static": "Variável → estáticas",
    "ufo": "UFO 3 (.ufo)",
}

SUBSETS = {
    "all": None,
    "latin": "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    "latin-ext": "U+0000-024F,U+0259,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2212,U+2215",
    "latin-cyrillic": "U+0000-024F,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2116,U+2212",
}


def _safe(s: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "", s).strip() or "font"


def otf_to_ttf(font: TTFont, max_err: float = 1.0) -> None:
    """CFF → TrueType outlines (cubic → quadratic via cu2qu)."""
    from fontTools.pens.cu2quPen import Cu2QuPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen

    if "CFF2" in font:
        raise ValueError("CFF2 variável: gere instâncias estáticas primeiro.")
    order = font.getGlyphOrder()
    gs = font.getGlyphSet()
    glyf = newTable("glyf")
    glyf.glyphOrder = order
    glyf.glyphs = {}
    for gn in order:
        pen = TTGlyphPen(gs)
        gs[gn].draw(Cu2QuPen(pen, max_err, reverse_direction=True))
        glyf[gn] = pen.glyph()
    font["glyf"] = glyf
    font["loca"] = newTable("loca")
    del font["CFF "]
    if "VORG" in font:
        del font["VORG"]
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    for attr in ("maxZones", "maxTwilightPoints", "maxStorage", "maxFunctionDefs",
                 "maxInstructionDefs", "maxStackElements", "maxSizeOfInstructions", "maxComponentElements"):
        setattr(maxp, attr, 0)
    maxp.maxZones = 1
    maxp.maxComponentDepth = 0
    post = font["post"]
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = order
    font["head"].indexToLocFormat = 0
    font["head"].glyphDataFormat = 0
    font.sfntVersion = "\x00\x01\x00\x00"
    font.recalcBBoxes = True


def ttf_to_otf(font: TTFont) -> None:
    """TrueType → CFF outlines (quadratic → cubic), subroutinized with cffsubr."""
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.t2CharStringPen import T2CharStringPen

    if "fvar" in font or "gvar" in font:
        raise ValueError("TrueType variável: gere instâncias estáticas primeiro.")
    order = font.getGlyphOrder()
    gs = font.getGlyphSet()
    hmtx = font["hmtx"].metrics
    charstrings = {}
    for gn in order:
        pen = T2CharStringPen(hmtx[gn][0], gs)
        gs[gn].draw(pen)
        charstrings[gn] = pen.getCharString()
    ps = _name(font, 6) or "Font"
    top = {"FullName": _name(font, 4) or ps, "FamilyName": _name(font, 1) or ps,
           "Weight": _name(font, 2) or "Regular", "version": _name(font, 5) or "1.0",
           "Notice": _name(font, 0)[:200]}
    for tag in ("glyf", "loca", "fpgm", "prep", "cvt ", "gasp", "hdmx", "LTSH", "VDMX", "cvar", "TSI0",
                "TSI1", "TSI2", "TSI3", "TSI5"):
        if tag in font:
            del font[tag]
    fb = FontBuilder(font=font)
    fb.font.sfntVersion = "OTTO"
    fb.setupCFF(ps, top, charstrings, {})
    fb.font["maxp"].tableVersion = 0x00005000
    post = fb.font["post"]
    post.formatType = 3.0
    try:
        import cffsubr
        cffsubr.subroutinize(fb.font)
    except Exception:
        pass


def rename_family(font: TTFont, family: str) -> None:
    name = font["name"]
    style = _name(font, 17, 2) or "Regular"
    ribbi = style in ("Regular", "Italic", "Bold", "Bold Italic")
    ps = re.sub(r"[^A-Za-z0-9-]", "", family) + "-" + re.sub(r"[^A-Za-z0-9]", "", style)
    for rec in list(name.names):
        if rec.nameID in (1, 3, 4, 6, 16, 17, 21, 22):
            name.removeNames(nameID=rec.nameID)
    name.setName(family if ribbi else f"{family} {style}", 1, 3, 1, 0x409)
    name.setName(style if ribbi else "Regular", 2, 3, 1, 0x409)
    name.setName(f"{family} {style}", 4, 3, 1, 0x409)
    name.setName(f"{ps};IsoTYPE", 3, 3, 1, 0x409)
    name.setName(ps[:63], 6, 3, 1, 0x409)
    if not ribbi:
        name.setName(family, 16, 3, 1, 0x409)
        name.setName(style, 17, 3, 1, 0x409)
    if "CFF " in font:
        cff = font["CFF "].cff
        cff.fontNames = [ps[:63]]
        td = cff.topDictIndex[0]
        td.FamilyName = family
        td.FullName = f"{family} {style}"


def subset(font: TTFont, spec: str) -> None:
    from fontTools import subset as ftsubset
    opts = ftsubset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = True
    opts.glyph_names = True
    opts.hinting = True
    unicodes = ftsubset.parse_unicodes(spec)
    sub = ftsubset.Subsetter(opts)
    sub.populate(unicodes=unicodes)
    sub.subset(font)


def remove_overlaps(font: TTFont) -> None:
    from fontTools.ttLib.removeOverlaps import removeOverlaps
    if "glyf" in font:
        removeOverlaps(font)


def autohint_ttf(path: str) -> bool:
    try:
        import ttfautohint
        data = ttfautohint.ttfautohint(in_file=path, no_info=True)
        Path(path).write_bytes(data)
        return True
    except Exception:
        return False


def _instances(font: TTFont, mode: str, custom: dict | None):
    """Yield (style_name, location) pairs for a variable font."""
    if mode == "custom" and custom:
        label = " ".join(f"{k}{int(v)}" for k, v in custom.items())
        yield label, custom
        return
    for inst in font["fvar"].instances:
        yield _name_id(font, inst.subfamilyNameID) or "Instance", dict(inst.coordinates)


def _instantiate(path: str, index: int, loc: dict, style: str) -> TTFont:
    from fontTools.varLib.instancer import instantiateVariableFont
    font = load(path, index)
    out = instantiateVariableFont(font, loc, inplace=False, updateFontNames=False)
    family = _name(out, 16, 1)
    rename_family(out, family)
    # set the style name of the generated instance
    name = out["name"]
    ribbi = style in ("Regular", "Italic", "Bold", "Bold Italic")
    for nid in (2, 4, 6, 17):
        name.removeNames(nameID=nid)
    name.setName(style if ribbi else "Regular", 2, 3, 1, 0x409)
    if not ribbi:
        name.removeNames(nameID=1)
        name.setName(f"{family} {style}", 1, 3, 1, 0x409)
        name.setName(family, 16, 3, 1, 0x409)
        name.setName(style, 17, 3, 1, 0x409)
    name.setName(f"{family} {style}", 4, 3, 1, 0x409)
    name.setName((re.sub(r"[^A-Za-z0-9]", "", family) + "-" + re.sub(r"[^A-Za-z0-9]", "", style))[:63], 6, 3, 1, 0x409)
    if "OS/2" in out and "wght" in loc:
        out["OS/2"].usWeightClass = int(max(1, min(1000, loc["wght"])))
    return out


def write_webkit(font: TTFont, base: Path, family: str, style: str, weight: int, italic: bool) -> list[str]:
    files = []
    for flavor in ("woff2", "woff"):
        font.flavor = flavor
        p = base.with_suffix("." + flavor)
        font.save(str(p))
        files.append(p.name)
    font.flavor = None
    css = base.parent / "stylesheet.css"
    rule = (f"@font-face {{\n  font-family: '{family}';\n  src: url('{base.name}.woff2') format('woff2'),\n"
            f"       url('{base.name}.woff') format('woff');\n  font-weight: {weight};\n"
            f"  font-style: {'italic' if italic else 'normal'};\n  font-display: swap;\n}}\n\n")
    with open(css, "a", encoding="utf-8") as fh:
        fh.write(rule)
    demo = base.parent / "index.html"
    if not demo.exists():
        demo.write_text(
            "<!doctype html><meta charset=utf-8><title>" + family + " — IsoTYPE</title>"
            "<link rel=stylesheet href=stylesheet.css><style>body{font:16px system-ui;margin:48px;max-width:900px}"
            "h1{font-weight:500}p{font-size:42px;margin:.2em 0;font-family:'" + family + "'}small{color:#888}</style>"
            "<h1>" + family + "</h1><small>Gerado pelo IsoTYPE</small>"
            "<p>A tipografia dá forma, ritmo e voz às ideias.</p>"
            "<p>AaBbCcDdEeFfGgHhIiJjKkLlMm 0123456789</p>", encoding="utf-8")
    return files


def convert_face(path: str, index: int, profile: str, outdir: str, opts: dict, log) -> list[str]:
    """Convert one face. Returns the list of written file paths."""
    src = load(path, index, lazy=True)
    family0 = _name(src, 16, 1) or Path(path).stem
    style0 = _name(src, 17, 2) or "Regular"
    is_var = "fvar" in src
    src.close()

    family = opts.get("family") or family0
    folder = Path(outdir)
    if opts.get("byFamily", True):
        folder = folder / _safe(family)
    if profile == "web":
        folder = folder / "webfont"
    folder.mkdir(parents=True, exist_ok=True)

    # which fonts do we write? (instances for variable → static)
    jobs = []
    var_mode = opts.get("varMode", "keep")
    if is_var and (profile in ("static",) or var_mode in ("named", "custom") or
                   (profile in ("otf", "ufo") )):
        mode = "custom" if var_mode == "custom" else "named"
        vf = load(path, index)
        custom = opts.get("axes") if mode == "custom" else None
        if custom:
            custom = {k: float(v) for k, v in custom.items() if k in {a.axisTag for a in vf["fvar"].axes}}
        pairs = list(_instances(vf, mode, custom))
        vf.close()
        if not pairs:
            pairs = [("Regular", {})]
        for style, loc in pairs:
            log(f"Instanciando {family0} {style}")
            jobs.append((_instantiate(path, index, loc, style), style))
    else:
        jobs.append((load(path, index), style0))

    written = []
    for font, style in jobs:
        if opts.get("family"):
            rename_family(font, family)
        if opts.get("subset") and SUBSETS.get(opts["subset"]):
            log(f"Subconjunto {opts['subset']}")
            subset(font, SUBSETS[opts["subset"]])
        target = profile
        if profile == "static":
            target = "otf" if ("CFF " in font) else "ttf"
        if target == "otf" and "glyf" in font:
            log(f"TrueType → CFF: {family} {style}")
            ttf_to_otf(font)
        elif target in ("ttf", "web") and "CFF " in font:
            log(f"CFF → TrueType: {family} {style}")
            otf_to_ttf(font)
        if opts.get("overlaps") and "glyf" in font and not ("fvar" in font):
            log("Removendo sobreposições")
            try:
                remove_overlaps(font)
            except Exception as e:  # keep going, overlap removal is best-effort
                log(f"  aviso: {e}")
        base = folder / _safe(f"{family}-{style}".replace(" ", ""))
        font.flavor = None
        if target == "ufo":
            import extractor
            import ufoLib2
            tmp = base.with_suffix(".tmp.otf")
            font.save(str(tmp))
            ufo = ufoLib2.Font()
            extractor.extractUFO(str(tmp), ufo)
            ufo.save(str(base.with_suffix(".ufo")), overwrite=True)
            tmp.unlink(missing_ok=True)
            written.append(str(base.with_suffix(".ufo")))
        elif target == "web":
            if opts.get("autohint", True) and "glyf" in font and "fvar" not in font:
                tmp = base.with_suffix(".tmp.ttf")
                font.save(str(tmp))
                if autohint_ttf(str(tmp)):
                    log("Autohint (ttfautohint)")
                font.close()
                font = TTFont(str(tmp))
                tmp_path = tmp
            else:
                tmp_path = None
            os2 = font.get("OS/2")
            files = write_webkit(font, base, family, style, getattr(os2, "usWeightClass", 400),
                                 bool(os2 is not None and os2.fsSelection & 1))
            font.close()
            if tmp_path:
                tmp_path.unlink(missing_ok=True)
            written += [str(folder / f) for f in files]
        else:
            ext = ".otf" if "CFF " in font or "CFF2" in font else ".ttf"
            out = base.with_suffix(ext)
            font.save(str(out))
            font.close()
            if ext == ".ttf" and opts.get("autohint", True) and "fvar" not in TTFont(str(out), lazy=True):
                if autohint_ttf(str(out)):
                    log("Autohint (ttfautohint)")
            written.append(str(out))
        log(f"✓ {Path(written[-1]).name}")
    return written
