from __future__ import annotations

from dataclasses import dataclass

from . import hardware, screens, tokens


@dataclass(frozen=True)
class HeaderSearchSpec:
    key: str
    filename: str
    debug_filename: str
    width: int
    height: int
    safe_x: int
    safe_y: int
    safe_w: int
    safe_h: int
    label: str


HEADER_SEARCH_SPECS: dict[str, HeaderSearchSpec] = {
    "universal": HeaderSearchSpec(
        key="universal",
        filename="universal-5244x2950.png",
        debug_filename="debug-universal-safe-zone.png",
        width=5244,
        height=2950,
        safe_x=1921,
        safe_y=660,
        safe_w=1402,
        safe_h=962,
        label="UNIVERSAL 16:9 ART SAFE AREA",
    ),
    "header": HeaderSearchSpec(
        key="header",
        filename="header-3840x1646.png",
        debug_filename="debug-header-safe-zone.png",
        width=3840,
        height=1646,
        safe_x=1097,
        safe_y=493,
        safe_w=1646,
        safe_h=661,
        label="HEADER 21:9 ART SAFE AREA",
    ),
    "search": HeaderSearchSpec(
        key="search",
        filename="search-3840x2560.png",
        debug_filename="debug-search-safe-zone.png",
        width=3840,
        height=2560,
        safe_x=836,
        safe_y=765,
        safe_w=2168,
        safe_h=1030,
        label="SEARCH 3:2 ART SAFE AREA",
    ),
}

STAGE_W = 1400
STAGE_H = 940
PHONE_W = 896
PHONE_H = 1852


def _auxiliary_topology_svg(spec: HeaderSearchSpec) -> str:
    cx = spec.safe_x + spec.safe_w / 2
    cy = spec.safe_y + spec.safe_h / 2
    bottom_start = spec.safe_y + spec.safe_h
    return f"""
    <svg class="hs-topology-svg" viewBox="0 0 {spec.width} {spec.height}"
         width="{spec.width}" height="{spec.height}"
         preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="hsBgGrad" x1="0%" y1="12%" x2="100%" y2="18%">
          <stop offset="0%" stop-color="#D94436"/>
          <stop offset="48%" stop-color="#E87A3E"/>
          <stop offset="100%" stop-color="#2B8CE0"/>
        </linearGradient>
        <radialGradient id="hsUpperGlow" cx="{cx / spec.width:.3f}" cy="{cy / spec.height:.3f}" r="0.46">
          <stop offset="0%" stop-color="#FFD08A" stop-opacity="0.34"/>
          <stop offset="48%" stop-color="#FF9A5C" stop-opacity="0.10"/>
          <stop offset="100%" stop-color="#161D29" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="hsTwilightScrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#161D29" stop-opacity="0"/>
          <stop offset="{max(0.28, (bottom_start - spec.height * 0.14) / spec.height):.3f}" stop-color="#161D29" stop-opacity="0.06"/>
          <stop offset="{(bottom_start - 40) / spec.height:.3f}" stop-color="#161D29" stop-opacity="0.88"/>
          <stop offset="{min(0.95, (bottom_start + 120) / spec.height):.3f}" stop-color="#161D29" stop-opacity="0.98"/>
          <stop offset="100%" stop-color="#0E141E" stop-opacity="1"/>
        </linearGradient>
        <filter id="hsGrain">
          <feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" stitchTiles="stitch"/>
          <feColorMatrix type="saturate" values="0"/>
        </filter>
      </defs>

      <rect width="{spec.width}" height="{spec.height}" fill="url(#hsBgGrad)"/>
      <polygon points="0,0 {int(spec.width * 0.42)},0 {int(spec.width * 0.26)},{spec.height} 0,{spec.height}"
               fill="#C7342E" opacity="0.28"/>
      <polygon points="{int(spec.width * 0.62)},0 {spec.width},0 {spec.width},{spec.height} {int(spec.width * 0.48)},{spec.height}"
               fill="#1B6EC6" opacity="0.26"/>
      <rect width="{spec.width}" height="{spec.height}" fill="url(#hsUpperGlow)"/>

      <g stroke="#FFFFFF" stroke-opacity="0.09" fill="none" stroke-width="2.2">
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{int(spec.height * 0.34)}"/>
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{int(spec.height * 0.48)}" stroke-dasharray="14 14"/>
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{int(spec.height * 0.64)}"/>
        <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{int(spec.height * 0.82)}" stroke-dasharray="10 18"/>
      </g>

      <g stroke="#FFFFFF" stroke-opacity="0.065" fill="none" stroke-width="2">
        <path d="M -80 {int(spec.height * 0.66)} C {int(spec.width * 0.18)} {int(spec.height * 0.56)}, {int(spec.width * 0.34)} {int(spec.height * 0.78)}, {int(spec.width * 0.54)} {int(spec.height * 0.68)} S {int(spec.width * 0.84)} {int(spec.height * 0.60)}, {spec.width + 80} {int(spec.height * 0.72)}"/>
        <path d="M -80 {int(spec.height * 0.74)} C {int(spec.width * 0.22)} {int(spec.height * 0.66)}, {int(spec.width * 0.38)} {int(spec.height * 0.86)}, {int(spec.width * 0.58)} {int(spec.height * 0.76)} S {int(spec.width * 0.86)} {int(spec.height * 0.70)}, {spec.width + 80} {int(spec.height * 0.80)}"/>
        <path d="M -80 {int(spec.height * 0.83)} C {int(spec.width * 0.25)} {int(spec.height * 0.77)}, {int(spec.width * 0.44)} {int(spec.height * 0.94)}, {int(spec.width * 0.65)} {int(spec.height * 0.85)} S {int(spec.width * 0.88)} {int(spec.height * 0.80)}, {spec.width + 80} {int(spec.height * 0.90)}"/>
        <path d="M -80 {int(spec.height * 0.92)} C {int(spec.width * 0.20)} {int(spec.height * 0.88)}, {int(spec.width * 0.48)} {int(spec.height * 0.98)}, {int(spec.width * 0.72)} {int(spec.height * 0.92)} S {int(spec.width * 0.90)} {int(spec.height * 0.89)}, {spec.width + 80} {int(spec.height * 0.96)}"/>
      </g>

      <rect width="{spec.width}" height="{spec.height}" fill="url(#hsTwilightScrim)"/>
      <rect width="{spec.width}" height="{spec.height}" filter="url(#hsGrain)" opacity="0.032"/>
    </svg>
    """


