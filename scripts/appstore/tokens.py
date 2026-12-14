from __future__ import annotations

import base64
from functools import lru_cache
from pathlib import Path
from typing import Any


PROJECT_ROOT = Path(__file__).resolve().parents[2]
FOOTBALLER_STICKER_REL = "_internal/appstore-assets/_stickers/footballer-emoji.png"


SLIDES: list[dict[str, Any]] = [
    {
        "index": 1,
        "slug": "wydarzenia-mapa",
        "headline_html": (
            '<span class="headline-line"><span class="lime-badge tilt-l">Wydarzenia</span></span>'
            '<span class="headline-line">w Twoim mieście</span>'
        ),
        "subcaption": "Koncerty, kino, teatr, stand-up i restauracje – wszystko na jednej mapie.",
        "chips": [
            {"emoji": "🎟️", "label": "Bilety", "tilt": -10, "scale": 1.04},
            {"emoji": "🎸", "label": "Koncerty", "tilt": 11, "scale": 0.98},
        ],
        "bg_vibrant": {
            "stops": ["#D94436", "#E3684B", "#3CA7EA", "#2D8BE0"],
            "wedge_primary": "#F25D4E",
            "wedge_secondary": "#1F7ED6",
            "accent_color": "#FFFFFF",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#D94436", "#E3684B", "#3CA7EA", "#2D8BE0"],
            "wedge_primary": "#F25D4E",
            "wedge_secondary": "#1F7ED6",
            "accent_color": "#FFFFFF",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": False,
    },
    {
        "index": 2,
        "slug": "rok-do-przodu",
        "headline_html": (
            '<span class="headline-line">Kupuj bilety</span>'
            '<span class="headline-line"><span class="lime-badge tilt-r">bezpośrednio</span></span>'
        ),
        "subcaption": "Koncerty, kino, teatr i stand-up z wielu źródeł na jednej liście – na cały rok.",
        "chips": [
            {"emoji": "🎬", "label": "Kino", "tilt": 8, "scale": 1.02},
            {"emoji": "🎭", "label": "Teatr", "tilt": -10, "scale": 0.98},
        ],
        "bg_vibrant": {
            "stops": ["#2D8BE0", "#227BD4", "#1C6EC7", "#1E78D6"],
            "wedge_primary": "#181C24",
            "wedge_secondary": "#F25D4E",
            "accent_color": "#FF6A7A",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#191C22", "#1D2129", "#171A20", "#1A222D"],
            "wedge_primary": "#B8F500",
            "wedge_secondary": "#2D8BE0",
            "accent_color": "#B8F500",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": True,
    },
    {
        "index": 3,
        "slug": "city-break",
        "headline_html": (
            '<span class="headline-line">Wyskocz na</span>'
            '<span class="headline-line"><span class="lime-badge tilt-l">City-Break!</span></span>'
        ),
        "subcaption": "Mapa Europy, tanie loty z Twojego lotniska i hotele w jednym miejscu.",
        "chips": [
            {"emoji": "✈️", "label": "Loty", "tilt": -8, "scale": 1.06},
            {"emoji": "🏨", "label": "Hotele", "tilt": 8, "scale": 0.98},
        ],
        "bg_vibrant": {
            "stops": ["#1E78D6", "#3E89CE", "#E86A4A", "#D64933"],
            "wedge_primary": "#F4A938",
            "wedge_secondary": "#2889E2",
            "accent_color": "#FFE08A",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#1E78D6", "#3E89CE", "#E86A4A", "#D64933"],
            "wedge_primary": "#F4A938",
            "wedge_secondary": "#2889E2",
            "accent_color": "#FFE08A",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": False,
    },
    {
        "index": 4,
        "slug": "mecz-w-weekend",
        "headline_html": (
            '<span class="headline-line"><span class="lime-badge tilt-l">...mecz</span></span>'
            '<span class="headline-line">w weekend?</span>'
        ),
        "subcaption": "Europejskie ligi, mapa stadionu i loty dopasowane idealnie pod dzień meczu.",
        "chips": [
            {
                "image_path": FOOTBALLER_STICKER_REL,
                "emoji": "⚽",
                "label": "Piłkarz",
                "tilt": -5,
                "scale": 1.48,
            },
            {"emoji": "⚽", "label": "Piłka", "tilt": 12, "scale": 1.00},
        ],
        "bg_vibrant": {
            "stops": ["#D64933", "#DE6C35", "#E39B38", "#C83556"],
            "wedge_primary": "#C93D49",
            "wedge_secondary": "#F4B446",
            "accent_color": "#FFFFFF",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#191C22", "#1F2229", "#1B1D24", "#231B22"],
            "wedge_primary": "#D64933",
            "wedge_secondary": "#E39B38",
            "accent_color": "#E39B38",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": True,
    },
    {
        "index": 5,
        "slug": "wycieczka-biegowa",
        "headline_html": (
            '<span class="headline-line">...wycieczka</span>'
            '<span class="headline-line"><span class="lime-badge tilt-r">biegowa?</span></span>'
        ),
        "subcaption": "Półmaratony i maratony w Europie z gotowym planem tanich lotów na start.",
        "chips": [
            {"emoji": "🏃‍♂️", "label": "Biegacz", "tilt": -6, "scale": 1.18},
            {"emoji": "🏅", "label": "Medal", "tilt": 10, "scale": 1.02},
        ],
        "bg_vibrant": {
            "stops": ["#C83556", "#B33368", "#9B357A", "#6D3A82"],
            "wedge_primary": "#0F9EA8",
            "wedge_secondary": "#EB5C52",
            "accent_color": "#FFD466",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#C83556", "#B33368", "#9B357A", "#6D3A82"],
            "wedge_primary": "#0F9EA8",
            "wedge_secondary": "#EB5C52",
            "accent_color": "#FFD466",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": False,
    },
    {
        "index": 6,
        "slug": "wakacje",
        "headline_html": (
            '<span class="headline-line">A nawet...</span>'
            '<span class="headline-line"><span class="lime-badge tilt-l">Wakacje!</span></span>'
        ),
        "subcaption": "All Inclusive i wycieczki objazdowe z wielu biur – wszystko w jednej aplikacji.",
        "chips": [
            {"emoji": "🌴", "label": "Palma", "tilt": 8, "scale": 1.08},
            {"emoji": "🚌", "label": "Autokar", "tilt": -8, "scale": 1.00},
        ],
        "bg_vibrant": {
            "stops": ["#0F9EA8", "#18A8A0", "#F27D42", "#F5A63B"],
            "wedge_primary": "#F27D42",
            "wedge_secondary": "#0B7F8C",
            "accent_color": "#FFF0A8",
            "ink": "#FFFFFF",
        },
        "bg_editorial": {
            "stops": ["#15232B", "#162A34", "#122129", "#1B2830"],
            "wedge_primary": "#11A8B2",
            "wedge_secondary": "#F27D42",
            "accent_color": "#11A8B2",
            "ink": "#FFFFFF",
        },
        "use_editorial_on_large": True,
    },
]


def _font_file_uri(path: Path) -> str:
    return path.resolve().as_uri()


@lru_cache(maxsize=16)
def _sticker_data_uri(relative_path: str) -> str:
    path = (PROJECT_ROOT / relative_path).resolve()
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def BASE_CSS(project_root: str) -> str:
    root = Path(project_root).resolve()
    inter_latin = _font_file_uri(root / "site" / "assets" / "fonts" / "inter-latin.woff2")
    inter_ext = _font_file_uri(root / "site" / "assets" / "fonts" / "inter-latin-ext.woff2")
    sf_pro = _font_file_uri(Path("/System/Library/Fonts/SFNS.ttf"))
    sf_italic = _font_file_uri(Path("/System/Library/Fonts/SFNSItalic.ttf"))
    sf_rounded = _font_file_uri(Path("/System/Library/Fonts/SFNSRounded.ttf"))

    return f"""
@font-face {{
  font-family: 'Inter';
  src: url('{inter_ext}') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: block;
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF;
}}

@font-face {{
  font-family: 'Inter';
  src: url('{inter_latin}') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: block;
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}}

@font-face {{
  font-family: 'SFPro';
  src: url('{sf_pro}') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: block;
}}

@font-face {{
  font-family: 'SFPro';
  src: url('{sf_italic}') format('truetype');
  font-weight: 100 900;
  font-style: italic;
  font-display: block;
}}

@font-face {{
  font-family: 'SFProRounded';
  src: url('{sf_rounded}') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: block;
}}

*, *::before, *::after {{
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}}

html, body {{
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0B0D10;
  font-family: 'Inter', 'SFPro', -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: geometricPrecision;
}}

.slide-canvas {{
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
}}

.layer-bg {{
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}}

.layer-mid {{
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}}

.layer-device {{
  position: relative;
  z-index: 3;
}}

.layer-fg {{
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}}

.layer-doodle {{
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}}

.headline {{
  font-family: 'Inter', 'SFPro', sans-serif;
  font-weight: 900;
  letter-spacing: -0.036em;
  line-height: 1.08;
  color: #FFFFFF;
  text-shadow: 0 6px 26px rgba(9, 13, 22, 0.22);
}}

.headline-line {{
  display: block;
}}

.lime-badge {{
  display: inline-block;
  background: linear-gradient(180deg, #C7FF14 0%, #B8F500 58%, #A9E600 100%);
  color: #0B0D10;
  text-shadow: none;
  padding: 0.04em 0.22em 0.09em;
  border-radius: 0.14em;
  line-height: 1.0;
  letter-spacing: -0.035em;
  box-shadow:
    0 14px 30px rgba(8, 12, 20, 0.28),
    0 4px 10px rgba(8, 12, 20, 0.18),
    inset 0 2px 0 rgba(255, 255, 255, 0.48);
  transform-origin: center center;
}}

.lime-badge.tilt-l {{
  transform: rotate(-2deg);
}}

.lime-badge.tilt-r {{
  transform: rotate(1.5deg);
}}

.arrow-sub {{
  display: block;
  font-family: 'Inter', 'SFPro', sans-serif;
  font-weight: 500;
  line-height: 1.28;
  letter-spacing: -0.012em;
  color: rgba(255, 255, 255, 0.96);
  text-shadow: 0 3px 14px rgba(9, 13, 22, 0.22);
}}

.arrow-sub__icon {{
  display: none;
}}

.arrow-sub__text {{
  display: block;
  max-width: 34ch;
}}

.callout-chip {{
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  user-select: none;
}}

.emoji-sticker {{
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  pointer-events: none;
  user-select: none;
  font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
  filter:
    drop-shadow(0 24px 36px rgba(6, 10, 20, 0.42))
    drop-shadow(0 8px 14px rgba(6, 10, 20, 0.28));
}}

.emoji-sticker__img {{
  display: block;
  width: auto;
  height: 100%;
  object-fit: contain;
}}

.grain-overlay {{
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0.025;
  mix-blend-mode: overlay;
  pointer-events: none;
}}

.prism-wrap {{
  position: absolute;
  pointer-events: none;
  filter: drop-shadow(0 18px 28px rgba(7, 11, 20, 0.34));
}}
"""


def render_arrow_svg(color: str = "#FFFFFF") -> str:
    return ""


def _slide_by_index(slide_idx: int) -> dict[str, Any]:
    clamped = max(1, min(len(SLIDES), slide_idx))
    return SLIDES[clamped - 1]


def _grain_filter_svg(uid: str, width: int, height: int) -> str:
    return (
        f'<svg class="grain-overlay" viewBox="0 0 {width} {height}" '
        'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        f'<filter id="grain-{uid}" x="0%" y="0%" width="100%" height="100%">'
        '<feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" stitchTiles="stitch"/>'
        '<feColorMatrix type="saturate" values="0"/>'
        "</filter>"
        "</defs>"
        f'<rect width="{width}" height="{height}" filter="url(#grain-{uid})"/>'
        "</svg>"
    )


def _panoramic_wedges(slide_idx: int, w: int, h: int, editorial: bool) -> str:
    if editorial:
        return _editorial_wedges(slide_idx, w, h)
    return _vibrant_wedges(slide_idx, w, h)


def _vibrant_wedges(slide_idx: int, w: int, h: int) -> str:
    if slide_idx == 1:
        return (
            f'<polygon points="0,{int(h*0.0)} {int(w*0.82)},0 {int(w*0.24)},{int(h*0.48)} 0,{int(h*0.36)}" '
            'fill="#DF4A3A" opacity="0.78"/>'
            f'<polygon points="{int(w*0.48)},{int(h*0.34)} {w},{int(h*0.24)} {w},{int(h*0.45)} {int(w*0.34)},{int(h*0.56)}" '
            'fill="#F2624D" opacity="0.88"/>'
            f'<polygon points="0,{int(h*0.72)} {w},{int(h*0.54)} {w},{h} 0,{h}" '
            'fill="#2D8BE0" opacity="0.62"/>'
        )
    if slide_idx == 2:
        return (
            f'<polygon points="0,{int(h*0.24)} {int(w*0.42)},{int(h*0.18)} {int(w*0.26)},{int(h*0.38)} 0,{int(h*0.45)}" '
            'fill="#F2624D" opacity="0.86"/>'
            f'<polygon points="0,{int(h*0.54)} {w},{int(h*0.38)} {w},{int(h*0.86)} 0,{h}" '
            'fill="#181C24" opacity="0.92"/>'
            f'<polygon points="{int(w*0.52)},{int(h*0.66)} {w},{int(h*0.56)} {w},{h} {int(w*0.28)},{h}" '
            'fill="#1E78D6" opacity="0.76"/>'
        )
    if slide_idx == 3:
        return (
            f'<polygon points="0,{int(h*0.56)} {int(w*0.64)},{int(h*0.38)} {int(w*0.36)},{h} 0,{h}" '
            'fill="#186AC4" opacity="0.72"/>'
            f'<polygon points="{int(w*0.28)},{int(h*0.46)} {w},{int(h*0.30)} {w},{int(h*0.68)} {int(w*0.16)},{int(h*0.84)}" '
            'fill="#F4A938" opacity="0.82"/>'
            f'<polygon points="{int(w*0.46)},{int(h*0.66)} {w},{int(h*0.54)} {w},{h} {int(w*0.30)},{h}" '
            'fill="#D64933" opacity="0.84"/>'
        )
    if slide_idx == 4:
        return (
            f'<polygon points="0,{int(h*0.30)} {int(w*0.46)},{int(h*0.22)} {int(w*0.24)},{int(h*0.56)} 0,{int(h*0.68)}" '
            'fill="#F4A938" opacity="0.64"/>'
            f'<polygon points="0,{int(h*0.62)} {w},{int(h*0.44)} {w},{int(h*0.82)} 0,{h}" '
            'fill="#E39B38" opacity="0.78"/>'
            f'<polygon points="{int(w*0.44)},{int(h*0.68)} {w},{int(h*0.52)} {w},{h} {int(w*0.20)},{h}" '
            'fill="#C83556" opacity="0.90"/>'
        )
    if slide_idx == 5:
        return (
            f'<polygon points="0,{int(h*0.52)} {int(w*0.56)},{int(h*0.34)} {int(w*0.32)},{h} 0,{h}" '
            'fill="#B52B52" opacity="0.74"/>'
            f'<polygon points="{int(w*0.38)},{int(h*0.28)} {w},{int(h*0.16)} {w},{int(h*0.42)} {int(w*0.26)},{int(h*0.52)}" '
            'fill="#7F2D76" opacity="0.62"/>'
            f'<polygon points="{int(w*0.48)},{int(h*0.66)} {w},{int(h*0.50)} {w},{h} {int(w*0.28)},{h}" '
            'fill="#0F9EA8" opacity="0.86"/>'
        )
    return (
        f'<polygon points="0,{int(h*0.50)} {int(w*0.52)},{int(h*0.36)} {int(w*0.28)},{h} 0,{h}" '
        'fill="#0B8B96" opacity="0.78"/>'
        f'<polygon points="{int(w*0.24)},{int(h*0.44)} {w},{int(h*0.26)} {w},{int(h*0.76)} {int(w*0.10)},{int(h*0.92)}" '
        'fill="#F27D42" opacity="0.86"/>'
        f'<polygon points="{int(w*0.46)},{int(h*0.68)} {w},{int(h*0.54)} {w},{h} {int(w*0.34)},{h}" '
        'fill="#F6B646" opacity="0.84"/>'
    )


def _editorial_wedges(slide_idx: int, w: int, h: int) -> str:
    if slide_idx == 2:
        return (
            f'<polygon points="0,{int(h*0.24)} {int(w*0.24)},{int(h*0.18)} {int(w*0.10)},{int(h*0.50)} 0,{int(h*0.56)}" '
            'fill="#2D8BE0" opacity="0.88"/>'
            f'<polygon points="{int(w*0.58)},{int(h*0.30)} {w},{int(h*0.16)} {w},{int(h*0.42)} {int(w*0.48)},{int(h*0.54)}" '
            'fill="#B8F500" opacity="0.92"/>'
            f'<polygon points="{int(w*0.42)},{int(h*0.72)} {w},{int(h*0.52)} {w},{h} {int(w*0.22)},{h}" '
            'fill="#1E78D6" opacity="0.82"/>'
        )
    if slide_idx == 4:
        return (
            f'<polygon points="0,{int(h*0.30)} {int(w*0.26)},{int(h*0.22)} {int(w*0.12)},{int(h*0.62)} 0,{int(h*0.68)}" '
            'fill="#D64933" opacity="0.92"/>'
            f'<polygon points="{int(w*0.56)},{int(h*0.28)} {w},{int(h*0.14)} {w},{int(h*0.40)} {int(w*0.46)},{int(h*0.52)}" '
            'fill="#E39B38" opacity="0.90"/>'
            f'<polygon points="{int(w*0.46)},{int(h*0.68)} {w},{int(h*0.50)} {w},{h} {int(w*0.26)},{h}" '
            'fill="#C83556" opacity="0.86"/>'
        )
    return (
        f'<polygon points="0,{int(h*0.36)} {int(w*0.28)},{int(h*0.24)} {int(w*0.14)},{int(h*0.72)} 0,{int(h*0.80)}" '
        'fill="#11A8B2" opacity="0.92"/>'
        f'<polygon points="{int(w*0.56)},{int(h*0.28)} {w},{int(h*0.14)} {w},{int(h*0.44)} {int(w*0.44)},{int(h*0.58)}" '
        'fill="#F27D42" opacity="0.92"/>'
        f'<polygon points="{int(w*0.42)},{int(h*0.72)} {w},{int(h*0.56)} {w},{h} {int(w*0.24)},{h}" '
        'fill="#11A8B2" opacity="0.68"/>'
    )


def _mid_layer_accent(slide_idx: int, w: int, h: int, editorial: bool) -> str:
    if slide_idx == 1:
        cx, cy = int(w * 0.84), int(h * 0.30)
        r = int(min(w, h) * 0.22)
        return (
            f'<g opacity="0.34" stroke="#FFFFFF" fill="none">'
            f'<circle cx="{cx}" cy="{cy}" r="{r}" stroke-width="3.5" stroke-dasharray="18 12"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(r*0.72)}" stroke-width="5"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(r*0.44)}" stroke-width="3"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(r*0.16)}" fill="#FFFFFF" stroke="none" opacity="0.55"/>'
            "</g>"
            f'<rect x="{int(w*-0.04)}" y="{int(h*0.64)}" width="{int(w*0.32)}" height="{int(h*0.18)}" '
            f'rx="28" transform="rotate(-14 {int(w*0.12)} {int(h*0.73)})" fill="#F8A94B" opacity="0.45"/>'
        )
    if slide_idx == 2:
        cx, cy = int(w * 0.88), int(h * 0.27)
        burst_color = "#B8F500" if editorial else "#FF6B7B"
        rays = []
        for idx in range(12):
            angle = idx * 30
            rays.append(
                f'<polygon points="{cx},{cy - int(w*0.22)} {cx + int(w*0.032)},{cy} '
                f'{cx - int(w*0.032)},{cy}" fill="{burst_color}" opacity="0.72" '
                f'transform="rotate({angle} {cx} {cy})"/>'
            )
        return (
            "".join(rays)
            + f'<rect x="{int(w*-0.04)}" y="{int(h*0.72)}" width="{int(w*0.28)}" height="{int(h*0.12)}" '
            f'rx="22" transform="rotate(-10 {int(w*0.10)} {int(h*0.78)})" fill="#B8F500" opacity="0.62"/>'
        )
    if slide_idx == 3:
        cx, cy = int(w * 0.86), int(h * 0.26)
        r = int(min(w, h) * 0.20)
        return (
            f'<g opacity="0.32" stroke="#FFE8A6" fill="none">'
            f'<circle cx="{cx}" cy="{cy}" r="{r}" stroke-width="4"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{int(r*0.68)}" stroke-width="3" stroke-dasharray="14 10"/>'
            "</g>"
            f'<path d="M {-int(w*0.05)} {int(h*0.42)} Q {int(w*0.48)} {int(h*0.22)} {int(w*1.05)} {int(h*0.36)}" '
            'stroke="#FFFFFF" stroke-width="5" stroke-dasharray="18 14" fill="none" opacity="0.34"/>'
            f'<path d="M {-int(w*0.05)} {int(h*0.76)} Q {int(w*0.52)} {int(h*0.64)} {int(w*1.05)} {int(h*0.80)}" '
            'stroke="#FFE08A" stroke-width="4" stroke-dasharray="12 12" fill="none" opacity="0.32"/>'
        )
    if slide_idx == 4:
        beam_color = "#E39B38" if editorial else "#FFF3CC"
        zig_x = int(w * 0.82)
        zig_y = int(h * 0.60)
        step = int(w * 0.045)
        zig = (
            f"M {zig_x} {zig_y} l {step} {-step} l {step} {step} "
            f"l {step} {-step} l {step} {step}"
        )
        return (
            f'<polygon points="{int(w*0.76)},0 {w},0 {int(w*0.44)},{int(h*0.58)} {int(w*0.26)},{int(h*0.58)}" '
            f'fill="{beam_color}" opacity="0.14"/>'
            f'<polygon points="{int(w*0.92)},0 {w},{int(h*0.10)} {int(w*0.62)},{int(h*0.64)} {int(w*0.48)},{int(h*0.64)}" '
            f'fill="{beam_color}" opacity="0.11"/>'
            f'<path d="{zig}" stroke="#FFFFFF" stroke-width="10" stroke-linecap="round" '
            'stroke-linejoin="round" fill="none" opacity="0.48"/>'
            f'<path d="{zig}" transform="translate(0 {int(step*1.35)})" stroke="#B8F500" '
            'stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.62"/>'
        )
    if slide_idx == 5:
        lines = []
        for idx, offset in enumerate([0.24, 0.29, 0.34, 0.66, 0.71, 0.76]):
            y_start = int(h * offset)
            y_end = int(h * (offset - 0.14))
            stroke = "#FFD466" if idx % 2 == 0 else "#FFFFFF"
            lines.append(
                f'<line x1="{-int(w*0.04)}" y1="{y_start}" x2="{int(w*1.04)}" y2="{y_end}" '
                f'stroke="{stroke}" stroke-width="{10 if idx % 3 == 0 else 5}" '
                'stroke-linecap="round" opacity="0.24"/>'
            )
        return "".join(lines)
    cx, cy = int(w * 0.88), int(h * 0.25)
    r = int(min(w, h) * 0.18)
    wave_y = int(h * 0.78)
    return (
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#F6B646" opacity="0.28"/>'
        f'<circle cx="{cx}" cy="{cy}" r="{int(r*0.64)}" fill="#FFE38E" opacity="0.34"/>'
        f'<path d="M 0 {wave_y} Q {int(w*0.25)} {wave_y - 46} {int(w*0.5)} {wave_y} '
        f'T {w} {wave_y}" stroke="#FFFFFF" stroke-width="8" fill="none" opacity="0.30"/>'
        f'<path d="M 0 {wave_y + 38} Q {int(w*0.25)} {wave_y - 8} {int(w*0.5)} {wave_y + 38} '
        f'T {w} {wave_y + 38}" stroke="#B8F500" stroke-width="6" fill="none" opacity="0.34"/>'
    )


def render_background_layers(slide_idx: int, width: int, height: int, editorial: bool) -> str:
    slide = _slide_by_index(slide_idx)
    palette = slide["bg_editorial"] if editorial else slide["bg_vibrant"]
    stops = palette["stops"]
    uid = f"s{slide['index']}-{'ed' if editorial else 'vb'}"

    bg_svg = (
        f'<svg width="100%" height="100%" viewBox="0 0 {width} {height}" '
        'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        f'<linearGradient id="bg-{uid}" x1="0%" y1="6%" x2="100%" y2="94%">'
        f'<stop offset="0%" stop-color="{stops[0]}"/>'
        f'<stop offset="38%" stop-color="{stops[1]}"/>'
        f'<stop offset="72%" stop-color="{stops[2]}"/>'
        f'<stop offset="100%" stop-color="{stops[3]}"/>'
        "</linearGradient>"
        f'<radialGradient id="glow-{uid}" cx="18%" cy="14%" r="64%">'
        f'<stop offset="0%" stop-color="#FFFFFF" stop-opacity="{"0.08" if editorial else "0.18"}"/>'
        '<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>'
        "</radialGradient>"
        f'<linearGradient id="top-scrim-{uid}" x1="0%" y1="0%" x2="0%" y2="30%">'
        f'<stop offset="0%" stop-color="#0B0F19" stop-opacity="{"0.28" if editorial else "0.16"}"/>'
        '<stop offset="100%" stop-color="#0B0F19" stop-opacity="0"/>'
        "</linearGradient>"
        "</defs>"
        f'<rect width="{width}" height="{height}" fill="url(#bg-{uid})"/>'
        f"{_panoramic_wedges(slide['index'], width, height, editorial)}"
        f'<rect width="{width}" height="{height}" fill="url(#glow-{uid})"/>'
        f'<rect width="{width}" height="{height}" fill="url(#top-scrim-{uid})"/>'
        "</svg>"
    )

    mid_svg = (
        f'<svg width="100%" height="100%" viewBox="0 0 {width} {height}" '
        'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">'
        f"{_mid_layer_accent(slide['index'], width, height, editorial)}"
        "</svg>"
    )

    return (
        f'<div class="layer-bg">{bg_svg}{_grain_filter_svg(uid, width, height)}</div>'
        f'<div class="layer-mid">{mid_svg}</div>'
    )


def _prism_svg(kind: str, colors: tuple[str, str, str, str], size: int) -> str:
    c_top, c_left, c_right, c_edge = colors
    if kind == "cone":
        body = (
            f'<polygon points="60,8 14,94 60,112" fill="{c_left}"/>'
            f'<polygon points="60,8 106,94 60,112" fill="{c_right}"/>'
            f'<polygon points="60,8 44,98 60,112" fill="{c_top}" opacity="0.55"/>'
            f'<path d="M60 8 L60 112 M60 8 L14 94 L60 112 L106 94 Z" '
            f'stroke="{c_edge}" stroke-width="1.6" stroke-linejoin="round" fill="none" opacity="0.65"/>'
        )
    elif kind == "octa":
        body = (
            f'<polygon points="60,6 16,60 60,72" fill="{c_top}"/>'
            f'<polygon points="60,6 104,60 60,72" fill="{c_left}"/>'
            f'<polygon points="16,60 60,114 60,72" fill="{c_left}" opacity="0.88"/>'
            f'<polygon points="104,60 60,114 60,72" fill="{c_right}"/>'
            f'<path d="M60 6 L16 60 L60 114 L104 60 Z M16 60 L60 72 L104 60 M60 6 L60 114" '
            f'stroke="{c_edge}" stroke-width="1.5" stroke-linejoin="round" fill="none" opacity="0.65"/>'
        )
    else:
        body = (
            f'<polygon points="62,10 18,46 56,64 104,34" fill="{c_top}"/>'
            f'<polygon points="18,46 56,64 48,112 12,86" fill="{c_left}"/>'
            f'<polygon points="104,34 56,64 48,112 96,82" fill="{c_right}"/>'
            f'<path d="M62 10 L18 46 L56 64 L104 34 Z M18 46 L12 86 L48 112 L96 82 L104 34 M56 64 L48 112" '
            f'stroke="{c_edge}" stroke-width="1.5" stroke-linejoin="round" fill="none" opacity="0.6"/>'
        )
    return (
        f'<svg width="{size}" height="{size}" viewBox="0 0 120 120" '
        f'xmlns="http://www.w3.org/2000/svg">{body}</svg>'
    )


def _prism_elements(slide_idx: int, width: int, height: int, layout_mode: str) -> str:
    scale = 0.88 if layout_mode == "iphone" else (0.76 if layout_mode in ("ipad", "duo_inner") else 0.82)
    big = int(round(width * 0.088 * scale))
    small = int(round(width * 0.058 * scale))
    margin_x = 0.020 if layout_mode in ("ipad", "duo_inner") else 0.028

    specs: dict[int, list[tuple[str, tuple[str, str, str, str], int, str, int]]] = {
        1: [
            ("octa", ("#7CF7FF", "#22C7D6", "#0D7C9E", "#D9FDFF"), big, f"left:{int(width*margin_x)}px;top:{int(height*0.42)}px;", -14),
            ("cube", ("#FFE27A", "#F6B33D", "#C7711C", "#FFF4C4"), small, f"right:{int(width*margin_x)}px;top:{int(height*0.72)}px;", 18),
        ],
        2: [
            ("octa", ("#D9FF54", "#B8F500", "#6FA300", "#F3FFBA"), big, f"right:{int(width*margin_x)}px;top:{int(height*0.74)}px;", 16),
            ("cone", ("#77D3FF", "#2D8BE0", "#1754A8", "#CFEFFF"), small, f"left:{int(width*margin_x)}px;top:{int(height*0.36)}px;", -20),
        ],
        3: [
            ("cone", ("#FFD06B", "#F68E36", "#C84B1F", "#FFF0BE"), big, f"left:{int(width*margin_x)}px;top:{int(height*0.38)}px;", -18),
            ("octa", ("#7AF3E6", "#1BB8B2", "#0D737D", "#D5FFF9"), small, f"right:{int(width*margin_x)}px;top:{int(height*0.75)}px;", 14),
        ],
        4: [
            ("octa", ("#FFE07A", "#F2A83B", "#B9641B", "#FFF5CC"), big, f"left:{int(width*margin_x)}px;top:{int(height*0.40)}px;", -12),
            ("cube", ("#FF8C75", "#E04A38", "#962420", "#FFD4CB"), small, f"right:{int(width*margin_x)}px;top:{int(height*0.74)}px;", 22),
        ],
        5: [
            ("cube", ("#FFB463", "#EE643F", "#AC2B34", "#FFE0BA"), big, f"right:{int(width*margin_x)}px;top:{int(height*0.74)}px;", 15),
            ("cone", ("#FFE47C", "#F4B038", "#B56A14", "#FFF5C8"), small, f"left:{int(width*margin_x)}px;top:{int(height*0.38)}px;", -16),
        ],
        6: [
            ("octa", ("#FFF08A", "#F7B63B", "#C86F1A", "#FFF8D0"), big, f"left:{int(width*margin_x)}px;top:{int(height*0.40)}px;", -14),
            ("cube", ("#7CF7EE", "#19B6BC", "#0C6E7E", "#D6FFF9"), small, f"right:{int(width*margin_x)}px;top:{int(height*0.74)}px;", 18),
        ],
    }

    parts = []
    for kind, colors, size, pos_css, deg in specs.get(slide_idx, specs[1]):
        parts.append(
            f'<div class="prism-wrap" style="{pos_css}transform:rotate({deg}deg);">'
            f"{_prism_svg(kind, colors, size)}</div>"
        )
    return "".join(parts)


def _emoji_base_px(layout_mode: str, width: int) -> tuple[int, int]:
    if layout_mode == "iphone":
        return (188, 166)
    if layout_mode == "duo_outer":
        return (168, 150)
    if layout_mode == "duo_inner":
        return (248, 218)
    return (244, 214)


def _emoji_placements(layout_mode: str, width: int, height: int, is_tall_image: bool) -> list[str]:
    if layout_mode == "iphone":
        top_y = int(height * (0.168 if is_tall_image else 0.190))
        return [
            f"right:{int(width*0.028)}px;top:{top_y}px;",
            f"left:{int(width*0.022)}px;bottom:{int(height*0.028)}px;",
        ]
    if layout_mode == "duo_outer":
        top_y = int(height * (0.152 if is_tall_image else 0.178))
        return [
            f"right:{int(width*0.032)}px;top:{top_y}px;",
            f"left:{int(width*0.024)}px;bottom:{int(height*0.026)}px;",
        ]
    if layout_mode == "duo_inner":
        top_y = int(height * (0.108 if is_tall_image else 0.136))
        return [
            f"right:{int(width*0.038)}px;top:{top_y}px;",
            f"left:{int(width*0.028)}px;bottom:{int(height*0.028)}px;",
        ]
    top_y = int(height * (0.102 if is_tall_image else 0.128))
    return [
        f"right:{int(width*0.038)}px;top:{top_y}px;",
        f"left:{int(width*0.028)}px;bottom:{int(height*0.028)}px;",
    ]


def _render_emoji_stickers(
    chips: list[dict[str, Any]],
    width: int,
    height: int,
    layout_mode: str,
) -> str:
    top_base, bot_base = _emoji_base_px(layout_mode, width)
    first_is_img = bool(chips and chips[0].get("image_path"))
    placements = _emoji_placements(layout_mode, width, height, first_is_img)
    out = []
    for idx, chip in enumerate(chips[:2]):
        base_px = top_base if idx == 0 else bot_base
        scale = float(chip.get("scale", 1.0))
        tilt = float(chip.get("tilt", -8 if idx == 0 else 9))
        size_px = max(72, int(round(base_px * scale)))
        pos_css = placements[idx]
        image_path = chip.get("image_path")
        if image_path:
            uri = _sticker_data_uri(str(image_path))
            out.append(
                f'<div class="emoji-sticker callout-chip" '
                f'style="{pos_css}height:{size_px}px;transform:rotate({tilt}deg);">'
                f'<img class="emoji-sticker__img" src="{uri}" alt="{chip.get("label", "")}"/>'
                "</div>"
            )
            continue
        glyph = str(chip.get("emoji") or "")
        out.append(
            f'<div class="emoji-sticker callout-chip" '
            f'style="{pos_css}font-size:{size_px}px;transform:rotate({tilt}deg);">'
            f"{glyph}</div>"
        )
    return "".join(out)


def _doodle_svg(slide_idx: int, w: int, h: int, editorial: bool) -> str:
    ink = "#FFFFFF"
    accent = "#B8F500" if editorial else "#FFFFFF"
    sw = max(3.0, round(w * 0.0036, 1))

    if slide_idx == 1:
        x0, y0 = int(w * 0.80), int(h * 0.87)
        r = int(w * 0.075)
        body = (
            f'<path d="M {x0} {y0 + r} C {x0 - r} {y0 + int(r*0.2)}, {x0 + int(r*0.4)} {y0 - r}, '
            f'{x0 + r} {y0 - int(r*0.2)} C {x0 + int(r*1.5)} {y0 + int(r*0.5)}, {x0 + int(r*0.4)} {y0 + int(r*1.2)}, '
            f'{x0 + int(r*0.9)} {y0 + int(r*1.55)}" stroke="{ink}" stroke-width="{sw}" '
            'stroke-linecap="round" fill="none" opacity="0.88"/>'
            f'<path d="M {int(w*0.89)} {int(h*0.09)} l 0 -18 M {int(w*0.89)} {int(h*0.09)} l 0 18 '
            f'M {int(w*0.89)} {int(h*0.09)} l -18 0 M {int(w*0.89)} {int(h*0.09)} l 18 0" '
            f'stroke="{ink}" stroke-width="{sw*0.85}" stroke-linecap="round" opacity="0.82"/>'
        )
    elif slide_idx == 2:
        rx, ry = int(w * 0.86), int(h * 0.10)
        L = int(w * 0.036)
        body = (
            f'<g stroke="{accent}" stroke-width="{sw*1.1}" stroke-linecap="round" opacity="0.92">'
            f'<line x1="{rx - L}" y1="{ry - L}" x2="{rx - int(L*0.35)}" y2="{ry - int(L*0.35)}"/>'
            f'<line x1="{rx}" y1="{ry - int(L*1.35)}" x2="{rx}" y2="{ry - int(L*0.45)}"/>'
            f'<line x1="{rx + L}" y1="{ry - L}" x2="{rx + int(L*0.35)}" y2="{ry - int(L*0.35)}"/>'
            "</g>"
            f'<path d="M {int(w*0.86)} {int(h*0.92)} q {int(w*0.06)} {-int(w*0.03)} {int(w*0.10)} {int(w*0.03)}" '
            f'stroke="{ink}" stroke-width="{sw}" stroke-linecap="round" fill="none" opacity="0.75"/>'
        )
    elif slide_idx == 3:
        x1, y1 = int(w * 0.72), int(h * 0.12)
        x2, y2 = int(w * 0.94), int(h * 0.07)
        body = (
            f'<path d="M {x1} {y1} Q {int(w*0.82)} {int(h*0.05)} {x2} {y2}" '
            f'stroke="{ink}" stroke-width="{sw}" stroke-dasharray="12 10" stroke-linecap="round" '
            'fill="none" opacity="0.88"/>'
            f'<polygon points="{x2+16},{y2-8} {x2-14},{y2-14} {x2-6},{y2+10}" fill="{ink}" opacity="0.92"/>'
        )
    elif slide_idx == 4:
        zx, zy = int(w * 0.81), int(h * 0.89)
        s = int(w * 0.028)
        body = (
            f'<path d="M {zx} {zy} l {s} {-s} l {s} {s} l {s} {-s} l {s} {s}" '
            f'stroke="{ink}" stroke-width="{sw*1.05}" stroke-linecap="round" stroke-linejoin="round" '
            'fill="none" opacity="0.88"/>'
            f'<circle cx="{int(w*0.91)}" cy="{int(h*0.09)}" r="{int(w*0.012)}" '
            f'stroke="{accent}" stroke-width="{sw}" fill="none" opacity="0.86"/>'
        )
    elif slide_idx == 5:
        sx, sy = int(w * 0.895), int(h * 0.968)
        L = int(w * 0.082)
        body = (
            f'<path d="M {sx} {sy} Q {sx + int(L*0.55)} {sy - int(L*0.32)} {sx + L} {sy - int(L*0.12)}" '
            f'stroke="{ink}" stroke-width="{sw*1.1}" stroke-linecap="round" fill="none" opacity="0.90"/>'
            f'<path d="M {sx + int(L*0.14)} {sy + int(L*0.20)} Q {sx + int(L*0.64)} {sy - int(L*0.08)} {sx + int(L*1.06)} {sy + int(L*0.06)}" '
            f'stroke="#FFD466" stroke-width="{sw*0.9}" stroke-linecap="round" fill="none" opacity="0.86"/>'
        )
    else:
        cx, cy = int(w * 0.87), int(h * 0.89)
        r = int(w * 0.055)
        body = (
            f'<path d="M {cx - r} {cy + int(r*0.6)} C {cx - r} {cy - r}, {cx + r} {cy - r}, '
            f'{cx + int(r*0.6)} {cy + int(r*0.2)} C {cx + int(r*0.2)} {cy + r}, {cx + int(r*1.2)} {cy + int(r*0.9)}, '
            f'{cx + int(r*1.3)} {cy + int(r*0.3)}" stroke="{ink}" stroke-width="{sw*1.05}" '
            'stroke-linecap="round" fill="none" opacity="0.90"/>'
            f'<circle cx="{int(w*0.90)}" cy="{int(h*0.09)}" r="{int(w*0.018)}" stroke="{accent}" '
            f'stroke-width="{sw}" fill="none" opacity="0.88"/>'
        )

    return (
        f'<svg width="100%" height="100%" viewBox="0 0 {w} {h}" '
        f'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">{body}</svg>'
    )


def render_foreground_accents(
    slide_idx: int,
    width: int,
    height: int,
    editorial: bool,
    chips: list[dict[str, Any]],
    layout_mode: str,
) -> str:
    slide = _slide_by_index(slide_idx)
    active_chips = chips if chips is not None else slide["chips"]
    prisms_html = _prism_elements(slide["index"], width, height, layout_mode)
    stickers_html = _render_emoji_stickers(active_chips, width, height, layout_mode)
    doodle_html = _doodle_svg(slide["index"], width, height, editorial)
    return (
        f'<div class="layer-fg">{prisms_html}{stickers_html}</div>'
        f'<div class="layer-doodle">{doodle_html}</div>'
    )
