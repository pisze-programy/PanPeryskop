from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class _DeviceGeometry:
    rim: int
    bezel: int
    outer_tl: int
    outer_tr: int
    outer_br: int
    outer_bl: int
    spine_w: int
    safe_top: int


def HARDWARE_CSS() -> str:
    return """
.hw-root {
  position: relative;
  display: block;
  box-sizing: border-box;
  user-select: none;
}

.hw-chassis {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  box-shadow:
    0 12px 26px rgba(5, 9, 18, 0.36),
    0 36px 76px rgba(5, 9, 18, 0.42),
    0 76px 140px rgba(5, 9, 18, 0.32);
}

.hw-chassis--titanium {
  background: linear-gradient(
    138deg,
    #636A76 0%,
    #353A44 16%,
    #1B1E25 38%,
    #454B57 54%,
    #1F222A 72%,
    #525966 88%,
    #2A2E37 100%
  );
  box-shadow:
    0 12px 26px rgba(5, 9, 18, 0.36),
    0 36px 76px rgba(5, 9, 18, 0.42),
    0 76px 140px rgba(5, 9, 18, 0.32),
    inset 0 2px 1.5px rgba(255, 255, 255, 0.44),
    inset 0 -2px 2px rgba(255, 255, 255, 0.16),
    inset 2px 0 2px rgba(255, 255, 255, 0.24),
    inset -2px 0 2px rgba(0, 0, 0, 0.58);
}

.hw-chassis--nightsky {
  background: linear-gradient(
    142deg,
    #596378 0%,
    #2B3242 18%,
    #141822 40%,
    #3A4357 56%,
    #181D29 74%,
    #4B556B 90%,
    #232938 100%
  );
  box-shadow:
    0 12px 26px rgba(4, 8, 18, 0.38),
    0 38px 80px rgba(4, 8, 18, 0.44),
    0 80px 148px rgba(4, 8, 18, 0.34),
    inset 0 2px 1.5px rgba(215, 232, 255, 0.42),
    inset 0 -2px 2px rgba(175, 200, 240, 0.16),
    inset 2px 0 2px rgba(200, 220, 255, 0.22),
    inset -2px 0 2px rgba(0, 0, 0, 0.62);
}

.hw-chassis--spaceblack {
  background: linear-gradient(
    140deg,
    #545861 0%,
    #2B2D33 18%,
    #16171B 42%,
    #3E4149 58%,
    #191B20 76%,
    #484B54 92%,
    #23252A 100%
  );
  box-shadow:
    0 12px 24px rgba(4, 8, 16, 0.36),
    0 36px 76px rgba(4, 8, 16, 0.42),
    0 76px 144px rgba(4, 8, 16, 0.32),
    inset 0 1.5px 1px rgba(255, 255, 255, 0.46),
    inset 0 -1.5px 1.5px rgba(255, 255, 255, 0.14),
    inset 1.5px 0 1.5px rgba(255, 255, 255, 0.24),
    inset -1.5px 0 1.5px rgba(0, 0, 0, 0.62);
}

.hw-bezel {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  background: #050608;
  box-shadow:
    inset 0 0 0 1.5px rgba(255, 255, 255, 0.09),
    inset 0 2px 4px rgba(0, 0, 0, 0.85);
}

.hw-screen {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #F2F2F7;
  display: flex;
  flex-direction: column;
  isolation: isolate;
}

.hw-screen-viewport {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  overflow: hidden;
}

.hw-screen-sheen {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 48;
  background: linear-gradient(
    132deg,
    rgba(255, 255, 255, 0.045) 0%,
    rgba(255, 255, 255, 0) 34%,
    rgba(255, 255, 255, 0) 78%,
    rgba(255, 255, 255, 0.025) 100%
  );
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}

.hw-btn {
  position: absolute;
  background: linear-gradient(180deg, #5A606D 0%, #2F343E 45%, #1E2128 85%, #4C5260 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.35),
    0 2px 5px rgba(0, 0, 0, 0.42);
  pointer-events: none;
}

.hw-btn--left {
  border-radius: 3px 0 0 3px;
}

.hw-btn--right {
  border-radius: 0 3px 3px 0;
}

.hw-btn--top {
  background: linear-gradient(90deg, #5A606D 0%, #2F343E 45%, #1E2128 85%, #4C5260 100%);
  border-radius: 3px 3px 0 0;
}

.hw-btn--touchid {
  background: linear-gradient(180deg, #3D4454 0%, #1F2430 50%, #353C4C 100%);
  box-shadow:
    inset 0 0 0 1px rgba(200, 220, 255, 0.22),
    0 2px 4px rgba(0, 0, 0, 0.4);
}

.hw-antenna {
  position: absolute;
  background: rgba(12, 14, 18, 0.55);
  pointer-events: none;
}

.hw-dynamic-island {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  background: #020305;
  border-radius: 999px;
  z-index: 46;
  box-shadow:
    inset 0 0 0 1.5px rgba(255, 255, 255, 0.08),
    0 2px 8px rgba(0, 0, 0, 0.34);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  pointer-events: none;
}

.hw-di-lens {
  position: relative;
  border-radius: 50%;
  background: radial-gradient(
    circle at 38% 36%,
    #35538B 0%,
    #162244 38%,
    #070B16 70%,
    #020306 100%
  );
  box-shadow:
    inset 0 0 0 1.5px rgba(120, 165, 255, 0.24),
    0 0 3px rgba(60, 120, 255, 0.18);
}

.hw-di-lens::after {
  content: '';
  position: absolute;
  top: 22%;
  left: 24%;
  width: 26%;
  height: 26%;
  border-radius: 50%;
  background: rgba(185, 220, 255, 0.65);
}

.hw-punch-hole {
  position: absolute;
  border-radius: 50%;
  background: #020305;
  z-index: 46;
  box-shadow:
    inset 0 0 0 1.5px rgba(255, 255, 255, 0.12),
    0 1px 4px rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.hw-hinge-cap {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  background: linear-gradient(90deg, #1E2433 0%, #6A7690 25%, #8D9BB8 50%, #4E586E 78%, #1C2230 100%);
  border-radius: 2px;
  z-index: 32;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.4),
    0 0 0 1px rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

.hw-fold-sheen {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 10px;
  z-index: 44;
  pointer-events: none;
  background: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.055) 38%,
    rgba(0, 0, 0, 0.05) 54%,
    rgba(255, 255, 255, 0.03) 70%,
    rgba(255, 255, 255, 0) 100%
  );
}

.hw-hinge-spine {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 25;
  background: linear-gradient(
    90deg,
    #181D29 0%,
    #3C4559 18%,
    #7B88A3 42%,
    #525D75 62%,
    #242B3A 84%,
    #0E121A 100%
  );
  box-shadow:
    inset 0 2px 2px rgba(220, 235, 255, 0.35),
    inset 0 -2px 2px rgba(0, 0, 0, 0.55),
    2px 0 4px rgba(0, 0, 0, 0.48);
  pointer-events: none;
}

.hw-hinge-spine::after {
  content: '';
  position: absolute;
  top: 6%;
  bottom: 6%;
  right: 0;
  width: 2px;
  background: rgba(0, 0, 0, 0.65);
}

.hw-ipad-bezel-sensor {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  z-index: 30;
  pointer-events: none;
}

.hw-ipad-lens-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: radial-gradient(circle at 38% 36%, #2F4B7C 0%, #0E172B 55%, #05070C 100%);
  box-shadow: inset 0 0 0 1px rgba(120, 165, 255, 0.22);
}

.hw-ipad-ir-pill {
  width: 6px;
  height: 14px;
  border-radius: 999px;
  background: rgba(25, 32, 48, 0.72);
}

.hw-safe-top {
  position: relative;
  flex: 0 0 auto;
  width: 100%;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: 'SFPro', -apple-system, BlinkMacSystemFont, sans-serif;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1;
}

.hw-sb-left {
  display: flex;
  align-items: center;
  gap: 0.55em;
  white-space: nowrap;
}

.hw-sb-date {
  font-weight: 500;
  opacity: 0.86;
}

.hw-sb-right {
  display: flex;
  align-items: center;
  gap: 0.36em;
  white-space: nowrap;
}

.hw-sb-pct {
  font-size: 0.84em;
  font-weight: 600;
}

.hw-home-bar {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  border-radius: 999px;
  z-index: 47;
  pointer-events: none;
}
"""


