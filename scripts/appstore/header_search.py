from __future__ import annotations

import base64
from dataclasses import dataclass
from pathlib import Path

from . import hardware, screens, tokens


@dataclass(frozen=True)
class EmojiAccent:
    glyph: str
    size: int
    left: int
    top: int
    rotate: int


@dataclass(frozen=True)
class HeaderSearchSpec:
    key: str
    filename: str
    debug_filename: str
    width: int
    height: int
    label: str
    copy_left: int
    copy_top: int
    copy_max_w: int
    line1_px: int
    line2_px: int
    support_px: int
    support_gap: int
    front_w: int
    front_h: int
    front_left: int
    front_top: int
    back_w: int
    back_h: int
    back_left: int
    back_top: int
    emojis: tuple[EmojiAccent, ...]
    prism_left: tuple[int, int, int]
    prism_right: tuple[int, int, int]
    show_header_chrome_debug: bool
    show_search_crop_debug: bool


HEADER_SEARCH_SPECS: dict[str, HeaderSearchSpec] = {
    "universal": HeaderSearchSpec(
        key="universal",
        filename="universal-5244x2950.png",
        debug_filename="debug-universal-safe-zone.png",
        width=5244,
        height=2950,
        label="UNIVERSAL 16:9 (SEARCH 3:2 + PRODUCT HEADER)",
        copy_left=490,
        copy_top=1210,
        copy_max_w=2240,
        line1_px=262,
        line2_px=216,
        support_px=116,
        support_gap=52,
        front_w=1140,
        front_h=2356,
        front_left=2920,
        front_top=600,
        back_w=980,
        back_h=2026,
        back_left=3880,
        back_top=1160,
        emojis=(
            EmojiAccent("🎟️", 236, 2660, 680, -12),
            EmojiAccent("✈️", 214, 3980, 640, 10),
            EmojiAccent("⚽", 200, 2680, 2380, -8),
            EmojiAccent("🌴", 232, 4540, 2260, 12),
        ),
        prism_left=(490, 2560, 146),
        prism_right=(4100, 260, 114),
        show_header_chrome_debug=True,
        show_search_crop_debug=True,
    ),
    "header": HeaderSearchSpec(
        key="header",
        filename="header-3840x1646.png",
        debug_filename="debug-header-safe-zone.png",
        width=3840,
        height=1646,
        label="PRODUCT PAGE HEADER 21:9",
        copy_left=380,
        copy_top=635,
        copy_max_w=1600,
        line1_px=182,
        line2_px=152,
        support_px=82,
        support_gap=34,
        front_w=790,
        front_h=1632,
        front_left=2140,
        front_top=320,
        back_w=700,
        back_h=1448,
        back_left=2830,
        back_top=650,
        emojis=(
            EmojiAccent("🎟️", 168, 1950, 340, -12),
            EmojiAccent("✈️", 156, 2900, 320, 10),
            EmojiAccent("⚽", 148, 1970, 1360, -8),
            EmojiAccent("🌴", 174, 3480, 1240, 12),
        ),
        prism_left=(350, 1410, 108),
        prism_right=(3100, 120, 86),
        show_header_chrome_debug=True,
        show_search_crop_debug=False,
    ),
    "search": HeaderSearchSpec(
        key="search",
        filename="search-3840x2560.png",
        debug_filename="debug-search-safe-zone.png",
        width=3840,
        height=2560,
        label="SEARCH RESULTS CARD 3:2",
        copy_left=240,
        copy_top=640,
        copy_max_w=1720,
        line1_px=224,
        line2_px=188,
        support_px=104,
        support_gap=58,
        front_w=960,
        front_h=1985,
        front_left=2080,
        front_top=260,
        back_w=840,
        back_h=1736,
        back_left=2820,
        back_top=640,
        emojis=(
            EmojiAccent("🎟️", 206, 1880, 280, -12),
            EmojiAccent("✈️", 188, 2940, 270, 10),
            EmojiAccent("⚽", 178, 1910, 1990, -8),
            EmojiAccent("🌴", 204, 3440, 1890, 12),
        ),
        prism_left=(260, 2120, 132),
        prism_right=(3200, 150, 104),
        show_header_chrome_debug=False,
        show_search_crop_debug=False,
    ),
}


