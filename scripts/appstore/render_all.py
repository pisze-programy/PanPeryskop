from __future__ import annotations

import argparse
import io
import sys
import tempfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import Browser, Page, sync_playwright

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_ROOT = PROJECT_ROOT / "scripts"
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

from appstore.compositions import (  # noqa: E402
    TARGET_SPECS,
    get_slide_filename,
    render_slide_html,
)
from appstore.header_search import (  # noqa: E402
    HEADER_SEARCH_SPECS,
    render_asc_preview_html,
    render_header_search_html,
)

ASSETS_ROOT = PROJECT_ROOT / "_internal" / "appstore-assets"
QA_DIR = ASSETS_ROOT / "_qa"

ONLY_ALIAS_MAP: dict[str, list[str]] = {
    "all": ["iphone_dynamic_island", "iphone_duo_inner", "iphone_duo_outer", "ipad_13", "header"],
    "iphone": ["iphone_dynamic_island"],
    "iphone-dynamic-island": ["iphone_dynamic_island"],
    "duo-inner": ["iphone_duo_inner"],
    "iphone-duo-inner": ["iphone_duo_inner"],
    "duo-outer": ["iphone_duo_outer"],
    "iphone-duo-outer": ["iphone_duo_outer"],
    "duo": ["iphone_duo_inner", "iphone_duo_outer"],
    "ipad": ["ipad_13"],
    "ipad-13": ["ipad_13"],
    "header": ["header"],
    "header-search": ["header"],
}


def _save_flat_rgb_png(png_bytes: bytes, output_path: Path, expected_size: tuple[int, int]) -> tuple[int, int]:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(io.BytesIO(png_bytes)) as img:
        rgb = img.convert("RGB")
        if rgb.size != expected_size:
            raise RuntimeError(
                f"Dimension mismatch for {output_path}: got {rgb.size}, expected {expected_size}"
            )
        rgb.save(output_path, format="PNG", optimize=True)
        return rgb.size


def _render_html_to_png(
    page: Page,
    html: str,
    width: int,
    height: int,
    output_path: Path,
    tmp_dir: Path,
) -> list[str]:
    html_file = tmp_dir / f"{output_path.stem}.html"
    html_file.write_text(html, encoding="utf-8")
    page.goto(html_file.as_uri(), wait_until="load")
    page.evaluate(
        """() => document.fonts.ready.then(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )"""
    )
    broken_images: list[str] = page.evaluate(
        """() => {
            const imgs = Array.from(document.querySelectorAll('img'));
            return imgs
                .filter((img) => !img.complete || img.naturalWidth === 0)
                .map((img) => img.getAttribute('src') || '<empty>');
        }"""
    )
    png_bytes = page.screenshot(type="png", full_page=False)
    actual_size = _save_flat_rgb_png(png_bytes, output_path, (width, height))
    print(f"OK {output_path.relative_to(PROJECT_ROOT)} ({actual_size[0]}x{actual_size[1]}, RGB)")
    if broken_images:
        print(f"WARN broken images in {output_path.name}: {broken_images}", file=sys.stderr)
    return broken_images


def _build_contact_sheet(target_key: str) -> Path:
    spec = TARGET_SPECS[target_key]
    slide_paths = [
        ASSETS_ROOT / spec.output_dir / get_slide_filename(idx)
        for idx in range(1, 7)
    ]
    missing = [p for p in slide_paths if not p.exists()]
    if missing:
        raise FileNotFoundError(f"Missing slides for contact sheet {target_key}: {missing}")

    target_h = 1040
    gutter = 6
    resized: list[Image.Image] = []
    for path in slide_paths:
        with Image.open(path) as img:
            rgb = img.convert("RGB")
            ratio = target_h / rgb.height
            resized.append(rgb.resize((int(round(rgb.width * ratio)), target_h), Image.Resampling.LANCZOS))

    total_w = sum(im.width for im in resized) + gutter * (len(resized) - 1)
    sheet = Image.new("RGB", (total_w, target_h), (14, 17, 23))
    cursor_x = 0
    for im in resized:
        sheet.paste(im, (cursor_x, 0))
        cursor_x += im.width + gutter

    QA_DIR.mkdir(parents=True, exist_ok=True)
    out_path = QA_DIR / spec.contact_filename
    sheet.save(out_path, format="PNG", optimize=True)
    print(f"OK {out_path.relative_to(PROJECT_ROOT)} ({sheet.width}x{sheet.height}, RGB)")
    return out_path


def _copy_previews(preview_dir: Path) -> None:
    preview_dir.mkdir(parents=True, exist_ok=True)
    for spec in TARGET_SPECS.values():
        src = QA_DIR / spec.contact_filename
        if src.exists():
            dst = preview_dir / spec.contact_filename
            dst.write_bytes(src.read_bytes())
            print(f"PREVIEW {dst}")

    universal_src = ASSETS_ROOT / "header-search" / "universal-5244x2950.png"
    if universal_src.exists():
        dst = preview_dir / "universal-5244x2950-preview.png"
        with Image.open(universal_src) as img:
            rgb = img.convert("RGB")
            if universal_src.stat().st_size > 3_800_000:
                rgb = rgb.resize((2622, 1475), Image.Resampling.LANCZOS)
            rgb.save(dst, format="PNG", optimize=True)
        print(f"PREVIEW {dst}")

    asc_preview_src = QA_DIR / "preview-asc-header-search.png"
    if asc_preview_src.exists():
        dst = preview_dir / "preview-asc-header-search.png"
        dst.write_bytes(asc_preview_src.read_bytes())
        print(f"PREVIEW {dst}")