def _signal_svg(ink: str, h: int) -> str:
    w = int(round(h * 1.45))
    return (
        f'<svg width="{w}" height="{h}" viewBox="0 0 18 12" fill="none" xmlns="http://www.w3.org/2000/svg">'
        f'<rect x="0.5" y="8" width="3" height="3.8" rx="1" fill="{ink}"/>'
        f'<rect x="5" y="5.6" width="3" height="6.2" rx="1" fill="{ink}"/>'
        f'<rect x="9.5" y="3.2" width="3" height="8.6" rx="1" fill="{ink}"/>'
        f'<rect x="14" y="0.8" width="3" height="11" rx="1" fill="{ink}"/>'
        "</svg>"
    )


def _wifi_svg(ink: str, h: int) -> str:
    w = int(round(h * 1.38))
    return (
        f'<svg width="{w}" height="{h}" viewBox="0 0 17 12" fill="none" xmlns="http://www.w3.org/2000/svg">'
        f'<path d="M1.2 4.1C5.2 0.6 11.8 0.6 15.8 4.1" stroke="{ink}" stroke-width="1.8" stroke-linecap="round"/>'
        f'<path d="M3.9 6.9C6.5 4.6 10.5 4.6 13.1 6.9" stroke="{ink}" stroke-width="1.8" stroke-linecap="round"/>'
        f'<circle cx="8.5" cy="10.2" r="1.45" fill="{ink}"/>'
        "</svg>"
    )