def _safe_stage_backdrop_svg() -> str:
    return """
    <svg class="hs-stage-rings" viewBox="0 0 1400 940" width="1400" height="940"
         xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="hsFanHalo" cx="50%" cy="50%" r="48%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.30"/>
          <stop offset="56%" stop-color="#B8F500" stop-opacity="0.10"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="700" cy="470" r="440" fill="url(#hsFanHalo)"/>
      <g fill="none" stroke="#FFFFFF" stroke-linecap="round">
        <circle cx="700" cy="470" r="300" stroke-opacity="0.32" stroke-width="2.5"/>
        <circle cx="700" cy="470" r="372" stroke-opacity="0.22" stroke-width="2" stroke-dasharray="14 12"/>
        <circle cx="700" cy="470" r="434" stroke-opacity="0.14" stroke-width="1.8"/>
      </g>
      <path d="M 190 218 Q 410 74 660 112" fill="none" stroke="#FFFFFF"
            stroke-opacity="0.45" stroke-width="3" stroke-dasharray="10 10" stroke-linecap="round"/>
      <path d="M 744 106 Q 995 72 1212 224" fill="none" stroke="#FFFFFF"
            stroke-opacity="0.45" stroke-width="3" stroke-dasharray="10 10" stroke-linecap="round"/>
    </svg>
    """


def _safe_stage_prisms_svg() -> str:
    return """
    <svg class="hs-stage-prisms" viewBox="0 0 1400 940" width="1400" height="940"
         xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(82, 650) rotate(-14)">
        <polygon points="56,0 114,46 62,124 8,74" fill="#B8F500"/>
        <polygon points="56,0 114,46 64,58" fill="#E6FF78"/>
        <polygon points="62,124 114,46 64,58" fill="#7FB800"/>
        <polygon points="8,74 56,0 64,58" fill="#9EE000"/>
      </g>
      <g transform="translate(1206, 636) rotate(16)">
        <polygon points="48,0 108,58 52,118 0,62" fill="#32D4FF"/>
        <polygon points="48,0 108,58 54,60" fill="#9CEEFF"/>
        <polygon points="52,118 108,58 54,60" fill="#0E88D4"/>
        <polygon points="0,62 48,0 54,60" fill="#1FB4EC"/>
      </g>
      <g transform="translate(1224, 128) rotate(12)">
        <polygon points="36,0 78,36 42,84 4,48" fill="#FFBE3B"/>
        <polygon points="36,0 78,36 40,42" fill="#FFE699"/>
        <polygon points="42,84 78,36 40,42" fill="#E37A1E"/>
      </g>
      <g transform="translate(96, 134) rotate(-18)">
        <polygon points="32,0 72,34 38,76 2,42" fill="#FF6B57"/>
        <polygon points="32,0 72,34 36,38" fill="#FFB2A6"/>
        <polygon points="38,76 72,34 36,38" fill="#C9332A"/>
      </g>
    </svg>
    """


