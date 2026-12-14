import base64
import json
import urllib.request
from functools import lru_cache
from pathlib import Path

from playwright.sync_api import sync_playwright

PROJECT_ROOT = Path(__file__).resolve().parents[2]
MAP_CACHE_DIR = PROJECT_ROOT / "_internal" / "appstore-assets" / "_map_cache"
PROJECTIONS_FILE = MAP_CACHE_DIR / "projections.json"
STYLE_CACHE_FILE = MAP_CACHE_DIR / "openfreemap_liberty_pl.json"
CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

MIME_BY_SUFFIX = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

AIRPORTS = {
    "WAW": (20.9671, 52.1657),
    "POZ": (16.8263, 52.4210),
    "LTN": (-0.3683, 51.8747),
    "VLC": (-0.4816, 39.4893),
    "BCN": (2.0785, 41.2974),
    "FCO": (12.2389, 41.8003),
    "LIS": (-9.1359, 38.7742),
}

WARSAW_POINTS = {
    "c71": (21.0122, 52.2297),
    "c36": (20.9850, 52.2440),
    "c51": (21.0220, 52.1920),
    "c23_n": (20.9820, 52.2780),
    "c23_s": (20.9740, 52.2080),
    "c18_nw": (20.9560, 52.2560),
    "c18_sw": (20.9600, 52.1740),
    "c10": (21.0420, 52.2820),
    "c21": (21.0580, 52.2580),
    "c26": (21.0780, 52.2220),
    "rest": (20.9960, 52.2050),
    "p_concert": (20.9520, 52.2240),
    "p_festival": (21.0820, 52.2840),
    "p_warsaw": (21.0180, 52.1560),
    "p_runners": (21.0780, 52.1850),
}

VALENCIA_RUN_WAYPOINTS = [
    (-0.3710, 39.4718),
    (-0.3662, 39.4692),
    (-0.3618, 39.4654),
    (-0.3545, 39.4585),
    (-0.3478, 39.4548),
    (-0.3418, 39.4588),
    (-0.3455, 39.4655),
    (-0.3545, 39.4652),
]

MAP_SPECS = {
    "warsaw_portrait": {
        "width": 600,
        "height": 1160,
        "center": [21.0122, 52.2280],
        "zoom": 11.15,
        "pitch": 0,
        "bearing": 0,
        "points": WARSAW_POINTS,
        "theme": "local",
    },
    "warsaw_wide": {
        "width": 860,
        "height": 1040,
        "center": [21.0520, 52.2280],
        "zoom": 11.1,
        "pitch": 0,
        "bearing": 0,
        "points": WARSAW_POINTS,
        "theme": "local",
    },
    "europe_portrait": {
        "width": 800,
        "height": 440,
        "center": [6.5, 45.6],
        "zoom": 3.1,
        "pitch": 0,
        "bearing": 0,
        "points": AIRPORTS,
        "theme": "europe",
    },
    "europe_wide": {
        "width": 480,
        "height": 960,
        "center": [6.2, 46.0],
        "zoom": 2.95,
        "pitch": 0,
        "bearing": 0,
        "points": AIRPORTS,
        "theme": "europe",
    },
    "europe_route_poz_ltn_portrait": {
        "width": 800,
        "height": 500,
        "center": [8.2, 51.0],
        "zoom": 3.85,
        "pitch": 0,
        "bearing": 0,
        "points": {"POZ": AIRPORTS["POZ"], "LTN": AIRPORTS["LTN"]},
        "theme": "europe",
    },
    "europe_route_poz_ltn_wide": {
        "width": 460,
        "height": 520,
        "center": [8.2, 51.4],
        "zoom": 3.3,
        "pitch": 0,
        "bearing": 0,
        "points": {"POZ": AIRPORTS["POZ"], "LTN": AIRPORTS["LTN"]},
        "theme": "europe",
    },
    "europe_route_waw_vlc_portrait": {
        "width": 800,
        "height": 320,
        "center": [10.2, 43.4],
        "zoom": 2.0,
        "pitch": 0,
        "bearing": 0,
        "points": {"WAW": AIRPORTS["WAW"], "VLC": AIRPORTS["VLC"]},
        "theme": "europe",
    },
    "europe_route_waw_vlc_wide": {
        "width": 460,
        "height": 520,
        "center": [10.0, 45.8],
        "zoom": 2.95,
        "pitch": 0,
        "bearing": 0,
        "points": {"WAW": AIRPORTS["WAW"], "VLC": AIRPORTS["VLC"]},
        "theme": "europe",
    },
    "stadium_portrait": {
        "width": 560,
        "height": 300,
        "center": [-0.1084, 51.5549],
        "zoom": 15.85,
        "pitch": 46,
        "bearing": -16,
        "points": {"stadium": (-0.1084, 51.5549)},
        "theme": "stadium",
    },
    "stadium_wide": {
        "width": 460,
        "height": 520,
        "center": [-0.1084, 51.5549],
        "zoom": 15.65,
        "pitch": 46,
        "bearing": -16,
        "points": {"stadium": (-0.1084, 51.5549)},
        "theme": "stadium",
    },
    "valencia_run_portrait": {
        "width": 560,
        "height": 300,
        "center": [-0.3555, 39.4628],
        "zoom": 12.65,
        "pitch": 0,
        "bearing": 0,
        "points": {
            "runner": (-0.3565, 39.4612),
            **{f"wp_{i}": pt for i, pt in enumerate(VALENCIA_RUN_WAYPOINTS)},
        },
        "theme": "local",
    },
    "valencia_run_wide": {
        "width": 460,
        "height": 520,
        "center": [-0.3555, 39.4628],
        "zoom": 12.65,
        "pitch": 0,
        "bearing": 0,
        "points": {
            "runner": (-0.3565, 39.4612),
            **{f"wp_{i}": pt for i, pt in enumerate(VALENCIA_RUN_WAYPOINTS)},
        },
        "theme": "local",
    },
}