def _battery_svg(ink: str, h: int) -> str:
    w = int(round(h * 2.15))
    return (
        f'<svg width="{w}" height="{h}" viewBox="0 0 27 13" fill="none" xmlns="http://www.w3.org/2000/svg">'
        f'<rect x="0.9" y="1.1" width="22.4" height="10.8" rx="3.2" stroke="{ink}" stroke-opacity="0.45" stroke-width="1.3"/>'
        f'<rect x="2.7" y="2.8" width="18.8" height="7.4" rx="1.8" fill="{ink}"/>'
        f'<path d="M24.6 4.4v4.2a1.6 1.6 0 0 0 0-4.2Z" fill="{ink}" fill-opacity="0.5"/>'
        "</svg>"
    )


def _compute_geometry(device: str, width_px: int, height_px: int) -> _DeviceGeometry:
    if device == "iphone_pro_di":
        rim = max(3, round(width_px * 0.010))
        bezel = max(4, round(width_px * 0.017))
        r = max(18, round(width_px * 0.152))
        screen_w = width_px - 2 * (rim + bezel)
        safe_top = max(20, round(screen_w * 0.132))
        return _DeviceGeometry(rim, bezel, r, r, r, r, 0, safe_top)

    if device == "iphone_duo_inner":
        rim = max(4, round(width_px * 0.006))
        bezel = max(6, round(width_px * 0.010))
        r = max(24, round(width_px * 0.056))
        safe_top = max(24, round(height_px * 0.031))
        return _DeviceGeometry(rim, bezel, r, r, r, r, 0, safe_top)

    if device == "iphone_duo_outer":
        rim = max(4, round(width_px * 0.009))
        bezel = max(6, round(width_px * 0.015))
        spine_w = max(12, round(width_px * 0.024))
        r_left = max(18, round(width_px * 0.044))
        r_right = max(32, round(width_px * 0.094))
        safe_top = max(24, round(height_px * 0.040))
        return _DeviceGeometry(rim, bezel, r_left, r_right, r_right, r_left, spine_w, safe_top)

    rim = max(4, round(width_px * 0.0055))
    bezel = max(8, round(width_px * 0.015))
    r = max(24, round(width_px * 0.044))
    safe_top = max(24, round(height_px * 0.029))
    return _DeviceGeometry(rim, bezel, r, r, r, r, 0, safe_top)