def _file_data_uri(path: Path) -> str:
    mime = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    raw = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{raw}"


def _billboard_backdrop_svg(spec: HeaderSearchSpec) -> str:
    w, h = spec.width, spec.height
    cx = spec.front_left + spec.front_w * 0.56
    cy = spec.front_top + spec.front_h * 0.42
    r1 = int(h * 0.34)
    r2 = int(h * 0.48)
    r3 = int(h * 0.64)
    doodle_sw = max(6, int(round(w * 0.0022)))
    return f"""
    <svg class="hs-backdrop-svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}"
         preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="hsCoralGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#D94436"/>
          <stop offset="48%" stop-color="#E85D3F"/>
          <stop offset="100%" stop-color="#C83847"/>
        </linearGradient>
        <linearGradient id="hsAzureWedge" x1="15%" y1="0%" x2="95%" y2="100%">
          <stop offset="0%" stop-color="#2E93E6"/>
          <stop offset="56%" stop-color="#227CD4"/>
          <stop offset="100%" stop-color="#1B6EC2"/>
        </linearGradient>
        <radialGradient id="hsAmberHalo" cx="{cx / w:.3f}" cy="{cy / h:.3f}" r="0.46">
          <stop offset="0%" stop-color="#F29F38" stop-opacity="0.62"/>
          <stop offset="52%" stop-color="#F6B64B" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#F29F38" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="hsCopyGlow" cx="0.24" cy="0.48" r="0.42">
          <stop offset="0%" stop-color="#FF7F5C" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="#D94436" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="hsLeftContrast" x1="0%" y1="0%" x2="62%" y2="0%">
          <stop offset="0%" stop-color="#1C0E16" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#1C0E16" stop-opacity="0"/>
        </linearGradient>
        <filter id="hsGrain">
          <feTurbulence type="fractalNoise" baseFrequency="0.68" numOctaves="3" stitchTiles="stitch"/>
          <feColorMatrix type="saturate" values="0"/>
        </filter>
      </defs>

      <rect width="{w}" height="{h}" fill="url(#hsCoralGrad)"/>
      <polygon points="0,0 {int(w * 0.44)},0 {int(w * 0.24)},{h} 0,{h}" fill="#C8352C" opacity="0.42"/>
      <polygon points="{int(w * 0.56)},0 {w},0 {w},{h} {int(w * 0.36)},{h}" fill="url(#hsAzureWedge)"/>
      <polygon points="{int(w * 0.47)},0 {int(w * 0.61)},0 {int(w * 0.42)},{h} {int(w * 0.31)},{h}"
               fill="#F29F38" opacity="0.30"/>
      <rect width="{w}" height="{h}" fill="url(#hsCopyGlow)"/>
      <rect width="{w}" height="{h}" fill="url(#hsAmberHalo)"/>
      <rect width="{w}" height="{h}" fill="url(#hsLeftContrast)"/>

      <g fill="none" stroke="#FFFFFF" stroke-linecap="round">
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r1}" stroke-opacity="0.26" stroke-width="{max(4, doodle_sw // 2)}"/>
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r2}" stroke-opacity="0.20" stroke-width="{max(4, doodle_sw // 2)}" stroke-dasharray="28 22"/>
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r3}" stroke-opacity="0.13" stroke-width="{max(3, doodle_sw // 3)}"/>
      </g>

      <path d="M {int(w * 0.05)} {int(h * 0.88)} C {int(w * 0.10)} {int(h * 0.81)}, {int(w * 0.16)} {int(h * 0.94)}, {int(w * 0.22)} {int(h * 0.85)} S {int(w * 0.30)} {int(h * 0.91)}, {int(w * 0.34)} {int(h * 0.84)}"
            fill="none" stroke="#FFFFFF" stroke-opacity="0.56" stroke-width="{doodle_sw}" stroke-linecap="round"/>

      <path d="M {int(w * 0.46)} {int(h * 0.15)} Q {int(w * 0.56)} {int(h * 0.08)} {int(w * 0.66)} {int(h * 0.14)}"
            fill="none" stroke="#FFFFFF" stroke-opacity="0.50" stroke-width="{max(5, doodle_sw - 2)}"
            stroke-dasharray="22 18" stroke-linecap="round"/>

      <rect width="{w}" height="{h}" filter="url(#hsGrain)" opacity="0.028"/>
    </svg>
    """


