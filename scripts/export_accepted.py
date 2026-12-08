"""Accepted-only YOLO/COCO export from the D1-backed admin export endpoint."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import requests


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="export_accepted",
        description="Export accepted images (YOLO or COCO) via the Dataset Review Studio API.",
    )
    parser.add_argument("--ingest-url", default="http://localhost:8787")
    parser.add_argument("--ingest-token", required=True, help="Bearer admin automation token.")
    parser.add_argument("--dataset-id", default=None, help="Optional dataset id (defaults to the first).")
    parser.add_argument("--status", default="accepted", choices=["accepted", "rejected", "skipped", "pending"])
    parser.add_argument("--format", choices=["yolo", "coco"], default="yolo")
    parser.add_argument("--output", default=".", help="Output directory for exported labels.")
    return parser


def export_accepted(base_url: str, token: str, dataset_id: str | None, status: str) -> list[dict[str, Any]]:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    params: dict[str, str] = {"status": status, "limit": "200"}
    if dataset_id:
        params["dataset_id"] = dataset_id
    response = requests.get(
        f"{base_url.rstrip('/')}/api/admin/export/images",
        params=params,
        headers=headers,
        timeout=60,
    )
    if response.status_code >= 400:
        raise RuntimeError(f"export failed: {response.status_code} {response.text}")
    body = response.json()
    return [dict(item) for item in body.get("items") or []]


def _image_stem(item: dict[str, Any]) -> str:
    raw = str(item.get("image_key") or item.get("filename") or "")
    return Path(raw).stem


def write_yolo(items: list[dict[str, Any]], output_dir: Path) -> int:
    written = 0
    for item in items:
        labels = item.get("labels_json") or {}
        lines: list[str] = []
        for box in labels.get("boxes") or []:
            confidence = box.get("confidence")
            line = " ".join(
                [
                    str(int(box.get("category_id") or 0)),
                    repr(float(box.get("cx") or 0)),
                    repr(float(box.get("cy") or 0)),
                    repr(float(box.get("w") or 0)),
                    repr(float(box.get("h") or 0)),
                ]
            )
            if confidence is not None:
                line = f"{line} {float(confidence):.6f}"
            lines.append(line)
        out_path = output_dir / f"{_image_stem(item)}.txt"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        written += 1
    return written


def write_coco(items: list[dict[str, Any]], output_path: Path) -> int:
    images: list[dict[str, Any]] = []
    annotations: list[dict[str, Any]] = []
    for index, item in enumerate(items):
        labels = item.get("labels_json") or {}
        file_name = f"{_image_stem(item)}.jpg"
        image_id = index + 1
        images.append(
            {
                "id": image_id,
                "file_name": file_name,
                "width": int(item.get("width") or 0),
                "height": int(item.get("height") or 0),
            }
        )
        width = float(item.get("width") or 0)
        height = float(item.get("height") or 0)
        for box in labels.get("boxes") or []:
            box_w = float(box.get("w") or 0) * width
            box_h = float(box.get("h") or 0) * height
            annotations.append(
                {
                    "id": len(annotations) + 1,
                    "image_id": image_id,
                    "category_id": int(box.get("category_id") or 0),
                    "bbox": [
                        float(box.get("cx") or 0) * width - box_w / 2,
                        float(box.get("cy") or 0) * height - box_h / 2,
                        box_w,
                        box_h,
                    ],
                    "score": float(box.get("confidence") or 0.0),
                }
            )
    payload = {"images": images, "annotations": annotations, "categories": []}
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return len(items)


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    items = export_accepted(args.ingest_url, args.ingest_token, args.dataset_id, args.status)
    output_dir = Path(args.output)
    if args.format == "coco":
        count = write_coco(items, output_dir / "annotations.json")
    else:
        count = write_yolo(items, output_dir)
    print(f"exported {len(items)} image(s) -> {args.output} (format={args.format})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
