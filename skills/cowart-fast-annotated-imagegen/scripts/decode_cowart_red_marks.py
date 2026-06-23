#!/usr/bin/env python3
"""Decode red tldraw freehand marks into source-image pixel regions."""

from __future__ import annotations

import argparse
import base64
import json
import math
import struct
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def decode_points(path: str) -> list[tuple[float, float, float]]:
    raw = base64.b64decode(path + ("=" * ((4 - len(path) % 4) % 4)))
    if len(raw) < 12:
        return []
    x, y, z = struct.unpack_from("<fff", raw, 0)
    points = [(x, y, z)]
    offset = 12
    while offset + 6 <= len(raw):
        dx, dy, dz = struct.unpack_from("<eee", raw, offset)
        x += float(dx)
        y += float(dy)
        z += float(dz)
        points.append((x, y, z))
        offset += 6
    return points


def load_canvas(cowart_url: str) -> dict:
    with urllib.request.urlopen(cowart_url.rstrip("/") + "/api/canvas", timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def resolve_asset_path(project_dir: Path, asset_src: str) -> Path | None:
    if not asset_src:
        return None
    if asset_src.startswith("/page-assets/"):
        parts = asset_src.strip("/").split("/")
        if len(parts) >= 3:
            page_id = parts[1]
            filename = parts[-1]
            return project_dir / "canvas" / "pages" / page_id / "assets" / filename
    possible = Path(asset_src)
    if possible.is_absolute():
        return possible
    return None


def merge_regions(items: list[dict], gap: int) -> list[dict]:
    regions: list[dict] = []

    def is_close(a: dict, b: dict) -> bool:
        ax0, ay0, ax1, ay1 = a["box"]
        bx0, by0, bx1, by1 = b["box"]
        return not (ax1 + gap < bx0 or bx1 + gap < ax0 or ay1 + gap < by0 or by1 + gap < ay0)

    for item in sorted(items, key=lambda value: (value["box"][1], value["box"][0])):
        for region in regions:
            if is_close(region, item):
                region["box"] = [
                    min(region["box"][0], item["box"][0]),
                    min(region["box"][1], item["box"][1]),
                    max(region["box"][2], item["box"][2]),
                    max(region["box"][3], item["box"][3]),
                ]
                region["shapeIds"].extend(item["shapeIds"])
                break
        else:
            regions.append({"box": item["box"][:], "shapeIds": item["shapeIds"][:]})
    return regions


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project-dir", required=True)
    parser.add_argument("--cowart-url", default="http://127.0.0.1:43217")
    parser.add_argument("--source-shape-id", required=True)
    parser.add_argument("--source-image")
    parser.add_argument("--out-prefix", required=True)
    parser.add_argument("--merge-gap", type=int, default=4)
    args = parser.parse_args()

    project_dir = Path(args.project_dir)
    canvas = load_canvas(args.cowart_url)
    store = canvas["snapshot"]["store"]
    records = list(store.values())

    if args.source_shape_id not in store:
        raise SystemExit(f"Source shape not found: {args.source_shape_id}")
    source_shape = store[args.source_shape_id]
    if source_shape.get("type") != "image":
        raise SystemExit(f"Source shape is not an image: {args.source_shape_id}")

    source_image = Path(args.source_image) if args.source_image else None
    if source_image is None:
        asset_id = source_shape.get("props", {}).get("assetId")
        asset = store.get(asset_id) if asset_id else None
        source_image = resolve_asset_path(project_dir, asset.get("props", {}).get("src", "")) if asset else None
    if source_image is None or not source_image.exists():
        raise SystemExit(f"Source image file not found: {source_image}")

    sx = float(source_shape.get("x", 0))
    sy = float(source_shape.get("y", 0))
    sw = float(source_shape["props"]["w"])
    sh = float(source_shape["props"]["h"])
    image = Image.open(source_image).convert("RGB")
    iw, ih = image.size
    scale_x = iw / sw
    scale_y = ih / sh

    raw_regions: list[dict] = []
    for record in records:
        if not isinstance(record, dict) or record.get("type") != "draw":
            continue
        props = record.get("props", {})
        if props.get("color") != "red":
            continue

        points: list[tuple[float, float, float]] = []
        for segment in props.get("segments") or []:
            path = segment.get("path")
            if path:
                points.extend(decode_points(path))
        if not points:
            continue

        scale = float(props.get("scale") or 1)
        scale_shape_x = float(props.get("scaleX") or 1)
        scale_shape_y = float(props.get("scaleY") or 1)
        xs = [float(record.get("x", 0)) + point[0] * scale * scale_shape_x for point in points]
        ys = [float(record.get("y", 0)) + point[1] * scale * scale_shape_y for point in points]
        expand = max(8, {"s": 8, "m": 12, "l": 18, "xl": 24}.get(props.get("size"), 10))
        x0, y0, x1, y1 = min(xs) - expand, min(ys) - expand, max(xs) + expand, max(ys) + expand

        ix0 = max(x0, sx)
        iy0 = max(y0, sy)
        ix1 = min(x1, sx + sw)
        iy1 = min(y1, sy + sh)
        if ix1 <= ix0 or iy1 <= iy0:
            continue

        box = [
            int(max(0, math.floor((ix0 - sx) * scale_x))),
            int(max(0, math.floor((iy0 - sy) * scale_y))),
            int(min(iw, math.ceil((ix1 - sx) * scale_x))),
            int(min(ih, math.ceil((iy1 - sy) * scale_y))),
        ]
        if box[2] - box[0] >= 8 and box[3] - box[1] >= 8:
            raw_regions.append({"box": box, "shapeIds": [record["id"]]})

    regions = merge_regions(raw_regions, args.merge_gap)
    regions = [
        region
        for region in regions
        if (region["box"][2] - region["box"][0]) < iw * 0.9
        and (region["box"][3] - region["box"][1]) < ih * 0.9
    ]
    for index, region in enumerate(regions, 1):
        x0, y0, x1, y1 = region["box"]
        region["index"] = index
        region["w"] = x1 - x0
        region["h"] = y1 - y0

    out_prefix = Path(args.out_prefix)
    out_prefix.parent.mkdir(parents=True, exist_ok=True)
    overlay_path = out_prefix.with_name(out_prefix.name + "-overlay.png")
    regions_path = out_prefix.with_name(out_prefix.name + "-regions.json")

    annotated = image.copy()
    draw = ImageDraw.Draw(annotated)
    try:
        font = ImageFont.truetype("arial.ttf", 20)
    except OSError:
        font = None
    for region in regions:
        x0, y0, x1, y1 = region["box"]
        draw.rectangle([x0, y0, x1, y1], outline=(255, 0, 0), width=3)
        draw.rectangle([x0, y0, x0 + 28, y0 + 26], fill=(255, 0, 0))
        draw.text((x0 + 5, y0 + 2), str(region["index"]), fill=(255, 255, 255), font=font)
    annotated.save(overlay_path)

    payload = {
        "sourceImage": str(source_image),
        "sourceShapeId": args.source_shape_id,
        "imageSize": [iw, ih],
        "displaySize": [sw, sh],
        "regions": regions,
        "overlay": str(overlay_path),
    }
    regions_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "rawRedDraws": len(raw_regions), "regions": len(regions), "overlay": str(overlay_path), "regionsJson": str(regions_path)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