def _prism_svg(variant: str, size: int) -> str:
    if variant == "cyan":
        body = (
            '<polygon points="60,6 16,60 60,72" fill="#8BF8FF"/>'
            '<polygon points="60,6 104,60 60,72" fill="#25CAEA"/>'
            '<polygon points="16,60 60,114 60,72" fill="#18A9D6"/>'
            '<polygon points="104,60 60,114 60,72" fill="#0B6AA8"/>'
            '<path d="M60 6 L16 60 L60 114 L104 60 Z M16 60 L60 72 L104 60 M60 6 L60 114" '
            'stroke="#DDFEFF" stroke-width="1.6" stroke-linejoin="round" fill="none" opacity="0.72"/>'
        )
    else:
        body = (
            '<polygon points="62,10 18,46 56,64 104,34" fill="#FFF09A"/>'
            '<polygon points="18,46 56,64 48,112 12,86" fill="#F8B43C"/>'
            '<polygon points="104,34 56,64 48,112 96,82" fill="#D46E1B"/>'
            '<path d="M62 10 L18 46 L56 64 L104 34 Z M18 46 L12 86 L48 112 L96 82 L104 34 M56 64 L48 112" '
            'stroke="#FFF9DA" stroke-width="1.6" stroke-linejoin="round" fill="none" opacity="0.72"/>'
        )
    return (
        f'<svg width="{size}" height="{size}" viewBox="0 0 120 120" '
        f'xmlns="http://www.w3.org/2000/svg">{body}</svg>'
    )


def _accents_html(spec: HeaderSearchSpec) -> str:
    parts: list[str] = []
    pl_x, pl_y, pl_s = spec.prism_left
    pr_x, pr_y, pr_s = spec.prism_right
    parts.append(
        f'<div class="hs-prism" style="left:{pl_x}px;top:{pl_y}px;transform:rotate(-16deg);">'
        f"{_prism_svg('cyan', pl_s)}</div>"
    )
    parts.append(
        f'<div class="hs-prism" style="left:{pr_x}px;top:{pr_y}px;transform:rotate(18deg);">'
        f"{_prism_svg('gold', pr_s)}</div>"
    )
    for accent in spec.emojis:
        parts.append(
            f'<div class="hs-emoji" style="left:{accent.left}px;top:{accent.top}px;'
            f'font-size:{accent.size}px;transform:rotate({accent.rotate}deg);">{accent.glyph}</div>'
        )
    return "\n".join(parts)


def _debug_overlay_html(spec: HeaderSearchSpec) -> str:
    w, h = spec.width, spec.height
    overlays: list[str] = []
    if spec.show_search_crop_debug:
        crop_w = int(round(h * 1.5))
        crop_x = (w - crop_w) // 2
        overlays.append(
            f'<div class="hs-dbg-crop" style="left:{crop_x}px;width:{crop_w}px;height:{h}px;">'
            f'<span class="hs-dbg-tag" style="top:34px;left:24px;background:#007AFF;">'
            f"3:2 SEARCH VISIBLE WINDOW ({crop_w}×{h} @ x={crop_x}..{crop_x + crop_w})</span></div>"
        )
    if spec.show_header_chrome_debug:
        fade_h = int(round(h * 0.19))
        btn_d = int(round(h * 0.18))
        btn_y = int(round(h * 0.195))
        btn_x = int(round(w * 0.042))
        di_w = int(round(w * 0.27))
        di_h = int(round(h * 0.135))
        overlays.append(
            f'<div class="hs-dbg-top-fade" style="height:{fade_h}px;"></div>'
            f'<div class="hs-dbg-circle" style="left:{btn_x}px;top:{btn_y}px;width:{btn_d}px;height:{btn_d}px;">&lt;</div>'
            f'<div class="hs-dbg-circle" style="right:{btn_x}px;top:{btn_y}px;width:{btn_d}px;height:{btn_d}px;">↑</div>'
            f'<div class="hs-dbg-di" style="top:{int(h * 0.055)}px;width:{di_w}px;height:{di_h}px;">DYNAMIC ISLAND</div>'
        )
    overlays.append(
        f'<div class="hs-dbg-banner">{spec.label} ({w}×{h})</div>'
    )
    return f'<div class="hs-debug-layer">{"".join(overlays)}</div>'