def _chassis_class(device: str) -> str:
    if device == "iphone_pro_di":
        return "hw-chassis hw-chassis--titanium"
    if device in ("iphone_duo_inner", "iphone_duo_outer"):
        return "hw-chassis hw-chassis--nightsky"
    return "hw-chassis hw-chassis--spaceblack"


def _side_hardware_markup(device: str, width_px: int, height_px: int, geo: _DeviceGeometry) -> str:
    bw = max(3, round(geo.rim * 0.65))
    if device == "iphone_pro_di":
        return (
            f'<div class="hw-btn hw-btn--left" style="left:-{bw}px;top:15.2%;width:{bw}px;height:3.4%;"></div>'
            f'<div class="hw-btn hw-btn--left" style="left:-{bw}px;top:21.8%;width:{bw}px;height:6.6%;"></div>'
            f'<div class="hw-btn hw-btn--left" style="left:-{bw}px;top:29.8%;width:{bw}px;height:6.6%;"></div>'
            f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:24.2%;width:{bw}px;height:9.6%;"></div>'
            f'<div class="hw-btn hw-btn--right hw-btn--touchid" style="right:-{max(2, bw - 1)}px;top:63.5%;width:{max(2, bw - 1)}px;height:5.0%;"></div>'
            f'<div class="hw-antenna" style="left:0;top:10.5%;width:{geo.rim}px;height:3px;"></div>'
            f'<div class="hw-antenna" style="right:0;top:10.5%;width:{geo.rim}px;height:3px;"></div>'
            f'<div class="hw-antenna" style="left:0;bottom:10.5%;width:{geo.rim}px;height:3px;"></div>'
            f'<div class="hw-antenna" style="right:0;bottom:10.5%;width:{geo.rim}px;height:3px;"></div>'
        )
    if device == "iphone_duo_inner":
        cap_w = max(22, round(width_px * 0.022))
        cap_h = max(4, round(geo.rim * 0.68))
        return (
            f'<div class="hw-hinge-cap" style="top:1px;width:{cap_w}px;height:{cap_h}px;"></div>'
            f'<div class="hw-hinge-cap" style="bottom:1px;width:{cap_w}px;height:{cap_h}px;"></div>'
            f'<div class="hw-btn hw-btn--right hw-btn--touchid" style="right:-{bw}px;top:18%;width:{bw}px;height:6.2%;"></div>'
            f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:27%;width:{bw}px;height:4.4%;"></div>'
            f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:32.4%;width:{bw}px;height:4.4%;"></div>'
        )
    if device == "iphone_duo_outer":
        spine_r = f"{geo.outer_tl}px 0 0 {geo.outer_bl}px"
        return (
            f'<div class="hw-hinge-spine" style="width:{geo.spine_w}px;border-radius:{spine_r};"></div>'
            f'<div class="hw-btn hw-btn--right hw-btn--touchid" style="right:-{bw}px;top:22%;width:{bw}px;height:8.4%;"></div>'
            f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:34%;width:{bw}px;height:5.8%;"></div>'
            f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:41.2%;width:{bw}px;height:5.8%;"></div>'
        )
    sensor_right = max(3, round((geo.bezel - 10) / 2))
    return (
        f'<div class="hw-btn hw-btn--top" style="top:-{bw}px;right:6.5%;width:5.4%;height:{bw}px;"></div>'
        f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:7.2%;width:{bw}px;height:4.6%;"></div>'
        f'<div class="hw-btn hw-btn--right" style="right:-{bw}px;top:12.8%;width:{bw}px;height:4.6%;"></div>'
        f'<div class="hw-ipad-bezel-sensor" style="right:{geo.rim + sensor_right}px;">'
        '<div class="hw-ipad-ir-pill"></div>'
        '<div class="hw-ipad-lens-dot"></div>'
        "</div>"
    )


