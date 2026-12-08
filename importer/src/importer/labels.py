"""Normalized label JSON helpers shared by the importer and export scripts."""

from __future__ import annotations

import math
from typing import Any

LABEL_FORMAT = "normalized_v1"
CLAMP_TOLERANCE = 1e-3


def new_box_id(index: int) -> str:
    """Deterministic box id matching the Worker's import-mode generator (b_<n>)."""
    return f"b_{index}"


def round6(value: float) -> float:
    return round(float(value) * 1e6) / 1e6


def clamp_box(cx: float, cy: float, w: float, h: float) -> tuple[float, float, float, float]:
    """Clamp normalized coordinates into the image; raise when truly out of bounds."""
    left = cx - w / 2
    top = cy - h / 2
    right = cx + w / 2
    bottom = cy + h / 2
    if left < -CLAMP_TOLERANCE or top < -CLAMP_TOLERANCE or right > 1 + CLAMP_TOLERANCE or bottom > 1 + CLAMP_TOLERANCE:
        raise ValueError("box is outside the image bounds")
    left = max(0.0, left)
    top = max(0.0, top)
    right = min(1.0, right)
    bottom = min(1.0, bottom)
    return (left + right) / 2, (top + bottom) / 2, right - left, bottom - top


def is_finite(value: float) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(float(value))


def make_labels(
    boxes: list[dict[str, Any]],
    image_width: int | None = None,
    image_height: int | None = None,
) -> dict[str, Any]:
    normalized_boxes: list[dict[str, Any]] = []
    for index, box in enumerate(boxes):
        box_cx, box_cy, box_w, box_h = clamp_box(
            float(box["cx"]), float(box["cy"]), float(box["w"]), float(box["h"])
        )
        normalized: dict[str, Any] = {
            "id": new_box_id(index),
            "category_id": int(box["category_id"]),
            "cx": round6(box_cx),
            "cy": round6(box_cy),
            "w": round6(box_w),
            "h": round6(box_h),
        }
        if box.get("category_name"):
            normalized["category_name"] = str(box["category_name"])
        confidence = box.get("confidence")
        if confidence is not None and is_finite(float(confidence)):
            normalized["confidence"] = round6(float(confidence))
        normalized_boxes.append(normalized)
    labels: dict[str, Any] = {"format": LABEL_FORMAT, "boxes": normalized_boxes}
    if image_width is not None:
        labels["image_width"] = int(image_width)
    if image_height is not None:
        labels["image_height"] = int(image_height)
    return labels
