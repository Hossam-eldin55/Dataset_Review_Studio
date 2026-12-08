"""Category extraction and deterministic palette assignment."""

from __future__ import annotations

import yaml
from typing import Any

FALLBACK_PALETTE = [
    "#e4572e",
    "#17bebb",
    "#ffc914",
    "#2e282a",
    "#76b041",
    "#5c6bc0",
    "#d81b60",
    "#8d6e63",
    "#00acc1",
    "#7cb342",
]


def category_color(index: int) -> str:
    return FALLBACK_PALETTE[abs(index) % len(FALLBACK_PALETTE)]


def extract_categories_yolo(names: list[str]) -> list[dict[str, Any]]:
    return [
        {"id": index, "name": name, "color": category_color(index)}
        for index, name in enumerate(names)
    ]


def extract_categories_coco(categories: list[dict[str, Any]]) -> list[dict[str, Any]]:
    extracted: list[dict[str, Any]] = []
    for index, category in enumerate(categories):
        coco_id = int(category.get("id") or index)
        extracted.append(
            {
                "id": coco_id,
                "name": str(category.get("name") or f"class_{coco_id}"),
                "color": category_color(coco_id if coco_id < len(FALLBACK_PALETTE) else len(FALLBACK_PALETTE) - 1),
            }
        )
    extracted.sort(key=lambda item: item["id"])
    return extracted


def extract_categories_yaml(path: str) -> list[dict[str, Any]]:
    with open(path, "r", encoding="utf-8") as handle:
        data = yaml.safe_load(handle) or {}
    names = data.get("names") if isinstance(data, dict) else None
    if isinstance(names, dict):
        names = [names[key] for key in sorted(names, key=lambda k: int(k))]
    if not isinstance(names, list) or not names:
        raise ValueError("data.yaml must define a non-empty 'names' list or mapping")
    return [
        {"id": index, "name": str(name), "color": category_color(index)}
        for index, name in enumerate(str(name) for name in names)
    ]