def _cutout_markup(device: str, screen_w: int, safe_top: int) -> str:
    if device == "iphone_pro_di":
        di_w = max(48, round(screen_w * 0.295))
        di_h = max(14, round(screen_w * 0.084))
        di_top = max(6, round((safe_top - di_h) * 0.5))
        lens_d = max(7, round(di_h * 0.44))
        lens_pad = max(5, round(di_h * 0.28))
        return (
            f'<div class="hw-dynamic-island" '
            f'style="top:{di_top}px;width:{di_w}px;height:{di_h}px;padding-right:{lens_pad}px;">'
            f'<div class="hw-di-lens" style="width:{lens_d}px;height:{lens_d}px;"></div>'
            "</div>"
        )
    if device == "iphone_duo_outer":
        ph_d = max(14, round(screen_w * 0.030))
        ph_top = max(8, round((safe_top - ph_d) * 0.5))
        ph_right = max(14, round(screen_w * 0.032))
        lens_d = max(8, round(ph_d * 0.54))
        return (
            f'<div class="hw-punch-hole" '
            f'style="top:{ph_top}px;right:{ph_right}px;width:{ph_d}px;height:{ph_d}px;">'
            f'<div class="hw-di-lens" style="width:{lens_d}px;height:{lens_d}px;"></div>'
            "</div>"
        )
    if device == "iphone_duo_inner":
        return '<div class="hw-fold-sheen"></div>'
    return ""


def _status_bar_markup(
    device: str,
    screen_w: int,
    safe_top: int,
    bg_color: str,
    dark_mode: bool,
) -> str:
    ink = "#FFFFFF" if dark_mode else "#0B0D10"
    if device == "iphone_pro_di":
        font_px = max(14, round(screen_w * 0.040))
        icon_h = max(11, round(font_px * 0.72))
        pad_x = max(18, round(screen_w * 0.072))
        return (
            f'<div class="hw-safe-top" style="height:{safe_top}px;padding:0 {pad_x}px;'
            f'background:{bg_color};color:{ink};font-size:{font_px}px;">'
            '<div class="hw-sb-left"><span>15:48</span></div>'
            f'<div class="hw-sb-right">{_signal_svg(ink, icon_h)}{_wifi_svg(ink, icon_h)}{_battery_svg(ink, icon_h)}</div>'
            "</div>"
        )

    if device == "iphone_duo_outer":
        font_px = max(14, round(screen_w * 0.032))
        icon_h = max(11, round(font_px * 0.72))
        pad_l = max(20, round(screen_w * 0.044))
        pad_r = max(48, round(screen_w * 0.088))
        return (
            f'<div class="hw-safe-top" style="height:{safe_top}px;padding:0 {pad_r}px 0 {pad_l}px;'
            f'background:{bg_color};color:{ink};font-size:{font_px}px;">'
            '<div class="hw-sb-left"><span>15:48</span></div>'
            f'<div class="hw-sb-right">{_signal_svg(ink, icon_h)}{_wifi_svg(ink, icon_h)}{_battery_svg(ink, icon_h)}</div>'
            "</div>"
        )

    font_px = max(14, round(safe_top * 0.44))
    icon_h = max(11, round(font_px * 0.74))
    pad_x = max(24, round(screen_w * 0.032))
    right_extra = f'<span class="hw-sb-pct">5G</span>' if device == "iphone_duo_inner" else '<span class="hw-sb-pct">100%</span>'
    return (
        f'<div class="hw-safe-top" style="height:{safe_top}px;padding:0 {pad_x}px;'
        f'background:{bg_color};color:{ink};font-size:{font_px}px;">'
        '<div class="hw-sb-left"><span>15:48</span><span class="hw-sb-date">Wt. 14 maj</span></div>'
        f'<div class="hw-sb-right">{_wifi_svg(ink, icon_h)}{right_extra}{_battery_svg(ink, icon_h)}</div>'
        "</div>"
    )