def _pill_icon_svg(kind: str, ink: str, accent: str) -> str:
    icons = {
        "music": (
            f'<path d="M9 17.5V6.2L20 4v11.3" stroke="{ink}" stroke-width="2.2" '
            'stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
            f'<path d="M9 9.5L20 7.3" stroke="{accent}" stroke-width="2.1" stroke-linecap="round"/>'
            f'<circle cx="6.5" cy="17.8" r="2.6" fill="{accent}" stroke="{ink}" stroke-width="1.8"/>'
            f'<circle cx="17.5" cy="15.6" r="2.6" fill="{accent}" stroke="{ink}" stroke-width="1.8"/>'
        ),
        "theater": (
            f'<path d="M4.5 5.5c2.4-.8 5.6-.8 8 0v6.2c0 3.2-1.9 5.7-4 6.8-2.1-1.1-4-3.6-4-6.8V5.5Z" '
            f'stroke="{ink}" stroke-width="2" stroke-linejoin="round" fill="none"/>'
            f'<path d="M12.5 8.5c2.2-.6 5-.6 7.2 0v5.5c0 2.9-1.7 5.1-3.6 6.1-1.3-.7-2.4-1.9-3-3.4" '
            f'stroke="{accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
            f'<circle cx="7.1" cy="9.7" r="1.05" fill="{ink}"/>'
            f'<circle cx="9.9" cy="9.7" r="1.05" fill="{ink}"/>'
            f'<path d="M6.8 13.1c.9.9 2.5.9 3.4 0" stroke="{accent}" stroke-width="1.8" stroke-linecap="round" fill="none"/>'
            f'<circle cx="16.4" cy="12.2" r="0.95" fill="{accent}"/>'
        ),
        "plane": (
            f'<path d="M21 4.5 14.2 11.3l2.4 7.7-2.2 1.2-3.6-5.8-4.2 2.4.5 3.1-1.9 1.1-1.8-4.1-3.4-1.8 '
            f'1.1-1.9 3.1.5 2.4-4.2-5.8-3.6 1.2-2.2 7.7 2.4L18.4 3l2.6 1.5Z" '
            f'fill="{accent}" stroke="{ink}" stroke-width="1.2" stroke-linejoin="round"/>'
        ),
        "football": (
            f'<circle cx="12" cy="12" r="8.8" stroke="{ink}" stroke-width="2.1" fill="none"/>'
            f'<polygon points="12,7.3 16,10.2 14.5,14.9 9.5,14.9 8,10.2" fill="{accent}"/>'
            f'<path d="M12 7.3V3.4M16 10.2l3.7-1.2M14.5 14.9l2.4 3.2M9.5 14.9l-2.4 3.2M8 10.2 4.3 9" '
            f'stroke="{ink}" stroke-width="1.6" stroke-linecap="round"/>'
        ),
        "beach": (
            f'<path d="M3.5 12.2a8.5 8.5 0 0 1 17 0H3.5Z" fill="{accent}" stroke="{ink}" '
            'stroke-width="2" stroke-linejoin="round"/>'
            f'<path d="M12 3.8c-2 2.4-2.8 5.2-2.8 8.4M12 3.8c2 2.4 2.8 5.2 2.8 8.4" '
            f'stroke="{ink}" stroke-width="1.6" fill="none"/>'
            f'<path d="M12 12.2v6.6a1.9 1.9 0 0 0 3.8 0" stroke="{ink}" stroke-width="2.1" '
            'stroke-linecap="round" fill="none"/>'
            f'<path d="M4.5 20.4c2.4-1.2 4.6-1.2 7 0s4.6 1.2 7 0" stroke="{ink}" stroke-width="1.8" '
            'stroke-linecap="round" fill="none"/>'
        ),
    }
    return (
        '<svg viewBox="0 0 24 24" width="42" height="42" xmlns="http://www.w3.org/2000/svg">'
        f"{icons[kind]}</svg>"
    )