def _billboard_css(spec: HeaderSearchSpec) -> str:
    badge_pad_y = max(14, int(round(spec.line1_px * 0.085)))
    badge_pad_x = max(28, int(round(spec.line1_px * 0.175)))
    badge_radius = max(18, int(round(spec.line1_px * 0.105)))
    line2_gap = max(16, int(round(spec.line1_px * 0.095)))
    return f"""
    html, body {{
        margin: 0;
        padding: 0;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        background: #D94436;
        -webkit-font-smoothing: antialiased;
        text-rendering: geometricPrecision;
    }}
    .hs-billboard {{
        position: relative;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        isolation: isolate;
    }}
    .hs-backdrop-svg {{
        position: absolute;
        inset: 0;
        z-index: 1;
        display: block;
    }}
    .hs-copy {{
        position: absolute;
        left: {spec.copy_left}px;
        top: {spec.copy_top}px;
        max-width: {spec.copy_max_w}px;
        z-index: 25;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
    }}
    .hs-h1 {{
        margin: 0;
        font-family: 'Inter', 'SFPro', sans-serif;
        font-weight: 900;
        letter-spacing: -0.036em;
        line-height: 1.02;
        color: #FFFFFF;
    }}
    .hs-line1 {{
        display: block;
        font-size: {spec.line1_px}px;
    }}
    .hs-line1 .lime-badge {{
        display: inline-block;
        padding: {badge_pad_y}px {badge_pad_x}px {int(badge_pad_y * 1.15)}px {badge_pad_x}px;
        border-radius: {badge_radius}px;
        background: linear-gradient(180deg, #C7FF14 0%, #B8F500 58%, #A9E600 100%);
        color: #0B0D10;
        text-shadow: none;
        transform: rotate(-2deg);
        box-shadow:
            0 24px 54px rgba(10, 14, 24, 0.34),
            0 8px 20px rgba(10, 14, 24, 0.20),
            inset 0 3px 0 rgba(255, 255, 255, 0.50);
    }}
    .hs-line2 {{
        display: block;
        margin-top: {line2_gap}px;
        font-size: {spec.line2_px}px;
        color: #FFFFFF;
        text-shadow: 0 12px 38px rgba(10, 14, 24, 0.34);
        white-space: nowrap;
    }}
    .hs-support {{
        margin: {spec.support_gap}px 0 0 0;
        font-family: 'Inter', 'SFPro', sans-serif;
        font-size: {spec.support_px}px;
        font-weight: 700;
        line-height: 1.24;
        letter-spacing: -0.018em;
        color: rgba(255, 255, 255, 0.96);
        text-shadow: 0 8px 26px rgba(10, 14, 24, 0.30);
    }}
    .hs-support-line {{
        display: block;
        white-space: nowrap;
    }}
    .hs-phone-back {{
        position: absolute;
        left: {spec.back_left}px;
        top: {spec.back_top}px;
        width: {spec.back_w}px;
        height: {spec.back_h}px;
        z-index: 12;
        transform-origin: center center;
        transform: rotate(7deg);
        filter: drop-shadow(0 44px 86px rgba(7, 11, 22, 0.48));
    }}
    .hs-phone-front {{
        position: absolute;
        left: {spec.front_left}px;
        top: {spec.front_top}px;
        width: {spec.front_w}px;
        height: {spec.front_h}px;
        z-index: 20;
        transform-origin: center center;
        transform: rotate(-5deg);
        filter: drop-shadow(0 58px 108px rgba(6, 10, 20, 0.56));
    }}
    .hs-accents {{
        position: absolute;
        inset: 0;
        z-index: 30;
        pointer-events: none;
    }}
    .hs-emoji {{
        position: absolute;
        font-family: 'Apple Color Emoji', sans-serif;
        line-height: 1;
        filter:
            drop-shadow(0 28px 40px rgba(7, 11, 22, 0.42))
            drop-shadow(0 8px 16px rgba(7, 11, 22, 0.24));
    }}
    .hs-prism {{
        position: absolute;
        filter: drop-shadow(0 22px 36px rgba(7, 11, 22, 0.36));
    }}
    .hs-debug-layer {{
        position: absolute;
        inset: 0;
        z-index: 90;
        pointer-events: none;
    }}
    .hs-dbg-crop {{
        position: absolute;
        top: 0;
        box-sizing: border-box;
        border-left: 8px dashed #007AFF;
        border-right: 8px dashed #007AFF;
    }}
    .hs-dbg-tag {{
        position: absolute;
        color: #FFFFFF;
        font-family: 'Inter', sans-serif;
        font-size: 36px;
        font-weight: 800;
        padding: 12px 24px;
        border-radius: 14px;
        white-space: nowrap;
    }}
    .hs-dbg-top-fade {{
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.65) 0%, rgba(255, 255, 255, 0) 100%);
        border-bottom: 4px dashed rgba(255, 45, 85, 0.72);
    }}
    .hs-dbg-circle {{
        position: absolute;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.85);
        border: 6px dashed #FF2D55;
        color: #111317;
        font-family: 'Inter', sans-serif;
        font-size: 96px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: center;
    }}
    .hs-dbg-di {{
        position: absolute;
        left: 50%;
        transform: translateX(-50%);
        border-radius: 999px;
        background: rgba(11, 13, 16, 0.90);
        border: 5px dashed #FF2D55;
        color: #FFFFFF;
        font-family: 'Inter', sans-serif;
        font-size: 32px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: center;
    }}
    .hs-dbg-banner {{
        position: absolute;
        bottom: 24px;
        right: 28px;
        background: rgba(11, 13, 16, 0.86);
        color: #B8F500;
        font-family: 'Inter', sans-serif;
        font-size: 30px;
        font-weight: 800;
        padding: 10px 22px;
        border-radius: 12px;
    }}
    """