def _home_bar_markup(device: str, screen_w: int, dark_mode: bool) -> str:
    ratio = 0.36 if device in ("iphone_pro_di", "iphone_duo_outer") else 0.21
    bar_w = max(60, round(screen_w * ratio))
    bar_h = max(4, round(screen_w * (0.011 if ratio > 0.3 else 0.0052)))
    bottom = max(6, round(bar_h * 1.6))
    color = "rgba(255, 255, 255, 0.45)" if dark_mode else "rgba(11, 13, 16, 0.34)"
    return (
        f'<div class="hw-home-bar" '
        f'style="width:{bar_w}px;height:{bar_h}px;bottom:{bottom}px;background:{color};"></div>'
    )


def _radius_css(tl: int, tr: int, br: int, bl: int) -> str:
    return f"{max(0, tl)}px {max(0, tr)}px {max(0, br)}px {max(0, bl)}px"


def render_device_frame(
    device: str,
    screen_html: str,
    width_px: int,
    height_px: int,
    show_status_bar: bool = True,
    status_bar_bg: str = "#F5F6F8",
    status_bar_dark: bool = False,
) -> str:
    valid_devices = {"iphone_pro_di", "iphone_duo_inner", "iphone_duo_outer", "ipad_pro_13"}
    if device not in valid_devices:
        raise ValueError(f"Unsupported device: {device}")

    geo = _compute_geometry(device, width_px, height_px)
    pad_l = geo.spine_w if geo.spine_w > 0 else geo.rim
    bezel_tl = max(4, geo.outer_tl - pad_l)
    bezel_tr = max(4, geo.outer_tr - geo.rim)
    bezel_br = max(4, geo.outer_br - geo.rim)
    bezel_bl = max(4, geo.outer_bl - pad_l)

    screen_tl = max(4, bezel_tl - geo.bezel)
    screen_tr = max(4, bezel_tr - geo.bezel)
    screen_br = max(4, bezel_br - geo.bezel)
    screen_bl = max(4, bezel_bl - geo.bezel)

    screen_w = width_px - pad_l - geo.rim - (2 * geo.bezel)
    screen_h = height_px - (2 * geo.rim) - (2 * geo.bezel)
    active_safe_top = geo.safe_top if show_status_bar else 0

    outer_r = _radius_css(geo.outer_tl, geo.outer_tr, geo.outer_br, geo.outer_bl)
    bezel_r = _radius_css(bezel_tl, bezel_tr, bezel_br, bezel_bl)
    screen_r = _radius_css(screen_tl, screen_tr, screen_br, screen_bl)

    status_html = (
        _status_bar_markup(device, screen_w, geo.safe_top, status_bar_bg, status_bar_dark)
        if show_status_bar
        else ""
    )
    cutout_html = _cutout_markup(device, screen_w, geo.safe_top)
    home_bar_html = _home_bar_markup(device, screen_w, status_bar_dark)
    side_html = _side_hardware_markup(device, width_px, height_px, geo)

    return (
        f'<div class="hw-root" style="width:{width_px}px;height:{height_px}px;">'
        f'<div class="{_chassis_class(device)}" '
        f'style="border-radius:{outer_r};padding:{geo.rim}px {geo.rim}px {geo.rim}px {pad_l}px;">'
        f"{side_html}"
        f'<div class="hw-bezel" style="border-radius:{bezel_r};padding:{geo.bezel}px;">'
        f'<div class="hw-screen" style="border-radius:{screen_r};'
        f'--hw-screen-w:{screen_w}px;--hw-screen-h:{screen_h}px;--hw-safe-top:{active_safe_top}px;">'
        f"{status_html}"
        f'<div class="hw-screen-viewport">{screen_html}</div>'
        f"{cutout_html}"
        f"{home_bar_html}"
        '<div class="hw-screen-sheen"></div>'
        "</div>"
        "</div>"
        "</div>"
        "</div>"
    )