def _icon_pills_html() -> str:
    pills = [
        ("music", "#0B0D10", "#D94436", 94, 346, -8, "pill-warm"),
        ("theater", "#FFFFFF", "#B8F500", 142, 524, 6, "pill-dark"),
        ("plane", "#0B0D10", "#007AFF", 1218, 318, 9, "pill-sky"),
        ("football", "#FFFFFF", "#B8F500", 1188, 504, -7, "pill-dark"),
        ("beach", "#0B0D10", "#FFFFFF", 664, 6, 0, "pill-lime"),
    ]
    items: list[str] = []
    for kind, ink, accent, left, top, deg, cls in pills:
        items.append(
            f'<div class="hs-icon-pill {cls}" style="left:{left}px;top:{top}px;'
            f'transform:rotate({deg}deg);">{_pill_icon_svg(kind, ink, accent)}</div>'
        )
    return "\n".join(items)


def _debug_overlay_html(spec: HeaderSearchSpec) -> str:
    overlay_top = spec.safe_y + spec.safe_h
    overlay_h = spec.height - overlay_top
    return f"""
    <div class="hs-debug-overlay">
      <div class="hs-debug-bottom-zone"
           style="top:{overlay_top}px;height:{overlay_h}px;">
        <span class="hs-debug-bottom-label">
          BOTTOM OVERLAY ZONE ({overlay_h}px / {overlay_h / spec.height * 100:.1f}%) — iOS 27 App Icon, Title, Subtitle, Ratings &amp; GET
        </span>
      </div>
      <div class="hs-debug-safe-rect"
           style="left:{spec.safe_x}px;top:{spec.safe_y}px;width:{spec.safe_w}px;height:{spec.safe_h}px;">
        <span class="hs-debug-safe-label">
          {spec.label}: {spec.safe_w}×{spec.safe_h} @ ({spec.safe_x}, {spec.safe_y})
        </span>
      </div>
    </div>
    """