def render_header_search_html(
    variant: str,
    project_root: str,
    debug_safe_zone: bool = False,
) -> str:
    spec = HEADER_SEARCH_SPECS[variant]

    front_screen = screens.render_screen(1, "header_clean", project_root)
    back_screen = screens.render_screen(6, "header_clean", project_root)

    front_phone = hardware.render_device_frame(
        "iphone_pro_di",
        front_screen,
        spec.front_w,
        spec.front_h,
        show_status_bar=True,
        status_bar_bg="#EFF4EC",
    )
    back_phone = hardware.render_device_frame(
        "iphone_pro_di",
        back_screen,
        spec.back_w,
        spec.back_h,
        show_status_bar=True,
        status_bar_bg="#FFFFFF",
    )

    debug_html = _debug_overlay_html(spec) if debug_safe_zone else ""

    return f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width={spec.width}, initial-scale=1.0" />
<style>
{tokens.BASE_CSS(project_root)}
{hardware.HARDWARE_CSS()}
{screens.SCREENS_CSS()}
{_billboard_css(spec)}
</style>
</head>
<body>
  <main class="hs-billboard" data-variant="{spec.key}">
    {_billboard_backdrop_svg(spec)}
    <header class="hs-copy">
      <h1 class="hs-h1">
        <span class="hs-line1"><span class="lime-badge tilt-l">Wydarzenia</span></span>
        <span class="hs-line2">w Twoim mieście</span>
      </h1>
      <p class="hs-support">
        <span class="hs-support-line">Koncerty, kino i bilety.</span>
        <span class="hs-support-line">City-Break, mecze, Wakacje!</span>
      </p>
    </header>
    <div class="hs-phone-back">{back_phone}</div>
    <div class="hs-phone-front">{front_phone}</div>
    <div class="hs-accents">{_accents_html(spec)}</div>
    {debug_html}
  </main>