@lru_cache(maxsize=64)
def asset_data_uri(relative_path: str, project_root: str | None = None) -> str:
    root = Path(project_root) if project_root else PROJECT_ROOT
    file_path = root / relative_path
    if not file_path.is_file():
        raise FileNotFoundError(f"Missing media asset: {file_path}")
    mime = MIME_BY_SUFFIX.get(file_path.suffix.lower(), "application/octet-stream")
    encoded = base64.b64encode(file_path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def _build_apple_mapkit_style(theme: str) -> dict:
    MAP_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if STYLE_CACHE_FILE.is_file():
        base_style = json.loads(STYLE_CACHE_FILE.read_text(encoding="utf-8"))
    else:
        req = urllib.request.Request(
            "https://tiles.openfreemap.org/styles/liberty",
            headers={"User-Agent": "PanPeryskopAppStoreAssets/1.0"},
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            base_style = json.loads(resp.read().decode("utf-8"))
        STYLE_CACHE_FILE.write_text(json.dumps(base_style), encoding="utf-8")

    style = json.loads(json.dumps(base_style))
    pl_label_expr = ["coalesce", ["get", "name:pl"], ["get", "name:latin"], ["get", "name"]]

    for layer in style.get("layers", []):
        lid = layer.get("id", "")
        ltype = layer.get("type", "")
        paint = layer.setdefault("paint", {})
        layout = layer.setdefault("layout", {})

        if ltype == "background":
            paint["background-color"] = "#D6EAC2" if theme == "europe" else "#F2F5EE"
        elif lid == "water" and ltype == "fill":
            paint["fill-color"] = "#58B5F0" if theme == "europe" else "#64B6EE"
        elif "waterway" in lid and ltype == "line":
            paint["line-color"] = "#64B6EE"
        elif any(k in lid for k in ("park", "grass", "wood", "forest", "landcover_wood", "landcover_grass")) and ltype == "fill":
            paint["fill-color"] = "#B7E49E"
        elif lid == "building-3d" and ltype == "fill-extrusion":
            paint["fill-extrusion-color"] = "#D7DCE2"
            paint["fill-extrusion-opacity"] = 0.92
        elif ltype == "symbol":
            if "text-field" in layout:
                tf = json.dumps(layout["text-field"])
                if "name" in tf and "ref" not in tf:
                    layout["text-field"] = pl_label_expr
            if theme == "stadium" and lid.startswith("poi"):
                if "transit" not in lid and "railway" not in lid:
                    layout["visibility"] = "none"
            if theme == "europe" and lid.startswith("label_country"):
                paint["text-opacity"] = 0.72
            if theme == "europe" and lid.startswith("label_city"):
                paint["text-opacity"] = 0.82
    return style


def _maplibre_harness_html() -> str:
    return """<!doctype html>
<html><head><meta charset="utf-8">
<link href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" rel="stylesheet"/>
<script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
<style>
html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }
.maplibregl-ctrl { display: none !important; }
</style>
</head><body><div id="map"></div>
<script>
window.renderRealMap = (opts) => new Promise((resolve, reject) => {
  const map = new maplibregl.Map({
    container: "map",
    style: opts.style,
    center: opts.center,
    zoom: opts.zoom,
    pitch: opts.pitch || 0,
    bearing: opts.bearing || 0,
    attributionControl: false,
    interactive: false,
    fadeDuration: 0
  });
  const timer = setTimeout(() => reject(new Error("MapLibre render timeout")), 30000);
  map.on("idle", () => {
    clearTimeout(timer);
    const pts = {};
    for (const [k, ll] of Object.entries(opts.points || {})) {
      const p = map.project(ll);
      pts[k] = [Number(p.x.toFixed(1)), Number(p.y.toFixed(1))];
    }
    resolve(pts);
  });
});
</script></body></html>"""


def _ensure_cache_ready(force: bool = False) -> dict:
    MAP_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    projections = {}
    if PROJECTIONS_FILE.is_file() and not force:
        projections = json.loads(PROJECTIONS_FILE.read_text(encoding="utf-8"))

    missing = [
        key
        for key in MAP_SPECS
        if force or key not in projections or not (MAP_CACHE_DIR / f"{key}.png").is_file()
    ]
    if not missing:
        return projections

    styles_by_theme = {t: _build_apple_mapkit_style(t) for t in ("local", "europe", "stadium")}
    harness = _maplibre_harness_html()

    with sync_playwright() as p:
        launch_kwargs = {"headless": True}
        if Path(CHROME_PATH).is_file():
            launch_kwargs["executable_path"] = CHROME_PATH
        browser = p.chromium.launch(**launch_kwargs)
        for key in missing:
            spec = MAP_SPECS[key]
            ctx = browser.new_context(
                viewport={"width": spec["width"], "height": spec["height"]},
                device_scale_factor=2,
            )
            page = ctx.new_page()
            page.set_content(harness, wait_until="networkidle")
            pts = page.evaluate(
                "(opts) => window.renderRealMap(opts)",
                {
                    "style": styles_by_theme[spec["theme"]],
                    "center": spec["center"],
                    "zoom": spec["zoom"],
                    "pitch": spec["pitch"],
                    "bearing": spec["bearing"],
                    "points": {k: list(v) for k, v in spec["points"].items()},
                },
            )
            page.screenshot(path=str(MAP_CACHE_DIR / f"{key}.png"))
            projections[key] = pts
            ctx.close()
        browser.close()

    PROJECTIONS_FILE.write_text(json.dumps(projections, indent=2), encoding="utf-8")
    return projections


@lru_cache(maxsize=1)
def _cached_projections() -> dict:
    return _ensure_cache_ready(force=False)


def _cached_map_uri(key: str) -> str:
    _cached_projections()
    return asset_data_uri(f"_internal/appstore-assets/_map_cache/{key}.png")


def _cluster_pin(x: float, y: float, count: int, radius: int = 28) -> str:
    font_size = int(radius * 0.82)
    return (
        f'<g filter="url(#pp-pin-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="{radius}" fill="#007AFF" stroke="#FFFFFF" stroke-width="4"/>'
        f'<text x="0" y="{font_size * 0.35:.1f}" text-anchor="middle" '
        f'font-family="SFPro, -apple-system, sans-serif" font-size="{font_size}" '
        f'font-weight="700" fill="#FFFFFF">{count}</text>'
        f"</g>"
    )


def _photo_pin(x: float, y: float, radius: int, uri: str, clip_id: str, ring: str = "#FFFFFF") -> str:
    d = radius * 2
    return (
        f'<g filter="url(#pp-pin-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="{radius + 4}" fill="{ring}"/>'
        f'<image href="{uri}" x="{-radius}" y="{-radius}" width="{d}" height="{d}" '
        f'preserveAspectRatio="xMidYMid slice" clip-path="url(#{clip_id})"/>'
        f'<circle cx="0" cy="0" r="{radius}" fill="none" stroke="rgba(255,255,255,0.9)" stroke-width="2.5"/>'
        f"</g>"
    )


def _restaurant_pin(x: float, y: float, radius: int = 26) -> str:
    return (
        f'<g filter="url(#pp-pin-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="{radius}" fill="#B83326" stroke="#FFFFFF" stroke-width="4"/>'
        f'<path d="M-7,-10 L-7,-1 M-4,-10 L-4,-1 M-1,-10 L-1,-1 M-4,-1 L-4,10 '
        f'M5,-10 C8,-10 9,-6 9,-2 C9,1 7,2 5,2 L5,10" '
        f'fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'
        f'<circle cx="{radius * 0.66:.1f}" cy="{radius * 0.66:.1f}" r="9" fill="#1C1F24" stroke="#FFFFFF" stroke-width="2"/>'
        f'<path d="M{radius * 0.66:.1f},{radius * 0.66 - 4.2:.1f} l1.3,2.7 3,.4 -2.2,2.1 .5,3 -2.6,-1.4 -2.6,1.4 .5,-3 -2.2,-2.1 3,-.4 z" fill="#FFC24D"/>'
        f"</g>"
    )


def _flight_arc(x1: float, y1: float, x2: float, y2: float, color: str, dashed: bool = True, lift: float = 48) -> str:
    mx = (x1 + x2) / 2
    my = min(y1, y2) - lift
    dash_attr = 'stroke-dasharray="9 7"' if dashed else ""
    width = "3.4" if dashed else "5.2"
    return (
        f'<path d="M{x1:.1f},{y1:.1f} Q{mx:.1f},{my:.1f} {x2:.1f},{y2:.1f}" fill="none" '
        f'stroke="{color}" stroke-width="{width}" {dash_attr} stroke-linecap="round" opacity="0.94"/>'
    )


def _origin_badge(x: float, y: float, code: str, solid_dark: bool = False) -> str:
    if solid_dark:
        return (
            f'<g filter="url(#eu-shadow)" transform="translate({x:.1f},{y:.1f})">'
            f'<circle cx="0" cy="0" r="24" fill="#181A1F" stroke="#FFFFFF" stroke-width="3.5"/>'
            f'<path d="M-8,2 L10,-3 L11,-1 L-2,4 L-2,9 L-5,9 L-5,4 L-10,5 L-11,3 Z" fill="#FFFFFF"/>'
            f'<text x="0" y="39" text-anchor="middle" font-family="SFPro, -apple-system, sans-serif" '
            f'font-size="14" font-weight="800" fill="#1C1F24" '
            f'style="paint-order:stroke;stroke:#FFFFFF;stroke-width:4px;">{code}</text>'
            f"</g>"
        )
    return (
        f'<g filter="url(#eu-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="28" fill="#FFFFFF" stroke="url(#eu-dual-ring)" stroke-width="4.8"/>'
        f'<path d="M-9,-2 L10,-7 L11,-4 L-2,0 L-2,6 L-5,6 L-5,0 L-11,2 L-12,-1 Z" fill="#1C1F24"/>'
        f'<rect x="-20" y="8" width="40" height="16" rx="8" fill="#1C1F24"/>'
        f'<text x="0" y="19.5" text-anchor="middle" font-family="SFPro, -apple-system, sans-serif" '
        f'font-size="11" font-weight="800" fill="#FFFFFF">{code}</text>'
        f"</g>"
    )


def _destination_plane_badge(x: float, y: float, code: str, color: str) -> str:
    return (
        f'<g filter="url(#eu-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="24" fill="{color}" stroke="#FFFFFF" stroke-width="3.5"/>'
        f'<path d="M-9,-3 L10,3 L9,6 L-2,2 L-6,8 L-9,7 L-6,1 L-11,-1 Z" fill="#FFFFFF"/>'
        f'<text x="0" y="39" text-anchor="middle" font-family="SFPro, -apple-system, sans-serif" '
        f'font-size="14" font-weight="800" fill="#1C1F24" '
        f'style="paint-order:stroke;stroke:#FFFFFF;stroke-width:4px;">{code}</text>'
        f"</g>"
    )


def _city_thumb_pin(x: float, y: float, code: str, uri: str, ring_color: str, clip_id: str, radius: int = 21) -> str:
    d = radius * 2
    return (
        f'<g filter="url(#eu-shadow)" transform="translate({x:.1f},{y:.1f})">'
        f'<circle cx="0" cy="0" r="{radius + 3.2}" fill="{ring_color}"/>'
        f'<image href="{uri}" x="{-radius}" y="{-radius}" width="{d}" height="{d}" '
        f'preserveAspectRatio="xMidYMid slice" clip-path="url(#{clip_id})"/>'
        f'<circle cx="0" cy="0" r="{radius}" fill="none" stroke="#FFFFFF" stroke-width="2"/>'
        f'<rect x="-18" y="{radius - 5}" width="36" height="15" rx="7.5" fill="{ring_color}" stroke="#FFFFFF" stroke-width="1.5"/>'
        f'<text x="0" y="{radius + 6}" text-anchor="middle" font-family="SFPro, -apple-system, sans-serif" '
        f'font-size="10" font-weight="800" fill="#FFFFFF">{code}</text>'
        f"</g>"
    )


def render_warsaw_map_svg(wide: bool = False) -> str:
    key = "warsaw_wide" if wide else "warsaw_portrait"
    spec = MAP_SPECS[key]
    w, h = spec["width"], spec["height"]
    pts = _cached_projections()[key]
    bg_uri = _cached_map_uri(key)

    concert_uri = asset_data_uri("site/assets/card-concert.webp")
    warsaw_uri = asset_data_uri("_internal/city-thumbs-cache/warsaw-poland.webp")
    runners_uri = asset_data_uri("tmp/slides/race.jpg")
    festival_uri = asset_data_uri("tmp/slides/concert.jpg")

    clips = (
        '<clipPath id="wp-c1"><circle cx="0" cy="0" r="27"/></clipPath>'
        '<clipPath id="wp-c2"><circle cx="0" cy="0" r="26"/></clipPath>'
        '<clipPath id="wp-c3"><circle cx="0" cy="0" r="26"/></clipPath>'
        '<clipPath id="wp-c4"><circle cx="0" cy="0" r="24"/></clipPath>'
    )
    pins = [
        _cluster_pin(*pts["c10"], 10, 25),
        _cluster_pin(*pts["c23_n"], 23, 28),
        _cluster_pin(*pts["c18_nw"], 18, 27),
        _cluster_pin(*pts["c36"], 36, 31),
        _cluster_pin(*pts["c71"], 71, 35),
        _cluster_pin(*pts["c21"], 21, 27),
        _cluster_pin(*pts["c51"], 51, 32),
        _cluster_pin(*pts["c23_s"], 23, 28),
        _restaurant_pin(*pts["rest"], 27),
        _photo_pin(*pts["p_concert"], 27, concert_uri, "wp-c1"),
        _photo_pin(*pts["p_warsaw"], 26, warsaw_uri, "wp-c3"),
    ]
    if not wide:
        pins.extend([
            _cluster_pin(*pts["c26"], 26, 27),
            _cluster_pin(*pts["c18_sw"], 18, 26),
            _photo_pin(*pts["p_festival"], 26, festival_uri, "wp-c2"),
            _photo_pin(*pts["p_runners"], 24, runners_uri, "wp-c4"),
        ])

    return (
        f'<svg class="pp-map-svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        '<filter id="pp-pin-shadow" x="-30%" y="-30%" width="160%" height="160%">'
        '<feDropShadow dx="0" dy="4" stdDeviation="4.5" flood-color="#0B1829" flood-opacity="0.28"/>'
        "</filter>"
        f"{clips}"
        "</defs>"
        f'<image href="{bg_uri}" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none"/>'
        f"{''.join(pins)}"
        "</svg>"
    )


def render_europe_map_svg(
    highlight_route: tuple[str, str] | None = None,
    airline_color: str = "#0D48BD",
    wide: bool = False,
) -> str:
    defs = (
        "<defs>"
        '<filter id="eu-shadow" x="-35%" y="-35%" width="170%" height="170%">'
        '<feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#0B1B2E" flood-opacity="0.3"/>'
        "</filter>"
        '<linearGradient id="eu-dual-ring" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0%" stop-color="#0D48BD"/>'
        '<stop offset="100%" stop-color="#C6007E"/>'
        "</linearGradient>"
        '<clipPath id="eu-c-vlc"><circle cx="0" cy="0" r="18"/></clipPath>'
        '<clipPath id="eu-c-bcn"><circle cx="0" cy="0" r="16"/></clipPath>'
        '<clipPath id="eu-c-fco"><circle cx="0" cy="0" r="18"/></clipPath>'
        '<clipPath id="eu-c-ltn"><circle cx="0" cy="0" r="18"/></clipPath>'
        '<clipPath id="eu-c-lis"><circle cx="0" cy="0" r="17"/></clipPath>'
        "</defs>"
    )

    if highlight_route is not None:
        src_code, dst_code = highlight_route
        route_slug = f"{src_code.lower()}_{dst_code.lower()}"
        key = f"europe_route_{route_slug}_{'wide' if wide else 'portrait'}"
        if key not in MAP_SPECS:
            key = "europe_route_waw_vlc_wide" if wide else "europe_route_waw_vlc_portrait"
        spec = MAP_SPECS[key]
        w, h = spec["width"], spec["height"]
        pts = _cached_projections()[key]
        bg_uri = _cached_map_uri(key)
        sx, sy = pts[src_code]
        dx, dy = pts[dst_code]
        arc = _flight_arc(sx, sy, dx, dy, airline_color, dashed=False, lift=36 if wide else 42)
        origin = _origin_badge(sx, sy, src_code, solid_dark=True)
        dest = _destination_plane_badge(dx, dy, dst_code, airline_color)
        return (
            f'<svg class="pp-map-svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
            f"{defs}"
            f'<image href="{bg_uri}" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none"/>'
            f"{arc}{origin}{dest}"
            "</svg>"
        )

    key = "europe_wide" if wide else "europe_portrait"
    spec = MAP_SPECS[key]
    w, h = spec["width"], spec["height"]
    pts = _cached_projections()[key]
    bg_uri = _cached_map_uri(key)
    ox, oy = pts["WAW"]

    destinations = [
        ("VLC", "_internal/city-thumbs-cache/valencia-spain.webp", "#0D48BD", "eu-c-vlc", 18, 52 if wide else 44),
        ("BCN", "_internal/city-thumbs-cache/barcelona-spain.webp", "#C6007E", "eu-c-bcn", 16, 44 if wide else 36),
        ("FCO", "_internal/city-thumbs-cache/rome-italy.webp", "#C6007E", "eu-c-fco", 18, 34 if wide else 34),
        ("LTN", "_internal/city-thumbs-cache/london-united-kingdom.webp", "#0D48BD", "eu-c-ltn", 18, 54 if wide else 46),
        ("LIS", "_internal/city-thumbs-cache/lisbon-portugal.webp", "#0D48BD", "eu-c-lis", 17, 82 if wide else 64),
    ]
    arcs = []
    pins = []
    for code, rel_path, color, clip_id, radius, lift in destinations:
        dx, dy = pts[code]
        arcs.append(_flight_arc(ox, oy, dx, dy, color, dashed=True, lift=lift))
        uri = asset_data_uri(rel_path)
        pins.append(_city_thumb_pin(dx, dy, code, uri, color, clip_id, radius=radius))

    origin = _origin_badge(ox, oy, "WAW", solid_dark=False)
    return (
        f'<svg class="pp-map-svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
        f"{defs}"
        f'<image href="{bg_uri}" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none"/>'
        f"{''.join(arcs)}"
        f"{''.join(pins)}"
        f"{origin}"
        "</svg>"
    )


def render_stadium_map_svg(wide: bool = False) -> str:
    key = "stadium_wide" if wide else "stadium_portrait"
    spec = MAP_SPECS[key]
    w, h = spec["width"], spec["height"]
    sx, sy = _cached_projections()[key]["stadium"]
    bg_uri = _cached_map_uri(key)
    return (
        f'<svg class="pp-map-svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        '<filter id="st-shadow" x="-30%" y="-30%" width="160%" height="160%">'
        '<feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="#0D1924" flood-opacity="0.34"/>'
        "</filter>"
        "</defs>"
        f'<image href="{bg_uri}" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none"/>'
        f'<g filter="url(#st-shadow)" transform="translate({sx:.1f},{sy - 8:.1f})">'
        '<circle cx="0" cy="0" r="23" fill="#E02D2D" stroke="#FFFFFF" stroke-width="3.5"/>'
        '<circle cx="0" cy="0" r="10.5" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>'
        '<polygon points="0,-6 5.5,-2 3.5,4.5 -3.5,4.5 -5.5,-2" fill="#FFFFFF"/>'
        "</g>"
        "</svg>"
    )


def render_run_route_map_svg(wide: bool = False) -> str:
    key = "valencia_run_wide" if wide else "valencia_run_portrait"
    spec = MAP_SPECS[key]
    w, h = spec["width"], spec["height"]
    pts = _cached_projections()[key]
    bg_uri = _cached_map_uri(key)
    rx, ry = pts["runner"]
    route_coords = [pts[f"wp_{i}"] for i in range(len(VALENCIA_RUN_WAYPOINTS))]
    path_d = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in route_coords)
    sx, sy = route_coords[0]
    ex, ey = route_coords[-1]
    return (
        f'<svg class="pp-map-svg" viewBox="0 0 {w} {h}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        '<filter id="rn-shadow" x="-30%" y="-30%" width="160%" height="160%">'
        '<feDropShadow dx="0" dy="4" stdDeviation="4.5" flood-color="#0D1924" flood-opacity="0.32"/>'
        "</filter>"
        "</defs>"
        f'<image href="{bg_uri}" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none"/>'
        f'<path d="{path_d}" fill="none" stroke="#FFFFFF" stroke-width="9.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>'
        f'<path d="{path_d}" fill="none" stroke="#E85A2A" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'
        f'<circle cx="{sx:.1f}" cy="{sy:.1f}" r="6" fill="#FFFFFF" stroke="#E85A2A" stroke-width="3"/>'
        f'<circle cx="{ex:.1f}" cy="{ey:.1f}" r="6" fill="#E85A2A" stroke="#FFFFFF" stroke-width="2.5"/>'
        f'<g filter="url(#rn-shadow)" transform="translate({rx:.1f},{ry:.1f})">'
        '<circle cx="0" cy="0" r="23" fill="#E02D2D" stroke="#FFFFFF" stroke-width="3.5"/>'
        '<circle cx="3" cy="-9" r="3.4" fill="#FFFFFF"/>'
        '<path d="M-6,-2 L2,-4 L8,0 M2,-4 L-1,4 L6,10 M-1,4 L-8,9" '
        'fill="none" stroke="#FFFFFF" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>'
        "</g>"
        "</svg>"
    )
