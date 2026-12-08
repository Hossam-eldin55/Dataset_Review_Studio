"""COCO label parsing into normalized_v1 boxes."""

from __future__ import annotations

import json
from pathlib import Path, PurePosixPath


class CocoError(ValueError):
    """Raised for invalid COCO annotation payloads."""


def _load_coco(path: Path) -> dict:
    if not path.exists():
        raise CocoError(f"COCO json not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("images"), list):
        raise CocoError(f"COCO json must contain an 'images' array: {path}")
    return data


def build_image_index(data: dict) -> dict[str, int]:
    """Map COCO image ids and file names (full + basename) -> COCO image id."""
    index: dict[str, int] = {}
    for image in data.get("images") or []:
        image_id = image.get("id")
        file_name = str(image.get("file_name") or "")
        if image_id is None or not file_name:
            continue
        index[str(int(image_id))] = int(image_id)
        index[file_name] = int(image_id)
        index[PurePosixPath(file_name).name] = int(image_id)
    return index


def resolve_image_id(data: dict, image_key: str, filename: str | None = None) -> int | None:
    """Resolve a source image key / filename to a COCO image id (or None)."""
    return resolve_image_id_from_index(build_image_index(data), image_key, filename)


def resolve_image_id_from_index(index: dict[str, int], image_key: str, filename: str | None = None) -> int | None:
    """Resolve a source image key / filename against a prebuilt COCO image index."""
    for candidate in (image_key, filename, str(PurePosixPath(image_key).name)):
        if candidate and candidate in index:
            return int(index[candidate])
    return None


def parse_coco_annotations(
    data: dict,
    image_width: int | None = None,
    image_height: int | None = None,
    image_id: int | None = None,
) -> tuple[list[dict], list[str]]:
    """Convert COCO annotations to normalized boxes.

    COCO bbox is ``[x, y, width, height]`` in pixels (top-left origin).
    """
    boxes: list[dict] = []
    warnings: list[str] = []
    image_index: dict[int, dict] = {}
    for image in data.get("images") or []:
        if image.get("id") is None:
            continue
        image_index[int(image["id"])] = image
    categories = data.get("categories") or []
    category_by_coco_id: dict[int, dict] = {
        int(category["id"]): category
        for category in categories
        if category.get("id") is not None
    }

    for annotation in data.get("annotations") or []:
        if image_id is not None:
            annotation_image_id = annotation.get("image_id")
            if annotation_image_id is None:
                warnings.append(f"annotation without image_id skipped: {annotation.get('id')}")
                continue
            if int(annotation_image_id) != int(image_id):
                continue
        if annotation.get("bbox") is None:
            warnings.append(f"annotation without bbox skipped: {annotation.get('id')}")
            continue
        x, y, w, h = (float(v) for v in annotation["bbox"])
        image = image_index.get(int(annotation.get("image_id")))
        if image is None:
            warnings.append(f"annotation references unknown image_id: {annotation.get('image_id')}")
            continue
        if image_width is None or image_height is None:
            warnings.append("COCO image size unknown; box conversion skipped")
            continue
        category = category_by_coco_id.get(int(annotation.get("category_id")))
        if category is None:
            warnings.append(f"COCO category {annotation.get('category_id')} has no dataset category; box dropped")
            continue
        boxes.append(
            {
                "category_id": int(category.get("id") or 0),
                "category_name": str(category.get("name") or category.get("id") or ""),
                "cx": (x + w / 2) / image_width,
                "cy": (y + h / 2) / image_height,
                "w": w / image_width,
                "h": h / image_height,
                "confidence": float(annotation["score"]) if annotation.get("score") is not None else None,
            }
        )
    return boxes, warnings


def load_coco(path: Path) -> dict:
    return _load_coco(path)