</body>
</html>
"""


def render_asc_preview_html(
    universal_png: Path,
    project_root: str,
) -> str:
    root = Path(project_root)
    banner_uri = _file_data_uri(universal_png)
    icon_uri = _file_data_uri(root / "site" / "assets" / "logo.png")
    slide1_path = root / "_internal" / "appstore-assets" / "iphone-dynamic-island" / "01-wydarzenia-mapa.png"
    slide2_path = root / "_internal" / "appstore-assets" / "iphone-dynamic-island" / "02-rok-do-przodu.png"
    slide1_uri = _file_data_uri(slide1_path) if slide1_path.exists() else banner_uri
    slide2_uri = _file_data_uri(slide2_path) if slide2_path.exists() else banner_uri

    return f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=2200, initial-scale=1.0" />
<style>
{tokens.BASE_CSS(project_root)}
html, body {{
    margin: 0;
    padding: 0;
    width: 2200px;
    height: 1500px;
    background: #F4F5F8;
    font-family: 'SFPro', 'Inter', -apple-system, sans-serif;
    color: #111317;
}}
.asc-stage {{
    width: 2200px;
    height: 1500px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 32px;
    padding: 40px 64px;
}}
.asc-title-bar {{
    display: flex;
    align-items: center;
    gap: 24px;
    font-family: 'Inter', sans-serif;
    font-size: 30px;
    font-weight: 800;
    color: #1D222B;
}}
.asc-title-pill {{
    background: #0B0D10;
    color: #B8F500;
    font-size: 20px;
    font-weight: 800;
    padding: 8px 18px;
    border-radius: 999px;
}}
.asc-columns {{
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 120px;
}}
.asc-col {{
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 20px;
}}
.asc-col-label {{
    font-family: 'Inter', sans-serif;
    font-size: 24px;
    font-weight: 700;
    color: #525B6B;
}}
.asc-phone {{
    position: relative;
    width: 600px;
    height: 1240px;
    border-radius: 86px;
    background: #14161A;
    padding: 18px;
    box-shadow: 0 36px 80px rgba(10, 15, 28, 0.22);
}}
.asc-screen {{
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 70px;
    background: #FFFFFF;
    overflow: hidden;
    display: flex;
    flex-direction: column;
}}
.asc-di {{
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translateX(-50%);
    width: 158px;
    height: 44px;
    border-radius: 999px;
    background: #0B0D10;
    z-index: 40;
}}
.asc-search-top {{
    padding: 84px 28px 20px;
    display: flex;
    align-items: center;
    gap: 14px;
}}
.asc-search-bar {{
    flex: 1;
    height: 54px;
    border-radius: 999px;
    background: #FFFFFF;
    border: 1.5px solid #E5E7EB;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.05);
    display: flex;
    align-items: center;
    padding: 0 20px;
    gap: 12px;
    font-size: 22px;
    font-weight: 500;
    color: #1D222B;
}}
.asc-close-btn {{
    width: 54px;
    height: 54px;
    border-radius: 50%;
    background: #FFFFFF;
    border: 1.5px solid #E5E7EB;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 26px;
    color: #1D222B;
}}
.asc-app-row {{
    padding: 16px 28px 18px;
    display: flex;
    align-items: center;
    gap: 18px;
}}
.asc-app-icon {{
    width: 82px;
    height: 82px;
    border-radius: 20px;
    object-fit: cover;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.14);
}}
.asc-app-meta {{
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
}}
.asc-app-name {{
    font-size: 23px;
    font-weight: 700;
    color: #111317;
}}
.asc-app-sub {{
    font-size: 17px;
    color: #7A8291;
}}
.asc-stars {{
    font-size: 16px;
    color: #8E95A2;
    letter-spacing: 2px;
}}
.asc-get-btn {{
    background: #EDF3FF;
    color: #007AFF;
    font-size: 21px;
    font-weight: 700;
    padding: 10px 26px;
    border-radius: 999px;
}}
.asc-dev-line {{
    padding: 0 28px 16px;
    font-size: 15px;
    color: #8A92A0;
}}
.asc-search-card {{
    margin: 0 28px;
    width: 508px;
    height: 339px;
    border-radius: 24px;
    overflow: hidden;
    box-shadow: 0 8px 22px rgba(10, 16, 28, 0.12);
}}
.asc-search-card img {{
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    display: block;
}}
.asc-skeleton {{
    padding: 46px 28px 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
    opacity: 0.45;
}}
.asc-skel-row {{
    display: flex;
    align-items: center;
    gap: 16px;
}}
.asc-skel-box {{
    width: 72px;
    height: 72px;
    border-radius: 18px;
    background: #DCE0E7;
}}
.asc-skel-lines {{
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
}}
.asc-skel-line {{
    height: 16px;
    border-radius: 8px;
    background: #DCE0E7;
}}
.asc-skel-shots {{
    display: flex;
    gap: 14px;
}}
.asc-skel-shot {{
    flex: 1;
    height: 290px;
    border-radius: 18px;
    background: #DCE0E7;
}}
.asc-header-hero {{
    position: relative;
    width: 564px;
    height: 318px;
    overflow: hidden;
    flex-shrink: 0;
}}
.asc-header-hero img {{
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    display: block;
}}
.asc-header-top-fade {{
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 92px;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0.72) 48%, rgba(255, 255, 255, 0) 100%);
    z-index: 10;
}}
.asc-nav-circle {{
    position: absolute;
    top: 64px;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.88);
    backdrop-filter: blur(12px);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.14);
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 28px;
    font-weight: 700;
    color: #1D222B;
}}
.asc-nav-left {{ left: 24px; }}
.asc-nav-right {{ right: 24px; }}
.asc-pp-info {{
    padding: 28px 28px 22px;
    display: flex;
    align-items: center;
    gap: 22px;
}}
.asc-pp-icon {{
    width: 132px;
    height: 132px;
    border-radius: 30px;
    object-fit: cover;
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.16);
}}
.asc-pp-meta {{
    display: flex;
    flex-direction: column;
    gap: 8px;
}}
.asc-pp-name {{
    font-size: 30px;
    font-weight: 700;
}}
.asc-pp-sub {{
    font-size: 20px;
    color: #7A8291;
}}
.asc-pp-get {{
    margin-top: 10px;
    align-self: flex-start;
    background: #007AFF;
    color: #FFFFFF;
    font-size: 22px;
    font-weight: 700;
    padding: 10px 30px;
    border-radius: 999px;
}}
.asc-pp-stats {{
    margin: 6px 28px 22px;
    padding: 18px 0;
    border-top: 1px solid #ECEEF2;
    border-bottom: 1px solid #ECEEF2;
    display: flex;
    justify-content: space-between;
    text-align: center;
}}
.asc-stat {{
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
}}
.asc-stat-k {{
    font-size: 13px;
    font-weight: 700;
    color: #8A92A0;
}}
.asc-stat-v {{
    font-size: 21px;
    font-weight: 700;
    color: #525B6B;
}}
.asc-pp-shots {{
    padding: 0 28px;
    display: flex;
    gap: 18px;
}}
.asc-pp-shot {{
    width: 286px;
    height: 520px;
    border-radius: 26px;
    overflow: hidden;
    flex-shrink: 0;
    box-shadow: 0 8px 20px rgba(10, 16, 28, 0.12);
}}
.asc-pp-shot img {{
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
}}
.asc-tabbar {{
    position: absolute;
    left: 24px;
    right: 24px;
    bottom: 24px;
    height: 82px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.90);
    backdrop-filter: blur(18px);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
    display: flex;
    align-items: center;
    justify-content: space-around;
    font-size: 14px;
    font-weight: 600;
    color: #4A515E;
    z-index: 30;
}}
.asc-tabbar .active {{
    color: #007AFF;
    background: rgba(0, 122, 255, 0.12);
    padding: 12px 22px;
    border-radius: 999px;
}}
</style>
</head>
<body>
  <main class="asc-stage">
    <div class="asc-title-bar">
      <span class="asc-title-pill">LIVE ASC DEVICE PREVIEW SIMULATION</span>
      <span>universal-5244x2950.png — Search Results (3:2) &amp; Product Page Header (16:9)</span>
    </div>
    <div class="asc-columns">
      <section class="asc-col">
        <div class="asc-col-label">App Store Search Results (3:2 Card)</div>
        <div class="asc-phone">
          <div class="asc-screen">
            <div class="asc-di"></div>
            <div class="asc-search-top">
              <div class="asc-search-bar"><span>🔍</span><span>Pan Peryskop</span></div>
              <div class="asc-close-btn">✕</div>
            </div>
            <div class="asc-app-row">
              <img class="asc-app-icon" src="{icon_uri}" alt="" />
              <div class="asc-app-meta">
                <div class="asc-app-name">Pan Peryskop</div>
                <div class="asc-app-sub">W Twoim Mieście!</div>
                <div class="asc-stars">★★★★★</div>
              </div>
              <div class="asc-get-btn">Pobierz</div>
            </div>
            <div class="asc-dev-line">👤 Chris Blaszczyk</div>
            <div class="asc-search-card">
              <img src="{banner_uri}" alt="" />
            </div>
            <div class="asc-skeleton">
              <div class="asc-skel-row">
                <div class="asc-skel-box"></div>
                <div class="asc-skel-lines">
                  <div class="asc-skel-line" style="width:45%;"></div>
                  <div class="asc-skel-line" style="width:68%;"></div>
                </div>
              </div>
              <div class="asc-skel-shots">
                <div class="asc-skel-shot"></div>
                <div class="asc-skel-shot"></div>
                <div class="asc-skel-shot"></div>
              </div>
            </div>
            <div class="asc-tabbar">
              <span>Dzisiaj</span><span>Gry</span><span>Aplikacje</span><span>Arcade</span><span class="active">Szukaj</span>
            </div>
          </div>
        </div>
      </section>

      <section class="asc-col">
        <div class="asc-col-label">App Store Product Page Header (iPhone)</div>
        <div class="asc-phone">
          <div class="asc-screen">
            <div class="asc-di"></div>
            <div class="asc-header-hero">
              <img src="{banner_uri}" alt="" />
              <div class="asc-header-top-fade"></div>
              <div class="asc-nav-circle asc-nav-left">‹</div>
              <div class="asc-nav-circle asc-nav-right">↑</div>
            </div>
            <div class="asc-pp-info">
              <img class="asc-pp-icon" src="{icon_uri}" alt="" />
              <div class="asc-pp-meta">
                <div class="asc-pp-name">Pan Peryskop</div>
                <div class="asc-pp-sub">W Twoim Mieście!</div>
                <div class="asc-pp-get">Pobierz</div>
              </div>
            </div>
            <div class="asc-pp-stats">
              <div class="asc-stat"><span class="asc-stat-k">OCENY</span><span class="asc-stat-v">4,9 ★</span></div>
              <div class="asc-stat"><span class="asc-stat-k">WIEK</span><span class="asc-stat-v">4+</span></div>
              <div class="asc-stat"><span class="asc-stat-k">DEWELOPER</span><span class="asc-stat-v">Chris Blaszczyk</span></div>
            </div>
            <div class="asc-pp-shots">
              <div class="asc-pp-shot"><img src="{slide1_uri}" alt="" /></div>
              <div class="asc-pp-shot"><img src="{slide2_uri}" alt="" /></div>
            </div>
            <div class="asc-tabbar">
              <span>Dzisiaj</span><span>Gry</span><span class="active">Aplikacje</span><span>Arcade</span><span>Szukaj</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  </main>
</body>
</html>
"""
