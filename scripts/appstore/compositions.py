from __future__ import annotations

from dataclasses import dataclass

from . import hardware, screens, tokens


@dataclass(frozen=True)
class TargetSpec:
    key: str
    output_dir: str
    contact_filename: str
    width: int
    height: int
    device: str
    screen_mode: str
    use_editorial: bool
    copy_top: int
    copy_margin_x: int
    copy_max_height: int
    headline_px: int
    subcaption_px: int
    subcaption_gap: int
    subcaption_max_width: int
    device_width: int
    device_height: int
    device_top: int


TARGET_SPECS: dict[str, TargetSpec] = {
    "iphone_dynamic_island": TargetSpec(
        key="iphone_dynamic_island",
        output_dir="iphone-dynamic-island",
        contact_filename="contact-iphone.png",
        width=1206,
        height=2622,
        device="iphone_pro_di",
        screen_mode="iphone",
        use_editorial=False,
        copy_top=118,
        copy_margin_x=84,
        copy_max_height=492,
        headline_px=108,
        subcaption_px=37,
        subcaption_gap=22,
        subcaption_max_width=1038,
        device_width=896,
        device_height=1852,
        device_top=668,
    ),
    "iphone_duo_inner": TargetSpec(
        key="iphone_duo_inner",
        output_dir="iphone-duo-inner",
        contact_filename="contact-duo-inner.png",
        width=2007,
        height=2853,
        device="iphone_duo_inner",
        screen_mode="duo_inner",
        use_editorial=True,
        copy_top=112,
        copy_margin_x=112,
        copy_max_height=484,
        headline_px=124,
        subcaption_px=43,
        subcaption_gap=24,
        subcaption_max_width=1520,
        device_width=1640,
        device_height=2050,
        device_top=660,
    ),
    "iphone_duo_outer": TargetSpec(
        key="iphone_duo_outer",
        output_dir="iphone-duo-outer",
        contact_filename="contact-duo-outer.png",
        width=1398,
        height=2034,
        device="iphone_duo_outer",
        screen_mode="duo_outer",
        use_editorial=True,
        copy_top=84,
        copy_margin_x=84,
        copy_max_height=368,
        headline_px=92,
        subcaption_px=33,
        subcaption_gap=18,
        subcaption_max_width=1180,
        device_width=1030,
        device_height=1456,
        device_top=492,
    ),
    "ipad_13": TargetSpec(
        key="ipad_13",
        output_dir="ipad-13",
        contact_filename="contact-ipad.png",
        width=2064,
        height=2752,
        device="ipad_pro_13",
        screen_mode="ipad",
        use_editorial=True,
        copy_top=108,
        copy_margin_x=116,
        copy_max_height=460,
        headline_px=122,
        subcaption_px=42,
        subcaption_gap=22,
        subcaption_max_width=1560,
        device_width=1690,
        device_height=2020,
        device_top=624,
    ),
}

CANONICAL_SLIDE_SLUGS: dict[int, str] = {
    1: "01-wydarzenia-mapa",
    2: "02-planuj-rok",
    3: "03-city-break",
    4: "04-mecz-weekend",
    5: "05-wycieczka-biegowa",
    6: "06-wakacje",
}


def get_slide_record(slide_idx: int) -> dict:
    for slide in tokens.SLIDES:
        if int(slide["index"]) == slide_idx:
            return slide
    raise ValueError(f"Unknown slide index: {slide_idx}")


def get_slide_filename(slide_idx: int) -> str:
    slide = get_slide_record(slide_idx)
    raw_slug = str(slide.get("slug") or "").strip()
    if raw_slug.startswith(f"{slide_idx:02d}-"):
        return f"{raw_slug}.png"
    if raw_slug:
        return f"{slide_idx:02d}-{raw_slug}.png"
    return f"{CANONICAL_SLIDE_SLUGS[slide_idx]}.png"


def _composition_css(spec: TargetSpec, editorial: bool) -> str:
    device_left = (spec.width - spec.device_width) // 2
    headline_shadow = (
        "0 8px 28px rgba(0, 0, 0, 0.36)"
        if editorial
        else "0 6px 24px rgba(10, 14, 24, 0.24)"
    )
    return f"""
    html, body {{
        margin: 0;
        padding: 0;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        background: #14171F;
    }}
    .slide-canvas {{
        position: relative;
        width: {spec.width}px;
        height: {spec.height}px;
        overflow: hidden;
        isolation: isolate;
    }}
    .layer-copy {{
        position: absolute;
        top: {spec.copy_top}px;
        left: {spec.copy_margin_x}px;
        right: {spec.copy_margin_x}px;
        max-height: {spec.copy_max_height}px;
        z-index: 6;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
    }}
    .comp-headline {{
        font-size: {spec.headline_px}px;
        line-height: 1.07;
        text-shadow: {headline_shadow};
    }}
    .comp-subcaption {{
        margin: {spec.subcaption_gap}px 0 0 0;
        max-width: {spec.subcaption_max_width}px;
        display: block;
        font-size: {spec.subcaption_px}px;
        font-weight: 600;
        line-height: 1.26;
    }}
    .comp-subcaption .arrow-sub__text {{
        max-width: none;
    }}
    .layer-device {{
        position: absolute;
        left: {device_left}px;
        top: {spec.device_top}px;
        width: {spec.device_width}px;
        height: {spec.device_height}px;
        z-index: 3;
    }}
    """


SLIDE_STATUS_BAR: dict[int, tuple[str, bool]] = {
    1: ("#EFF4EC", False),
    2: ("#FFFFFF", False),
    3: ("#BFE3F8", False),
    4: ("#F2F2F7", False),
    5: ("#FCEEE2", False),
    6: ("#FFFFFF", False),
}


def render_slide_html(target_key: str, slide_idx: int, project_root: str) -> str:
    spec = TARGET_SPECS[target_key]
    slide = get_slide_record(slide_idx)
    editorial = bool(spec.use_editorial and slide.get("use_editorial_on_large", False))
    status_bg, status_dark = SLIDE_STATUS_BAR.get(slide_idx, ("#F5F6F8", False))

    bg_html = tokens.render_background_layers(
        slide_idx=slide_idx,
        width=spec.width,
        height=spec.height,
        editorial=editorial,
    )
    screen_html = screens.render_screen(
        slide_idx=slide_idx,
        mode=spec.screen_mode,
        project_root=project_root,
    )
    device_html = hardware.render_device_frame(
        device=spec.device,
        screen_html=screen_html,
        width_px=spec.device_width,
        height_px=spec.device_height,
        show_status_bar=True,
        status_bar_bg=status_bg,
        status_bar_dark=status_dark,
    )
    accents_html = tokens.render_foreground_accents(
        slide_idx=slide_idx,
        width=spec.width,
        height=spec.height,
        editorial=editorial,
        chips=slide.get("chips", []),
        layout_mode=spec.screen_mode,
    )

    subcaption = str(slide["subcaption"]).replace("→", "").strip()

    return f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width={spec.width}, initial-scale=1.0" />
<style>
{tokens.BASE_CSS(project_root)}
{hardware.HARDWARE_CSS()}
{screens.SCREENS_CSS()}
{_composition_css(spec, editorial)}
</style>
</head>
<body>
  <main class="slide-canvas" data-target="{spec.key}" data-slide="{slide_idx}">
    {bg_html}
    <section class="layer-device">{device_html}</section>
    {accents_html}
    <header class="layer-copy">
      <h1 class="headline comp-headline">{slide["headline_html"]}</h1>
      <p class="arrow-sub comp-subcaption">{subcaption}</p>
    </header>
  </main>
</body>
</html>
"""