def _header_search_css(spec: HeaderSearchSpec) -> str:
    scale = min((spec.safe_w - 28) / STAGE_W, (spec.safe_h - 28) / STAGE_H)
    stage_left = spec.safe_x + (spec.safe_w - STAGE_W * scale) / 2
    stage_top = spec.safe_y + (spec.safe_h - STAGE_H * scale) / 2
    return f"""
    html, body {{
        margin: 0;
        padding: 0;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        background: #161D29;
        -webkit-font-smoothing: antialiased;
    }}
    .hs-canvas {{
        position: relative;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        isolation: isolate;
    }}
    .hs-topology-svg {{
        position: absolute;
        inset: 0;
        z-index: 1;
        display: block;
    }}
    .hs-safe-clip {{
        position: absolute;
        left: {spec.safe_x}px;
        top: {spec.safe_y}px;
        width: {spec.safe_w}px;
        height: {spec.safe_h}px;
        z-index: 10;
        overflow: hidden;
    }}
    .hs-stage {{
        position: absolute;
        left: {stage_left - spec.safe_x:.2f}px;
        top: {stage_top - spec.safe_y:.2f}px;
        width: {STAGE_W}px;
        height: {STAGE_H}px;
        transform-origin: top left;
        transform: scale({scale:.6f});
    }}
    .hs-stage-rings {{
        position: absolute;
        inset: 0;
        z-index: 2;
    }}
    .hs-phone-slot {{
        position: absolute;
        width: {PHONE_W}px;
        height: {PHONE_H}px;
        transform-origin: center center;
        filter: drop-shadow(0 36px 56px rgba(9, 13, 22, 0.56));
    }}
    .hs-phone-left {{
        left: {356 - PHONE_W // 2}px;
        top: {510 - PHONE_H // 2}px;
        transform: rotate(-8deg) scale(0.382);
        z-index: 15;
    }}
    .hs-phone-right {{
        left: {1044 - PHONE_W // 2}px;
        top: {510 - PHONE_H // 2}px;
        transform: rotate(8deg) scale(0.382);
        z-index: 15;
    }}
    .hs-phone-center {{
        left: {700 - PHONE_W // 2}px;
        top: {494 - PHONE_H // 2}px;
        transform: scale(0.430);
        z-index: 25;
        filter: drop-shadow(0 46px 76px rgba(6, 10, 18, 0.68));
    }}
    .hs-stage-prisms {{
        position: absolute;
        inset: 0;
        z-index: 30;
        pointer-events: none;
        filter: drop-shadow(0 16px 26px rgba(8, 12, 22, 0.36));
    }}
    .hs-icon-pill {{
        position: absolute;
        z-index: 35;
        width: 86px;
        height: 86px;
        border-radius: 26px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: 'Apple Color Emoji', 'Inter', sans-serif;
        font-size: 42px;
        line-height: 1;
        box-shadow: 0 18px 36px rgba(8, 12, 22, 0.34), inset 0 1px 1px rgba(255, 255, 255, 0.42);
        backdrop-filter: blur(18px);
    }}
    .hs-icon-pill.pill-warm {{
        background: rgba(255, 255, 255, 0.92);
        border: 2px solid rgba(255, 255, 255, 0.72);
    }}
    .hs-icon-pill.pill-sky {{
        background: rgba(255, 255, 255, 0.92);
        border: 2px solid rgba(255, 255, 255, 0.72);
    }}
    .hs-icon-pill.pill-dark {{
        background: rgba(22, 29, 41, 0.84);
        border: 2px solid rgba(255, 255, 255, 0.28);
    }}
    .hs-icon-pill.pill-lime {{
        width: 72px;
        height: 72px;
        border-radius: 22px;
        background: #B8F500;
        border: 2px solid rgba(255, 255, 255, 0.55);
    }}
    .hs-icon-pill.pill-lime svg {{
        width: 36px;
        height: 36px;
    }}
    .hs-debug-overlay {{
        position: absolute;
        inset: 0;
        z-index: 90;
        pointer-events: none;
    }}
    .hs-debug-bottom-zone {{
        position: absolute;
        left: 0;
        right: 0;
        border-top: 5px dashed #FF9500;
        background: repeating-linear-gradient(
            -45deg,
            rgba(255, 149, 0, 0.14),
            rgba(255, 149, 0, 0.14) 24px,
            rgba(255, 149, 0, 0.04) 24px,
            rgba(255, 149, 0, 0.04) 48px
        );
        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding-top: 28px;
    }}
    .hs-debug-bottom-label {{
        background: rgba(255, 149, 0, 0.94);
        color: #111318;
        font-family: 'Inter', sans-serif;
        font-size: 32px;
        font-weight: 800;
        padding: 12px 24px;
        border-radius: 12px;
    }}
    .hs-debug-safe-rect {{
        position: absolute;
        box-sizing: border-box;
        border: 6px dashed #FF2D55;
        background: rgba(255, 45, 85, 0.05);
    }}
    .hs-debug-safe-label {{
        position: absolute;
        top: -54px;
        left: 0;
        background: #FF2D55;
        color: #FFFFFF;
        font-family: 'Inter', sans-serif;
        font-size: 28px;
        font-weight: 800;
        padding: 8px 18px;
        border-radius: 10px;
        white-space: nowrap;
    }}
    """


def render_header_search_html(
    variant: str,
    project_root: str,
    debug_safe_zone: bool = False,
) -> str:
    spec = HEADER_SEARCH_SPECS[variant]

    left_screen = screens.render_screen(2, "header_clean", project_root)
    center_screen = screens.render_screen(1, "header_clean", project_root)
    right_screen = screens.render_screen(6, "header_clean", project_root)

    left_phone = hardware.render_device_frame(
        "iphone_pro_di", left_screen, PHONE_W, PHONE_H, show_status_bar=True, status_bar_bg="#FFFFFF"
    )
    center_phone = hardware.render_device_frame(
        "iphone_pro_di", center_screen, PHONE_W, PHONE_H, show_status_bar=True, status_bar_bg="#EFF4EC"
    )
    right_phone = hardware.render_device_frame(
        "iphone_pro_di", right_screen, PHONE_W, PHONE_H, show_status_bar=True, status_bar_bg="#FFFFFF"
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
{_header_search_css(spec)}
</style>
</head>
<body>
  <main class="hs-canvas" data-variant="{spec.key}">
    {_auxiliary_topology_svg(spec)}
    <div class="hs-safe-clip">
      <div class="hs-stage">
        {_safe_stage_backdrop_svg()}
        <div class="hs-phone-slot hs-phone-left">{left_phone}</div>
        <div class="hs-phone-slot hs-phone-right">{right_phone}</div>
        <div class="hs-phone-slot hs-phone-center">{center_phone}</div>
        {_safe_stage_prisms_svg()}
        {_icon_pills_html()}
      </div>
    </div>
    {debug_html}
  </main>
</body>
</html>
"""
