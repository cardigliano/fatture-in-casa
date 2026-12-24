"""Genera i file SVG del logo Fatture in Casa: simbolo, icona app, logotipo orizzontale e build/icon.svg.

Uso (dalla radice del repo, serve `pip install fonttools brotli skia-pathops`):
    python3 brand/genera-logo.py
poi i PNG con:
    node brand/esporta-png.mjs
"""
import os
import re
import pathops
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRAND = os.path.join(ROOT, "brand")
BUILD = os.path.join(ROOT, "apps/desktop/build")
FONT = os.path.join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-latin-standard-normal.woff2")

VIOLET = "#4F4CDA"  # --primary dell'app: oklch(0.51 0.21 277)
INK = "#191E30"  # --foreground: oklch(0.24 0.035 270)
TITLE = "Fatture in Casa"

# ---------- Simbolo (griglia 64) ----------
# Una casa con comignolo che è anche un foglio: angolo in basso a destra piegato,
# tre righe di fattura ricavate in negativo.
OUTLINE = "M32 7.5 L41.5 15.6 L41.5 10.5 L47.5 10.5 L47.5 20.7 L53 25.4 L53 45 L41 57 L11 57 L11 25.4 Z"
CREASE = "M54 45 H41 V58"  # solco della piega
LINES = ((19.5, 27.5, 25), (19.5, 36, 25), (19.5, 44.5, 14))  # x, y, larghezza; altezza 4.6
BBOX = (9.5, 6, 54.5, 58.5)  # ingombro reale, angoli arrotondati compresi


def _polyline(d):
    """Path skia da una polilinea SVG semplice (solo M, L, H, V, Z assoluti)."""
    p = pathops.Path()
    x = y = 0.0
    for cmd, args in re.findall(r"([MLHVZ])([^MLHVZ]*)", d):
        n = [float(v) for v in args.split()]
        if cmd == "M":
            x, y = n
            p.moveTo(x, y)
        elif cmd == "Z":
            p.close()
        else:
            x, y = (n[0], y) if cmd == "H" else (x, n[0]) if cmd == "V" else n
            p.lineTo(x, y)
    return p


def _stroked(d, width, cap=pathops.LineCap.BUTT_CAP):
    p = _polyline(d)
    p.stroke(width, cap, pathops.LineJoin.ROUND_JOIN, 4)
    p.convertConicsToQuads(0.002)
    return p


def symbol_d():
    """Il simbolo come un unico tracciato pieno: niente mask, così resta nitido in ogni renderer
    (le maschere SVG vengono rasterizzate a bassa risoluzione da alcuni, per esempio su GitHub)."""
    # Angoli morbidi: al contorno si somma il suo tratto tondo (raggio ~1.5).
    shape = pathops.op(_polyline(OUTLINE), _stroked(OUTLINE, 3), pathops.PathOp.UNION)
    shape = pathops.op(shape, _stroked(CREASE, 2.2), pathops.PathOp.DIFFERENCE)
    for x, y, w in LINES:  # righe con estremi tondi
        line = _stroked(f"M{x + 2.3:g} {y + 2.3:g} H{x + w - 2.3:g}", 4.6, pathops.LineCap.ROUND_CAP)
        shape = pathops.op(shape, line, pathops.PathOp.DIFFERENCE)
    pen = SVGPathPen(None, ntos=lambda v: f"{v:.3f}".rstrip("0").rstrip("."))
    shape.draw(pen)
    return pen.getCommands()


SYMBOL_D = symbol_d()


def symbol(color, transform=""):
    return f'<path{transform} fill="{color}" d="{SYMBOL_D}"/>'


def svg(w, h, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" role="img" aria-label="{TITLE}">'
            f'<title>{TITLE}</title>{body}</svg>\n')


def write(path, s):
    with open(path, "w") as f:
        f.write(s)


write(os.path.join(BRAND, "simbolo.svg"), svg(64, 64, symbol(VIOLET)))
write(os.path.join(BRAND, "simbolo-bianco.svg"), svg(64, 64, symbol("#FFFFFF")))
write(os.path.join(BRAND, "simbolo-nero.svg"), svg(64, 64, symbol(INK)))

# Icona app: quadrato arrotondato viola a tutto campo, simbolo bianco al 70%.
SYM_IN_TILE = ' transform="translate(9.6 9.2) scale(0.7)"'
tile = f'<rect width="64" height="64" rx="14.5" fill="{VIOLET}"/>' + symbol("#FFFFFF", SYM_IN_TILE)
write(os.path.join(BRAND, "icona-app.svg"), svg(64, 64, tile))

# Icona dell'applicazione (1024, con lo stesso margine dell'icona precedente: riquadro 864 centrato).
s = 864 / 64
icon = (f'<rect x="80" y="80" width="864" height="864" rx="190" fill="{VIOLET}"/>'
        + symbol("#FFFFFF", f' transform="translate({80 + 9.6 * s:g} {80 + 9.2 * s:g}) scale({0.7 * s:g})"'))
write(os.path.join(BUILD, "icon.svg"), svg(1024, 1024, icon))

# ---------- Logotipo (Inter, glifi convertiti in tracciati) ----------
font = TTFont(FONT)
font = instantiateVariableFont(font, {"wght": 640, "opsz": 32})
gs = font.getGlyphSet()
cmap = font.getBestCmap()
upm = font["head"].unitsPerEm
hmtx = font["hmtx"]
cap = font["OS/2"].sCapHeight


def text_paths(runs, size, x, baseline, tracking=-0.018):
    """runs: [(testo, colore)]. Restituisce (svg, x finale)."""
    k = size / upm
    out = []
    for txt, color in runs:
        d = []
        for ch in txt:
            g = cmap[ord(ch)]
            pen = SVGPathPen(gs)
            gs[g].draw(TransformPen(pen, (k, 0, 0, -k, x, baseline)))
            if pen.getCommands():
                d.append(pen.getCommands())
            x += hmtx[g][0] * k + tracking * size
        out.append(f'<path fill="{color}" d="{" ".join(d)}"/>')
    return "".join(out), x - tracking * size


def round_d(text):
    return re.sub(r"-?\d+\.\d+", lambda m: f"{float(m.group()):.2f}".rstrip("0").rstrip("."), text)


def lockup(ink, accent, sym_color, name):
    size = 40
    cap_px = cap / upm * size
    x0, y0, x1, y1 = BBOX
    k = cap_px * 1.62 / 50  # simbolo alto ~1.6 volte le maiuscole
    gap = 64 * k * 0.26
    tx = (x1 - x0) * k + gap
    baseline = (y0 + y1) / 2 * k + cap_px / 2  # centro del simbolo = centro delle maiuscole
    words, xend = text_paths([("Fatture ", ink), ("in Casa", accent)], size, tx, baseline)
    body = symbol(sym_color, f' transform="translate({-x0 * k:.3f} 0) scale({k:.4f})"') + round_d(words)
    write(os.path.join(BRAND, name), svg(xend + 1, 64 * k, body))


lockup(INK, VIOLET, VIOLET, "logo-orizzontale.svg")
lockup("#FFFFFF", "#FFFFFF", "#FFFFFF", "logo-orizzontale-bianco.svg")
lockup(INK, INK, INK, "logo-orizzontale-nero.svg")
print("ok")