def _parse_targets(only_arg: str) -> list[str]:
    selected: list[str] = []
    for token in only_arg.split(","):
        key = token.strip().lower()
        if not key:
            continue
        if key not in ONLY_ALIAS_MAP:
            raise ValueError(f"Unknown --only value: {key}")
        for mapped in ONLY_ALIAS_MAP[key]:
            if mapped not in selected:
                selected.append(mapped)
    return selected


def _parse_slides(slides_arg: str | None) -> list[int]:
    if not slides_arg:
        return [1, 2, 3, 4, 5, 6]
    indices = [int(item.strip()) for item in slides_arg.split(",") if item.strip()]
    for idx in indices:
        if idx < 1 or idx > 6:
            raise ValueError(f"Slide index out of range 1..6: {idx}")
    return indices


def _render_device_target(
    browser: Browser,
    target_key: str,
    slide_indices: list[int],
    tmp_dir: Path,
    skip_qa: bool,
) -> int:
    spec = TARGET_SPECS[target_key]
    broken_count = 0
    context = browser.new_context(
        viewport={"width": spec.width, "height": spec.height},
        device_scale_factor=1,
    )
    page = context.new_page()
    try:
        for slide_idx in slide_indices:
            html = render_slide_html(target_key, slide_idx, str(PROJECT_ROOT))
            out_path = ASSETS_ROOT / spec.output_dir / get_slide_filename(slide_idx)
            broken = _render_html_to_png(page, html, spec.width, spec.height, out_path, tmp_dir)
            broken_count += len(broken)
    finally:
        context.close()
    if not skip_qa:
        all_slides_present = all(
            (ASSETS_ROOT / spec.output_dir / get_slide_filename(idx)).exists()
            for idx in range(1, 7)
        )
        if all_slides_present:
            _build_contact_sheet(target_key)
    return broken_count


def _render_header_targets(browser: Browser, tmp_dir: Path, skip_qa: bool) -> int:
    broken_count = 0
    for variant, spec in HEADER_SEARCH_SPECS.items():
        context = browser.new_context(
            viewport={"width": spec.width, "height": spec.height},
            device_scale_factor=1,
        )
        page = context.new_page()
        try:
            html = render_header_search_html(variant, str(PROJECT_ROOT), debug_safe_zone=False)
            out_path = ASSETS_ROOT / "header-search" / spec.filename
            broken = _render_html_to_png(page, html, spec.width, spec.height, out_path, tmp_dir)
            broken_count += len(broken)
            if not skip_qa:
                debug_html = render_header_search_html(variant, str(PROJECT_ROOT), debug_safe_zone=True)
                debug_path = QA_DIR / spec.debug_filename
                broken_dbg = _render_html_to_png(
                    page, debug_html, spec.width, spec.height, debug_path, tmp_dir
                )
                broken_count += len(broken_dbg)
        finally:
            context.close()
    if not skip_qa:
        universal_path = ASSETS_ROOT / "header-search" / "universal-5244x2950.png"
        if universal_path.exists():
            context = browser.new_context(
                viewport={"width": 2200, "height": 1500},
                device_scale_factor=1,
            )
            page = context.new_page()
            try:
                preview_html = render_asc_preview_html(universal_path, str(PROJECT_ROOT))
                preview_out = QA_DIR / "preview-asc-header-search.png"
                broken_prev = _render_html_to_png(
                    page, preview_html, 2200, 1500, preview_out, tmp_dir
                )
                broken_count += len(broken_prev)
            finally:
                context.close()
    return broken_count


def _resolve_chromium_executable() -> str | None:
    cache_root = Path.home() / "Library" / "Caches" / "ms-playwright"
    patterns = [
        "chromium-*/chrome-mac-*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell",
    ]
    for pattern in patterns:
        matches = sorted(cache_root.glob(pattern), reverse=True)
        for candidate in matches:
            if candidate.is_file():
                return str(candidate)
    chrome_app = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    if chrome_app.is_file():
        return str(chrome_app)
    return None


def _run_pipeline(
    targets: list[str],
    slide_indices: list[int],
    skip_qa: bool,
    preview_dir: Path | None,
) -> int:
    total_broken = 0
    executable_path = _resolve_chromium_executable()
    with tempfile.TemporaryDirectory(prefix="panperyskop-asc-") as tmp_str:
        tmp_dir = Path(tmp_str)
        with sync_playwright() as pw:
            launch_kwargs: dict[str, object] = {
                "headless": True,
                "args": ["--allow-file-access-from-files", "--disable-web-security"],
            }
            if executable_path:
                launch_kwargs["executable_path"] = executable_path
            browser: Browser = pw.chromium.launch(**launch_kwargs)
            for target in targets:
                if target == "header":
                    total_broken += _render_header_targets(browser, tmp_dir, skip_qa)
                else:
                    total_broken += _render_device_target(
                        browser, target, slide_indices, tmp_dir, skip_qa
                    )
            browser.close()
    if preview_dir is not None:
        _copy_previews(preview_dir)
    return total_broken


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render Pan Peryskop App Store Connect 2026 assets.")
    parser.add_argument("--only", default="all", help="Comma-separated targets: all, iphone, duo, duo-inner, duo-outer, ipad, header")
    parser.add_argument("--slides", default=None, help="Optional comma-separated slide indices 1..6")
    parser.add_argument("--skip-qa", action="store_true", help="Skip contact sheets and safe-zone debug overlays")
    parser.add_argument("--copy-preview-dir", default=None, help="Copy contact sheets and universal preview to directory")
    args = parser.parse_args(argv)

    targets = _parse_targets(args.only)
    slide_indices = _parse_slides(args.slides)
    preview_dir = Path(args.copy_preview_dir) if args.copy_preview_dir else None
    broken_count = _run_pipeline(targets, slide_indices, args.skip_qa, preview_dir)
    if broken_count > 0:
        print(f"ERROR: detected {broken_count} broken images during render.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
