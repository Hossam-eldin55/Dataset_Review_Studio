"""YOLO label parsing into normalized_v1 boxes."""

from __future__ import annotations

from pathlib import Path

from .labels import LABEL_FORMAT, make_labels


class YoloError(ValueError):
    """Raised for structurally invalid or unresolvable YOLO label files."""


def _load_classes(classes_path: str | Path | None, fallback: list[str]) -> list[str]:
    if classes_path is None:
        return list(fallback)
    path = Path(classes_path)
    names: list[str] = []
    if path.suffix.lower() in {".yaml", ".yml"}:
        lines = path.read_text(encoding="utf-8").splitlines()
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("names:") or stripped.startswith("- "):
                stripped = stripped.lstrip("- ").strip()
            if stripped and not stripped.startswith("#"):
                names.append(stripped)
        return names
    for line in path.read_text(encoding="utf-8").splitlines():
        name = line.strip()
        if not name or name.startswith("#"):
            continue
        names.append(name)
    return names


def parse_yolo_file(
    path: Path,
    classes: list[str],
    image_width: int | None = None,
    image_height: int | None = None,
) -> tuple[dict, list[str]]:
    """Parse a YOLO `class cx cy w h [conf]` file into normalized_v1 labels."""
    if not path.exists():
        raise YoloError(f"label file not found: {path}")
    boxes: list[dict] = []
    warnings: list[str] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        fields = line.split()
        if len(fields) not in (5, 6):
            raise YoloError(f"invalid YOLO line (expected 5 or 6 fields): {line!r}")
        class_index = int(fields[0])
        if class_index < 0 or class_index >= len(classes):
            raise YoloError(f"YOLO class index {class_index} not in classes: {classes}")
        cx = float(fields[1])
        cy = float(fields[2])
        w = float(fields[3])
        h = float(fields[4])
        confidence = float(fields[5]) if len(fields) == 6 else None
        if not all(
            isinstance(v, (int, float)) and _finite(v)
            for v in (cx, cy, w, h, confidence if confidence is not None else 0.0)
        ):
            raise YoloError(f"YOLO line has non-finite values: {line!r}")
        if w <= 0 or h <= 0:
            warnings.append(f"skipping box with non-positive size in {path}: {line!r}")
            continue
        try:
            box_cx, box_cy, box_w, box_h = _clamp(cx, cy, w, h)
        except ValueError as error:
            raise YoloError(f"{path}: {error}: {line!r}") from error
        boxes.append(
            {
                "category_id": class_index,
                "category_name": classes[class_index],
                "cx": box_cx,
                "cy": box_cy,
                "w": box_w,
                "h": box_h,
                "confidence": confidence,
            }
        )
    labels = make_labels(boxes, image_width, image_height)
    return {"format": LABEL_FORMAT, **labels}, warnings


def _finite(value: float) -> bool:
    import math

    return math.isfinite(value)


def _clamp(cx: float, cy: float, w: float, h: float) -> tuple[float, float, float, float]:
    left = cx - w / 2
    top = cy - h / 2
    right = cx + w / 2
    bottom = cy + h / 2
    if left < -1e-3 or top < -1e-3 or right > 1 + 1e-3 or bottom > 1 + 1e-3:
        raise YoloError(f"YOLO box outside image bounds: {cx}, {cy}, {w}, {h}")
    left = max(0.0, left)
    top = max(0.0, top)
    right = min(1.0, right)
    bottom = min(1.0, bottom)
    return (left + right) / 2, (top + bottom) / 2, right - left, bottom - top
