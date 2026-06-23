#!/usr/bin/env python3
"""Remove content inside decoded Cowart red-mark regions and export a final bitmap."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image


def luminance(values: np.ndarray) -> np.ndarray:
    return 0.299 * values[..., 0] + 0.587 * values[..., 1] + 0.114 * values[..., 2]


def smooth_fill(arr: np.ndarray, x0: int, y0: int, x1: int, y1: int, seed: int) -> np.ndarray:
    patch = arr[y0:y1, x0:x1]
    lum = luminance(patch)
    background = patch[lum > 180]
    if background.shape[0] < 40:
        background = patch.reshape(-1, 3)

    base = np.median(background, axis=0)
    std = np.clip(np.std(background, axis=0), 0.8, 5.0)
    height, width = y1 - y0, x1 - x0
    rng = np.random.default_rng(seed)
    yy = np.linspace(-0.45, 0.45, height)[:, None]
    xx = np.linspace(-0.45, 0.45, width)[None, :]
    gradient = (xx * 1.2 + yy * 0.8)[..., None]
    noise = rng.normal(0, std * 0.18, size=(height, width, 3))
    return np.clip(base + gradient + noise, 0, 255).astype(np.float32)


def save_final(image: Image.Image, output: Path, output_format: str, target_long_edge: int) -> None:
    if target_long_edge and max(image.size) != target_long_edge:
        scale = target_long_edge / max(image.size)
        image = image.resize((round(image.size[0] * scale), round(image.size[1] * scale)), Image.Resampling.LANCZOS)

    output.parent.mkdir(parents=True, exist_ok=True)
    if output_format.lower() in {"jpg", "jpeg"}:
        image.convert("RGB").save(output, quality=95, subsampling=0, optimize=True)
    else:
        image.save(output)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--regions-json", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--preview")
    parser.add_argument("--target-long-edge", type=int, default=4096)
    parser.add_argument("--output-format", choices=["jpg", "png"], default="jpg")
    parser.add_argument("--seed", type=int, default=193228)
    args = parser.parse_args()

    regions_payload = json.loads(Path(args.regions_json).read_text(encoding="utf-8"))
    source_image = Path(regions_payload["sourceImage"])
    regions = regions_payload["regions"]
    image = Image.open(source_image).convert("RGB")
    arr = np.array(image).astype(np.float32)
    height, width = arr.shape[:2]

    output_arr = arr.copy()
    for index, region in enumerate(regions):
        x0, y0, x1, y1 = [int(value) for value in region["box"]]
        x0 = max(0, x0)
        y0 = max(0, y0)
        x1 = min(width, x1)
        y1 = min(height, y1)
        if x1 <= x0 or y1 <= y0:
            continue
        output_arr[y0:y1, x0:x1] = smooth_fill(arr, x0, y0, x1, y1, args.seed + index)

    cleaned = Image.fromarray(np.clip(output_arr, 0, 255).astype(np.uint8))
    if args.preview:
        Path(args.preview).parent.mkdir(parents=True, exist_ok=True)
        cleaned.save(args.preview)
    save_final(cleaned, Path(args.output), args.output_format, args.target_long_edge)

    print(json.dumps({"ok": True, "source": str(source_image), "regions": len(regions), "preview": args.preview, "output": args.output, "targetLongEdge": args.target_long_edge, "outputFormat": args.output_format}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

