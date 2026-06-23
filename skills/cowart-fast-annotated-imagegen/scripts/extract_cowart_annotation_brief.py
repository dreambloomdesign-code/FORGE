#!/usr/bin/env python3
"""Extract a fast Cowart annotation-to-image generation brief.

The script reads the running Cowart canvas API when available, falls back to
project-local canvas files, and prints JSON that Codex can feed directly into
the built-in image generator and Cowart insertion tool.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request


ANNOTATION_COLORS = {"red"}


def read_json_url(url: str):
    try:
        with urllib.request.urlopen(url, timeout=3) as response:
            return json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        return None


def read_json_file(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def page_dir_name(page_id: str | None) -> str:
    if not page_id:
        return "page"
    return page_id.split(":", 1)[1] if page_id.startswith("page:") else page_id


def rich_text_plain(value) -> str:
    parts: list[str] = []

    def walk(node):
        if node is None:
            return
        if isinstance(node, str):
            return
        if isinstance(node, dict):
            text = node.get("text")
            if isinstance(text, str):
                parts.append(text)
            for child in node.get("content") or []:
                walk(child)
        elif isinstance(node, list):
            for child in node:
                walk(child)

    walk(value)
    return "".join(parts).strip()


def shape_text(shape: dict) -> str:
    props = shape.get("props") or {}
    meta = shape.get("meta") or {}
    if isinstance(meta.get("cowartAnnotationText"), str):
        return meta["cowartAnnotationText"].strip()
    if isinstance(props.get("text"), str):
        return props["text"].strip()
    if props.get("richText") is not None:
        return rich_text_plain(props["richText"])
    if isinstance(props.get("name"), str):
        return props["name"].strip()
    return ""


def is_annotation_shape(shape: dict) -> bool:
    props = shape.get("props") or {}
    meta = shape.get("meta") or {}
    color = props.get("color") or props.get("labelColor")
    return bool(
        meta.get("cowartAnnotationArrow")
        or meta.get("cowartAnnotationRegion")
        or meta.get("cowartAnnotationReferenceImage")
        or color in ANNOTATION_COLORS
        or (shape.get("type") in {"text", "note"} and shape_text(shape))
    )


def is_reference_image_annotation(shape: dict) -> bool:
    meta = shape.get("meta") or {}
    return bool(
        shape.get("type") == "image"
        and (
            meta.get("cowartAnnotationReferenceImage")
            or meta.get("cowartAnnotationRole") in {"local-reference", "reference-image"}
        )
    )


def is_local_replace_region_annotation(shape: dict) -> bool:
    meta = shape.get("meta") or {}
    return bool(
        meta.get("cowartAnnotationRegion")
        or meta.get("cowartAnnotationRole") == "local-replace-region"
    )


def load_selection(canvas_dir: Path, cowart_url: str | None):
    if cowart_url:
        data = read_json_url(cowart_url.rstrip("/") + "/api/selection")
        if data:
            return data.get("selection") or data
    return read_json_file(canvas_dir / "cowart-selection.json") or {"selectedShapes": []}


def load_snapshot(canvas_dir: Path, cowart_url: str | None, page_id: str | None):
    if cowart_url:
        data = read_json_url(cowart_url.rstrip("/") + "/api/canvas")
        if data:
            return data.get("snapshot") or data

    page_file = canvas_dir / "pages" / page_dir_name(page_id) / "cowart-canvas.json"
    data = read_json_file(page_file)
    if data:
        return data.get("snapshot") or data

    legacy = read_json_file(canvas_dir / "cowart-canvas.json")
    return (legacy or {}).get("snapshot") or legacy


def load_generation_request(canvas_dir: Path, cowart_url: str | None):
    if cowart_url:
        data = read_json_url(cowart_url.rstrip("/") + "/api/generation-request")
        if data:
            return data.get("request")
    return read_json_file(canvas_dir / "cowart-generation-request.json")


def shape_size(shape: dict) -> tuple[float, float]:
    props = shape.get("props") or {}
    width = props.get("w") or props.get("width") or props.get("size") or 0
    height = props.get("h") or props.get("height") or props.get("size") or 0
    return to_float(width), to_float(height)


def to_float(value) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def absolute_position(shape: dict, by_id: dict[str, dict]) -> tuple[float, float]:
    x = float(shape.get("x") or 0)
    y = float(shape.get("y") or 0)
    parent = by_id.get(shape.get("parentId"))
    seen = set()
    while parent and parent.get("id") not in seen:
        seen.add(parent.get("id"))
        x += float(parent.get("x") or 0)
        y += float(parent.get("y") or 0)
        parent = by_id.get(parent.get("parentId"))
    return x, y


def bounds(shape: dict, by_id: dict[str, dict]) -> dict:
    x, y = absolute_position(shape, by_id)
    w, h = shape_size(shape)
    if shape.get("type") == "arrow":
        props = shape.get("props") or {}
        start = props.get("start") or {"x": 0, "y": 0}
        end = props.get("end") or {"x": 0, "y": 0}
        xs = [x + float(start.get("x") or 0), x + float(end.get("x") or 0)]
        ys = [y + float(start.get("y") or 0), y + float(end.get("y") or 0)]
        return {"x": min(xs), "y": min(ys), "w": abs(xs[1] - xs[0]), "h": abs(ys[1] - ys[0])}
    return {"x": x, "y": y, "w": w, "h": h}


def intersects(a: dict, b: dict, margin: float = 120) -> bool:
    return not (
        b["x"] > a["x"] + a["w"] + margin
        or b["x"] + b["w"] < a["x"] - margin
        or b["y"] > a["y"] + a["h"] + margin
        or b["y"] + b["h"] < a["y"] - margin
    )


def descendants(root_id: str, shapes: list[dict]) -> list[dict]:
    children = {}
    for shape in shapes:
        children.setdefault(shape.get("parentId"), []).append(shape)
    out = []
    stack = list(children.get(root_id, []))
    while stack:
        shape = stack.pop()
        out.append(shape)
        stack.extend(children.get(shape.get("id"), []))
    return out


def find_page_id(shape: dict, by_id: dict[str, dict]) -> str:
    current = shape
    seen = set()
    while current and current.get("id") not in seen:
        seen.add(current.get("id"))
        parent_id = current.get("parentId")
        if isinstance(parent_id, str) and parent_id.startswith("page:"):
            return parent_id
        current = by_id.get(parent_id)
    return "page:page"


def resolve_asset_path(asset: dict | None, canvas_dir: Path, page_id: str) -> str | None:
    if not asset:
        return None
    props = asset.get("props") or asset
    src = props.get("src")
    name = props.get("name")
    if isinstance(src, str) and src.startswith("/page-assets/"):
        parts = [p for p in src.split("/") if p]
        if len(parts) >= 3:
            return str(canvas_dir / "pages" / parts[1] / "assets" / parts[2])
    if isinstance(src, str) and src.startswith("/assets/"):
        return str(canvas_dir / "assets" / Path(src).name)
    if name:
        return str(canvas_dir / "pages" / page_dir_name(page_id) / "assets" / name)
    return None


def arrow_target(shape: dict, by_id: dict[str, dict]) -> tuple[float, float]:
    x, y = absolute_position(shape, by_id)
    props = shape.get("props") or {}
    end = props.get("end") or {"x": 0, "y": 0}
    start = props.get("start") or {"x": 0, "y": 0}
    if props.get("arrowheadEnd") and props.get("arrowheadEnd") != "none":
        return x + float(end.get("x") or 0), y + float(end.get("y") or 0)
    return x + float(start.get("x") or 0), y + float(start.get("y") or 0)


def arrow_points(shape: dict, by_id: dict[str, dict]) -> tuple[tuple[float, float], tuple[float, float]]:
    x, y = absolute_position(shape, by_id)
    props = shape.get("props") or {}
    start = props.get("start") or {"x": 0, "y": 0}
    end = props.get("end") or {"x": 0, "y": 0}
    return (
        (x + float(start.get("x") or 0), y + float(start.get("y") or 0)),
        (x + float(end.get("x") or 0), y + float(end.get("y") or 0)),
    )


def point_in_bounds(point: tuple[float, float], rect: dict, margin: float = 0) -> bool:
    x, y = point
    return (
        rect["x"] - margin <= x <= rect["x"] + rect["w"] + margin
        and rect["y"] - margin <= y <= rect["y"] + rect["h"] + margin
    )


def image_annotation_target(
    reference_bounds: dict,
    image_bounds: dict,
    scope_shapes: list[dict],
    by_id: dict[str, dict],
) -> dict | None:
    for shape in scope_shapes:
        if shape.get("type") != "arrow":
            continue
        start, end = arrow_points(shape, by_id)
        if point_in_bounds(start, reference_bounds, margin=16) and point_in_bounds(end, image_bounds, margin=24):
            return normalized_point(end, image_bounds)
        if point_in_bounds(end, reference_bounds, margin=16) and point_in_bounds(start, image_bounds, margin=24):
            return normalized_point(start, image_bounds)
    return None


def normalized_point(point: tuple[float, float], image_bounds: dict) -> dict:
    x, y = point
    w = image_bounds["w"] or 1
    h = image_bounds["h"] or 1
    return {
        "x": round((x - image_bounds["x"]) / w, 3),
        "y": round((y - image_bounds["y"]) / h, 3),
    }


def normalized_rect(rect: dict, image_bounds: dict) -> dict:
    w = image_bounds["w"] or 1
    h = image_bounds["h"] or 1
    x1 = max(0.0, min(1.0, (rect["x"] - image_bounds["x"]) / w))
    y1 = max(0.0, min(1.0, (rect["y"] - image_bounds["y"]) / h))
    x2 = max(0.0, min(1.0, (rect["x"] + rect["w"] - image_bounds["x"]) / w))
    y2 = max(0.0, min(1.0, (rect["y"] + rect["h"] - image_bounds["y"]) / h))
    left, right = sorted((x1, x2))
    top, bottom = sorted((y1, y2))
    return {
        "x": round(left, 3),
        "y": round(top, 3),
        "w": round(max(0.0, right - left), 3),
        "h": round(max(0.0, bottom - top), 3),
    }


def interpret_label(label: str, target: dict | None) -> str:
    where = ""
    if target:
        where = f" at normalized image position x={target['x']}, y={target['y']}"
    clean = label.strip()
    m = re.match(r"^(?:\u6539\u6210|\u6539\u4e3a|\u6362\u6210)\s*(.+)$", clean)
    if m:
        return f'Replace the pointed content{where} with exact text/object "{m.group(1).strip()}".'
    m = re.search(r"(?:\u6539\u6210|\u6539\u4e3a|\u6362\u6210)\s*(.+)$", clean)
    if m:
        return f'Replace the pointed content{where} with exact text/object "{m.group(1).strip()}".'
    if clean in {"\u4e0d\u8981", "\u5220\u9664", "\u53bb\u6389", "\u5220\u6389"}:
        return f"Remove the pointed content{where} and cleanly rebuild the background."
    m = re.match(r"^(?:改成|改为|换成)\s*(.+)$", clean)
    if m:
        return f'Replace the pointed content{where} with exact text/object "{m.group(1).strip()}".'
    m = re.search(r"(?:改成|改为|换成)\s*(.+)$", clean)
    if m:
        return f'Replace the pointed content{where} with exact text/object "{m.group(1).strip()}".'
    if clean in {"不要", "删除", "去掉", "删掉", "remove", "delete"}:
        return f"Remove the pointed content{where} and cleanly rebuild the background."
    return f'Apply annotation "{clean}" to the pointed region{where}.'


def build_prompt(source_shape: dict | None, annotations: list[dict], mode: str) -> str:
    actions = [a["action"] for a in annotations if a.get("action")]
    action_text = "\n".join(f"- {action}" for action in actions) if actions else "- Follow the visible Cowart annotation marks literally."

    if mode == "holder-generate":
        primary = "Generate a new clean image for the selected Cowart AI image holder according to the annotations."
    else:
        primary = "Edit the selected Cowart image according to the extracted annotations."

    return "\n".join(
        [
            "Use case: precise-object-edit / text-localization",
            "Asset type: Cowart annotated image revision",
            f"Primary request: {primary}",
            "Annotation actions:",
            action_text,
            "Style/medium: preserve the source image's visual style, lighting, color palette, composition, characters, and aspect ratio unless an annotation says otherwise.",
            "Text constraints: render requested text verbatim; for Chinese title edits, use clean readable Chinese characters with the same material, scale, and lighting as the original typography.",
            "Cleanup constraints: remove all red arrows, handwritten marks, annotation labels, selection outlines, resize handles, and app UI chrome from the final image.",
            "Output: only the clean revised bitmap, no watermark, no explanatory text outside the image.",
        ]
    )


def option_value(request: dict, key: str, default: str) -> str:
    value = request.get(key)
    return value if isinstance(value, str) and value.strip() else default


def requested_output_format(request: dict) -> str:
    value = option_value(request, "outputFormat", "png").lower()
    return "jpg" if value in {"jpg", "jpeg"} else "png"


def final_output_format(request: dict) -> str:
    background = option_value(request, "backgroundMode", "keep")
    if background == "transparent":
        return "png"
    return requested_output_format(request)


def target_long_edge(request: dict) -> int | None:
    quality = option_value(request, "quality", "high")
    if quality == "4k":
        return 4096
    if quality == "2k":
        return 2048
    return None


def quality_line(request: dict) -> str:
    quality = option_value(request, "quality", "high")
    if quality == "4k":
        return "Quality target: 4K ultra-high detail, crisp edges, production-ready texture and line fidelity, long edge 4096 px when post-processing is available."
    if quality == "2k":
        return "Quality target: 2K ultra-high detail, crisp edges, production-ready texture and line fidelity, long edge 2048 px when post-processing is available."
    if quality == "high":
        return "Quality target: high definition, sharp usable details, clean edges, polished final bitmap."
    if quality == "draft":
        return "Quality target: fast draft, readable composition and clear forms over final polish."
    return "Quality target: standard clean generation with balanced detail."


def size_line(request: dict, anchor_shape: dict | None) -> str:
    preset = option_value(request, "sizePreset", "holder")
    orientation = option_value(request, "orientation", "landscape")
    display_w = request.get("displayWidth")
    display_h = request.get("displayHeight")
    size_note = ""
    if display_w and display_h:
        size_note = f" Cowart display target: {round(float(display_w), 2)} x {round(float(display_h), 2)} canvas units."
    elif anchor_shape:
        width, height = shape_size(anchor_shape)
        if width and height:
            size_note = f" Match the selected Cowart target aspect ratio {round(width, 2)}:{round(height, 2)}."

    if preset in {"a2", "a3", "a4"}:
        return f"Canvas size: ISO {preset.upper()} {orientation} composition, print-board friendly layout.{size_note}"
    if preset in {"4:3", "16:9", "21:9", "3:2", "1:1"}:
        return f"Canvas size: {preset} {orientation} composition.{size_note}"
    if preset == "custom":
        custom_w = request.get("customWidth") or display_w
        custom_h = request.get("customHeight") or display_h
        return f"Canvas size: custom {custom_w} x {custom_h} target.{size_note}"
    return f"Canvas size: match the Cowart holder or selected image.{size_note}"


def background_line(request: dict) -> str:
    mode = option_value(request, "backgroundMode", "keep")
    if mode == "white":
        return "Background/cutout: isolate the main subject on a clean pure white background."
    if mode == "transparent":
        return "Background/cutout: isolate the main subject on a perfectly flat #00ff00 chroma-key background; leave no shadows or gradients in the key area so post-processing can make it transparent."
    if mode == "subject":
        return "Background/cutout: extract the person or main subject cleanly, with natural edges and no original background clutter."
    return "Background/cutout: keep or design the background naturally unless the prompt asks otherwise."


def reference_lines(request: dict, reference_shape: dict | None) -> list[str]:
    source = option_value(request, "referenceSource", "none")
    intent = option_value(request, "referenceIntent", "local-replace")
    image_refs = request.get("_cowartReferenceImages") or []
    if source == "none" and not reference_shape and not image_refs:
        return []

    intent_lines = {
        "local-replace": "Reference control: use the reference image(s) for precise local replacement only; keep unmarked regions of the source/target image stable.",
        "composition": "Reference control: follow the reference image's composition, pose, camera angle, and spatial layout while still obeying the prompt.",
        "style": "Reference control: transfer the reference image's style, material language, lighting, palette, and rendering finish.",
        "identity": "Reference control: preserve the main subject identity, proportions, silhouette, product/character details, and recognizable visual traits.",
    }
    lines = [intent_lines.get(intent, intent_lines["local-replace"])]
    if reference_shape:
        lines.append(f"Primary reference image shape: {reference_shape.get('id')}.")
    if image_refs:
        lines.append("Image annotation references:")
        for index, item in enumerate(image_refs, 1):
            target = item.get("target")
            where = (
                f" at normalized target x={target['x']}, y={target['y']}"
                if isinstance(target, dict) and "x" in target and "y" in target
                else ""
            )
            lines.append(f"- Reference image {index} ({item.get('shapeId')}) is a local visual replacement reference{where}.")
    return lines


def mode_lines(request: dict, source_shape: dict | None) -> list[str]:
    mode = option_value(request, "mode", "generate")
    has_source = source_shape is not None
    if mode == "edit-selected":
        return [
            "Use case: Cowart selected-image edit",
            "Primary task: edit the selected source image according to the prompt and nearby notes.",
            "Preserve source identity, perspective, composition, lighting, material, and style unless the prompt explicitly changes them.",
        ]
    if mode == "cutout":
        return [
            "Use case: Cowart selected-image cutout",
            "Primary task: cut out the selected source image's person or main subject according to the prompt.",
            "Preserve the subject's proportions, clothing, edges, hair detail, and visible identity while removing unwanted background content.",
        ]
    if mode == "three-view":
        reference = " Use the selected source image as the design reference." if has_source else ""
        return [
            "Use case: three-view design generation",
            f"Primary task: create a clean front / side / back orthographic three-view sheet.{reference}",
            "Keep all three views consistent in proportions, silhouette, materials, colors, and scale; align them on a shared baseline with clear spacing.",
        ]
    return [
        "Use case: Cowart canvas prompt generation",
        "Primary task: generate a new polished standalone bitmap for direct insertion into the Cowart canvas.",
    ]


def build_post_process(request: dict) -> dict:
    post_process: dict = {}
    long_edge = target_long_edge(request)
    if long_edge:
        post_process["targetLongEdge"] = long_edge
    requested_format = requested_output_format(request)
    output_format = final_output_format(request)
    post_process["outputFormat"] = output_format
    if requested_format != output_format:
        post_process["requestedOutputFormat"] = requested_format
        post_process["formatNote"] = "Transparent background requires PNG alpha output."
    if option_value(request, "backgroundMode", "keep") == "transparent":
        post_process["transparent"] = True
        post_process["keyColor"] = "#00ff00"
    return post_process


def canvas_file_name(request: dict, timestamp: str) -> str:
    mode = option_value(request, "mode", "generate").replace("_", "-")
    extension = "jpg" if final_output_format(request) == "jpg" else "png"
    return f"canvas-{mode}-imagegen-{timestamp}.{extension}"


def build_canvas_prompt(
    prompt: str,
    anchor_shape: dict | None,
    request: dict,
    source_shape: dict | None = None,
    reference_shape: dict | None = None,
) -> str:
    annotations = request.get("_cowartExtractedAnnotations") or []
    actions = [a["action"] for a in annotations if isinstance(a, dict) and a.get("action")]
    annotation_lines = []
    if actions:
        annotation_lines = [
            "Annotation actions:",
            *[f"- {action}" for action in actions],
        ]

    lines = [
        *mode_lines(request, source_shape),
        f"User prompt / notes: {prompt.strip()}",
        "Instruction priority: strictly follow the Cowart user prompt, selected source image, annotation actions, and option fields. Do not omit explicit text, format, size, background, clarity, or source-image requirements.",
        *reference_lines(request, reference_shape),
        *annotation_lines,
        quality_line(request),
        size_line(request, anchor_shape),
        background_line(request),
        f"Export target: {final_output_format(request).upper()} bitmap.",
        "Canvas usability: produce clean, legible forms, strong separation between objects, usable edges, and no unwanted app UI or annotation artifacts.",
        "Constraints: no watermark, no UI chrome, no red annotation marks, no selection handles, no explanatory text outside the requested image.",
    ]
    return "\n".join(lines)


def prompt_mentions_annotations(prompt: str) -> bool:
    value = (prompt or "").lower()
    if any(token in value for token in ("\u6807\u6ce8", "\u6279\u6ce8", "\u6ce8\u91ca", "\u7bad\u5934")):
        return True
    return any(token in value for token in ("标注", "批注", "注释", "箭头", "annotation", "annotated", "markup"))


def find_annotated_image_candidates(shapes: list[dict], by_id: dict[str, dict]) -> list[dict]:
    annotated_images = []
    for image_shape in [s for s in shapes if s.get("type") == "image"]:
        image_bounds = bounds(image_shape, by_id)
        siblings = [
            s
            for s in shapes
            if s.get("parentId") == image_shape.get("parentId") and s.get("id") != image_shape.get("id")
        ]
        matches = [
            s
            for s in siblings
            if is_annotation_shape(s) and intersects(image_bounds, bounds(s, by_id), margin=260)
        ]
        if matches:
            annotated_images.append(image_shape)
    return annotated_images


def collect_annotations(
    source_shape: dict | None,
    anchor_shape: dict,
    shapes: list[dict],
    by_id: dict[str, dict],
    assets: dict[str, dict] | None = None,
    canvas_dir: Path | None = None,
    page_id: str = "page:page",
) -> tuple[list[dict], int, list[dict]]:
    anchor_bounds = bounds(anchor_shape, by_id)
    scope_parent = (source_shape or anchor_shape).get("parentId")
    scope_shapes = [s for s in shapes if s.get("parentId") == scope_parent]
    if anchor_shape.get("type") in {"group", "frame"}:
        scope_shapes += descendants(anchor_shape.get("id"), shapes)

    annotations = []
    reference_images = []
    seen_reference_image_ids = set()
    visual_marks = 0
    image_bounds = bounds(source_shape, by_id) if source_shape else anchor_bounds
    for shape in scope_shapes:
        if shape.get("id") == (source_shape or {}).get("id"):
            continue
        if shape.get("type") == "image":
            reference_bounds = bounds(shape, by_id)
            is_marked_reference = is_reference_image_annotation(shape)
            target = image_annotation_target(reference_bounds, image_bounds, scope_shapes, by_id) if source_shape else None
            if not target and not is_marked_reference and not intersects(image_bounds, reference_bounds, margin=260):
                continue
            asset = (assets or {}).get((shape.get("props") or {}).get("assetId"))
            image_path = resolve_asset_path(asset, canvas_dir, page_id) if canvas_dir else None
            item = {
                "shapeId": shape.get("id"),
                "type": "image",
                "label": shape_text(shape) or ("marked reference image" if is_marked_reference else "image reference"),
                "target": target,
                "imagePath": image_path,
                "role": "marked-reference" if is_marked_reference else "local-reference",
            }
            where = ""
            if target:
                where = f" at normalized image position x={target['x']}, y={target['y']}"
            item["action"] = (
                "Use the image explicitly marked as a reference/control image"
                if is_marked_reference
                else "Use the nearby image annotation/reference as the visual replacement material"
            )
            item["action"] += f"{where}; preserve unmarked parts of the source image."
            annotations.append(item)
            reference_images.append(item)
            seen_reference_image_ids.add(shape.get("id"))
            continue
        text = shape_text(shape)
        if is_local_replace_region_annotation(shape):
            region_bounds = bounds(shape, by_id)
            if source_shape and not intersects(image_bounds, region_bounds, margin=8):
                continue
            region = normalized_rect(region_bounds, image_bounds)
            if region["w"] <= 0 or region["h"] <= 0:
                continue
            visual_marks += 1
            action = (
                "Replace only the boxed region at normalized image bounds "
                f"x={region['x']}, y={region['y']}, w={region['w']}, h={region['h']}; "
                "use the prompt and any marked reference image as the replacement guide; "
                "preserve everything outside the box."
            )
            if text:
                action += f' Box note: "{text}".'
            annotations.append(
                {
                    "shapeId": shape.get("id"),
                    "type": shape.get("type"),
                    "label": text or "local replacement box",
                    "region": region,
                    "role": "local-replace-region",
                    "action": action,
                }
            )
            continue
        if not is_annotation_shape(shape):
            continue
        if source_shape and not intersects(image_bounds, bounds(shape, by_id), margin=260):
            continue
        if shape.get("type") in {"arrow", "draw", "line", "highlight", "geo"}:
            visual_marks += 1
        target = normalized_point(arrow_target(shape, by_id), image_bounds) if shape.get("type") == "arrow" else None
        item = {
            "shapeId": shape.get("id"),
            "type": shape.get("type"),
            "label": text,
            "target": target,
        }
        if text:
            item["action"] = interpret_label(text, target)
        annotations.append(item)

        meta = shape.get("meta") or {}
        reference_shape_id = meta.get("cowartAnnotationReferenceShapeId")
        reference_shape = by_id.get(reference_shape_id) if isinstance(reference_shape_id, str) else None
        if (
            reference_shape
            and reference_shape.get("type") == "image"
            and reference_shape.get("id") not in seen_reference_image_ids
        ):
            asset = (assets or {}).get((reference_shape.get("props") or {}).get("assetId"))
            image_path = resolve_asset_path(asset, canvas_dir, page_id) if canvas_dir else None
            reference_item = {
                "shapeId": reference_shape.get("id"),
                "type": "image",
                "label": shape_text(reference_shape) or "annotation dialog reference image",
                "target": target,
                "imagePath": image_path,
                "role": "dialog-reference",
                "action": "Use the reference image chosen in the annotation dialog as visual control; preserve unmarked parts of the source image.",
            }
            annotations.append(reference_item)
            reference_images.append(reference_item)
            seen_reference_image_ids.add(reference_shape.get("id"))

    return annotations, visual_marks, reference_images


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project-dir", required=True)
    parser.add_argument("--canvas-dir")
    parser.add_argument("--cowart-url", default="http://127.0.0.1:43217")
    args = parser.parse_args()

    project_dir = Path(args.project_dir).expanduser().resolve()
    canvas_dir = Path(args.canvas_dir).expanduser().resolve() if args.canvas_dir else project_dir / "canvas"

    selection = load_selection(canvas_dir, args.cowart_url)
    selected = selection.get("selectedShapes") or []
    selected_ids = [s.get("id") for s in selected if s.get("id")]
    first_selected = selected[0] if selected else None

    snapshot = load_snapshot(canvas_dir, args.cowart_url, None)
    store = (snapshot or {}).get("store") or {}
    shapes = [r for r in store.values() if isinstance(r, dict) and str(r.get("id", "")).startswith("shape:")]
    by_id = {s["id"]: s for s in shapes}
    assets = {k: v for k, v in store.items() if isinstance(v, dict) and str(v.get("id", "")).startswith("asset:")}
    generation_request = load_generation_request(canvas_dir, args.cowart_url)

    if (
        generation_request
        and isinstance(generation_request, dict)
        and isinstance(generation_request.get("prompt"), str)
        and generation_request.get("prompt").strip()
        and generation_request.get("status", "pending") in {"pending", "running", "inserting"}
    ):
        source_shape = by_id.get(generation_request.get("sourceShapeId"))
        if source_shape and source_shape.get("type") != "image":
            source_shape = None
        reference_shape = by_id.get(generation_request.get("referenceShapeId"))
        if reference_shape and reference_shape.get("type") != "image":
            reference_shape = None
        if not source_shape and (
            prompt_mentions_annotations(generation_request.get("prompt", ""))
            or option_value(generation_request, "referenceSource", "none") == "annotated"
        ):
            annotated_candidates = find_annotated_image_candidates(shapes, by_id)
            if len(annotated_candidates) == 1:
                source_shape = annotated_candidates[0]
                if not reference_shape:
                    reference_shape = source_shape
        if not reference_shape and option_value(generation_request, "referenceSource", "none") == "selected":
            reference_shape = source_shape
        requested_anchor_shape_id = generation_request.get("shapeId")
        anchor_shape = by_id.get(requested_anchor_shape_id) or source_shape or reference_shape
        if (
            option_value(generation_request, "mode", "generate") in {"edit-selected", "cutout"}
            and not source_shape
        ):
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": "The request is an image edit/cutout, but no selected image or uniquely annotated Cowart image was found.",
                        "cowartUrl": args.cowart_url,
                        "generationRequest": generation_request,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            return 2
        page_id = generation_request.get("pageId") or (
            find_page_id(anchor_shape, by_id) if anchor_shape else "page:page"
        )
        source_asset = assets.get((source_shape or {}).get("props", {}).get("assetId")) if source_shape else None
        reference_asset = assets.get((reference_shape or {}).get("props", {}).get("assetId")) if reference_shape else None
        reference_image_path = resolve_asset_path(reference_asset, canvas_dir, page_id) if reference_shape else None
        source_image_path = resolve_asset_path(source_asset, canvas_dir, page_id) if source_shape else reference_image_path
        timestamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        width, height = shape_size(anchor_shape) if anchor_shape else (
            generation_request.get("displayWidth") or 0,
            generation_request.get("displayHeight") or 0,
        )
        requested_format = requested_output_format(generation_request)
        output_format = final_output_format(generation_request)
        post_process = build_post_process(generation_request)
        control_shape = source_shape or reference_shape
        annotations, visual_marks, reference_images = (
            collect_annotations(control_shape, anchor_shape, shapes, by_id, assets, canvas_dir, page_id)
            if anchor_shape and control_shape
            else ([], 0, [])
        )
        reference_image_paths = [
            path
            for path in [reference_image_path, *[item.get("imagePath") for item in reference_images]]
            if isinstance(path, str) and path
        ]
        prompt_request = {
            **generation_request,
            "_cowartExtractedAnnotations": annotations,
            "_cowartReferenceImages": reference_images,
        }
        result = {
            "ok": True,
            "mode": generation_request.get("mode") or "prompt-generate",
            "cowartUrl": args.cowart_url,
            "pageId": page_id,
            "anchorShapeId": (anchor_shape or {}).get("id"),
            "requestedAnchorShapeId": requested_anchor_shape_id,
            "anchorShapeMissing": bool(requested_anchor_shape_id and requested_anchor_shape_id not in by_id),
            "sourceShapeId": (source_shape or {}).get("id"),
            "sourceImagePath": source_image_path,
            "sourceImageRole": "edit-target" if source_shape else ("reference" if reference_shape else None),
            "referenceSource": generation_request.get("referenceSource") or "none",
            "referenceIntent": generation_request.get("referenceIntent") or "local-replace",
            "referenceShapeId": (reference_shape or {}).get("id"),
            "referenceImagePath": reference_image_path,
            "referenceImagePaths": list(dict.fromkeys(reference_image_paths)),
            "referenceImages": reference_images,
            "displayWidth": width or None,
            "displayHeight": height or None,
            "fileName": canvas_file_name(generation_request, timestamp),
            "altText": "Generated from Cowart canvas prompt",
            "generationRequest": generation_request,
            "quality": generation_request.get("quality") or "high",
            "sizePreset": generation_request.get("sizePreset") or "holder",
            "orientation": generation_request.get("orientation") or "landscape",
            "backgroundMode": generation_request.get("backgroundMode") or "keep",
            "requestedOutputFormat": requested_format,
            "outputFormat": output_format,
            "targetLongEdge": post_process.get("targetLongEdge"),
            "postProcess": post_process,
            "annotationCount": len([a for a in annotations if a.get("label")]),
            "visualMarkCount": visual_marks,
            "annotations": annotations,
            "requiresScreenshotFallback": not any(a.get("label") for a in annotations) and visual_marks > 0,
            "prompt": build_canvas_prompt(
                generation_request["prompt"],
                anchor_shape,
                prompt_request,
                source_shape,
                reference_shape,
            ),
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    selected_shapes = [by_id.get(sid) for sid in selected_ids if by_id.get(sid)]
    if not selected_shapes and first_selected:
        selected_shapes = [first_selected]

    if not selected_shapes:
        annotated_images = []
        for image_shape in [s for s in shapes if s.get("type") == "image"]:
            image_bounds = bounds(image_shape, by_id)
            siblings = [s for s in shapes if s.get("parentId") == image_shape.get("parentId") and s.get("id") != image_shape.get("id")]
            matches = [
                s
                for s in siblings
                if is_annotation_shape(s) and intersects(image_bounds, bounds(s, by_id), margin=260)
            ]
            if any(
                shape_text(s) or is_local_replace_region_annotation(s) or is_reference_image_annotation(s)
                for s in matches
            ):
                annotated_images.append(image_shape)
        if len(annotated_images) == 1:
            selected_shapes = [annotated_images[0]]

    source_shape = next((s for s in selected_shapes if s.get("type") == "image"), None)
    holder_shape = next(
        (
            s
            for s in selected_shapes
            if s.get("isAiImageHolder") or (s.get("meta") or {}).get("cowartAiImageHolder")
        ),
        None,
    )

    if not source_shape:
        for selected_shape in selected_shapes:
            images = [s for s in descendants(selected_shape.get("id"), shapes) if s.get("type") == "image"]
            if images:
                source_shape = images[0]
                break

    anchor_shape = source_shape or holder_shape or (selected_shapes[0] if selected_shapes else None)
    if not anchor_shape:
        print(json.dumps({"ok": False, "error": "No Cowart selection found."}, ensure_ascii=False, indent=2))
        return 2

    page_id = find_page_id(anchor_shape, by_id)
    annotations, visual_marks, reference_images = collect_annotations(
        source_shape,
        anchor_shape,
        shapes,
        by_id,
        assets,
        canvas_dir,
        page_id,
    )

    asset = assets.get((source_shape or {}).get("props", {}).get("assetId")) if source_shape else None
    source_image_path = resolve_asset_path(asset, canvas_dir, page_id) if source_shape else None
    timestamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    mode = "annotation-edit" if source_shape else "holder-generate"
    width, height = shape_size(anchor_shape)

    result = {
        "ok": True,
        "mode": mode,
        "cowartUrl": args.cowart_url,
        "pageId": page_id,
        "anchorShapeId": anchor_shape.get("id"),
        "sourceShapeId": (source_shape or {}).get("id"),
        "sourceImagePath": source_image_path,
        "referenceImages": reference_images,
        "referenceImagePaths": list(
            dict.fromkeys(
                [
                    item.get("imagePath")
                    for item in reference_images
                    if isinstance(item.get("imagePath"), str) and item.get("imagePath")
                ]
            )
        ),
        "displayWidth": width or None,
        "displayHeight": height or None,
        "fileName": f"fast-annotation-imagegen-{timestamp}.png",
        "altText": "Generated from Cowart annotations",
        "annotationCount": len([a for a in annotations if a.get("label")]),
        "visualMarkCount": visual_marks,
        "annotations": annotations,
        "requiresScreenshotFallback": not any(a.get("label") for a in annotations) and visual_marks > 0,
        "prompt": build_prompt(source_shape, annotations, mode),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
