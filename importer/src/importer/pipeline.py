"""Core import pipeline: scan, parse, upload, ingest, resume."""

from __future__ import annotations

import random
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from . import r2 as r2_module
from .categories import extract_categories_coco, extract_categories_yolo
from .config import ImportConfig
from .coco import build_image_index, load_coco, parse_coco_annotations, resolve_image_id
from .ingest import IngestClient
from .sharding import assign_portion, in_shard, portion_name
from .sources import SourceError, scan_source
from .state import StateError, is_done, load_state, mark_done, new_state, save_state
from .yolo import YoloError, _load_classes, parse_yolo_file


class ImportError_(RuntimeError):
    """Raised when an import run cannot complete."""


def run_import(config: ImportConfig) -> dict[str, Any]:
    """Execute the import; returns a final report dict."""
    state_file = config.state_file or (
        f".import-state/{config.dataset_slug}.shard-{config.shard_index}-of-{config.shard_count}.json"
    )
    if config.resume:
        state = load_state(state_file)
    else:
        state = None
    if state is None:
        state = new_state(config.dataset_slug, config.shard_index, config.shard_count, config.source)

    try:
        images = scan_source(config.source)
    except SourceError as error:
        raise ImportError_(str(error)) from error
    if config.limit > 0:
        images = images[: config.limit]

    labels_source, categories, classes, labels_dir = _resolve(config, config.source)
    r2 = r2_module.R2Client(
        endpoint=config.r2_endpoint or "",
        access_key_id=config.r2_access_key_id or "",
        secret_access_key=config.r2_secret_access_key or "",
        bucket=config.r2_bucket,
        public_base_url=config.r2_public_base_url,
    )
    ingest = IngestClient(config.ingest_url, config.ingest_token)

    batch_size = max(1, config.batch_size)
    pending: list[tuple[Any, int, int, str]] = []
    for index, image in enumerate(images):
        ordinal, start, end, name = assign_portion(index, config.portion_size)
        if not in_shard(ordinal, config.shard_index, config.shard_count):
            continue
        if is_done(state, image.image_key):
            continue
        pending.append((image, ordinal, ordinal, name))

    batches: list[list[tuple[Any, int, int, str]]] = [
        pending[offset : offset + batch_size] for offset in range(0, len(pending), batch_size)
    ]

    uploaded = 0
    ingested = 0
    skipped = 0
    warnings: list[str] = []
    for batch in batches:
        if not batch:
            continue
        prepared = [
            _prepare(config, labels_source, categories, r2, image, ordinal, classes, labels_dir, config)
            for image, ordinal, _p, _n in batch
        ]
        items = [item for _image, _ordinal, _p, _n, item in prepared]
        if config.dry_run:
            skipped += len(prepared)
            warnings.extend(f"dry-run planned {image.image_key}" for image, _ordinal, _p, _n, _item in prepared)
            continue
        worker_count = max(1, int(config.workers))
        if worker_count == 1:
            for image, _ordinal, _p, _n, item in prepared:
                _upload(config, r2, image, item, labels_dir)
                uploaded += 1
        else:
            with ThreadPoolExecutor(max_workers=worker_count) as executor:
                futures = [
                    executor.submit(_upload, config, r2, image, item, labels_dir)
                    for image, _ordinal, _p, _n, item in prepared
                ]
                for future in as_completed(futures):
                    future.result()
                    uploaded += 1
        _post_with_retries(ingest.post_images, _batch_payload(config, labels_source, categories, items), retries=config.retries)
        ingested += len(prepared)
        for _image, _ordinal, _p, _n, item in prepared:
            mark_done(state, item["image_key"])
        state["updated_at"] = _now()
        save_state(state_file, state)
        print(f"progress: uploaded={uploaded} ingested={ingested}/{len(pending)}", flush=True)

    return {
        "dataset_slug": config.dataset_slug,
        "images_planned": len(images),
        "images_pending": len(pending),
        "batches": len(batches),
        "uploaded": uploaded,
        "ingested": ingested,
        "skipped": skipped,
        "warnings": warnings,
    }


_COCO_CACHE: dict[tuple[str, int, int], tuple[dict[str, Any], dict[str, int]]] = {}


def _coco_cache_key(path: Path) -> tuple[str, int, int]:
    try:
        stat = path.stat()
        return (str(path), stat.st_size, stat.st_mtime_ns)
    except OSError:
        return (str(path), -1, -1)


def _load_coco_cached(path: Path) -> tuple[dict[str, Any], dict[str, int]]:
    key = _coco_cache_key(path)
    cached = _COCO_CACHE.get(key)
    if cached is not None:
        return cached
    data = load_coco(path)
    entry = (data, build_image_index(data))
    _COCO_CACHE[key] = entry
    return entry


def _now() -> str:
    import datetime

    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _resolve(config: ImportConfig, source: str) -> tuple[str, list[dict[str, Any]], list[str], str]:
    labels_dir = config.labels_source or source
    if config.format == "coco":
        label_path = config.coco_json or str(Path(labels_dir) / "labels.json")
        data = load_coco(Path(label_path))
        categories = extract_categories_coco(list(data.get("categories") or []))
        return "coco", categories, [], str(label_path)
    classes = _load_classes(config.classes_path, [])
    return "yolo", extract_categories_yolo(classes), classes, str(Path(labels_dir))


def _prepare(
    config: ImportConfig,
    labels_source: str,
    categories: list[dict[str, Any]],
    r2: Any,
    image: Any,
    ordinal: int,
    classes: list[str],
    labels_dir: str,
    cfg: ImportConfig,
) -> tuple[Any, int, int, str, dict[str, Any]]:
    from .labels import make_labels

    size = _image_size(image.local_path)
    image_width, image_height = size
    if labels_source == "coco":
        label_file = Path(config.coco_json) if config.coco_json else Path(labels_dir) / "labels.json"
        data, index = _load_coco_cached(label_file)
        image_id = resolve_image_id_from_index(index, image)
        boxes, warnings = parse_coco_annotations(data, image_width, image_height, image_id=image_id)
        labels = make_labels(boxes, image_width, image_height)
        labels_source_value = "coco"
    else:
        label_file = Path(labels_dir) / Path(image.image_key).with_suffix(".txt")
        if not label_file.exists():
            # Plan §12.9: missing label file -> empty boxes + warning.
            boxes, warnings = [], [f"missing label file: {label_file}"]
        else:
            boxes, warnings = _parse_yolo(image.image_key, classes, str(label_file), image_width, image_height)
        labels = make_labels(boxes, image_width, image_height)
        labels_source_value = "yolo"
    item = {
        "image_key": image.image_key,
        "source_relative_path": image.source_relative_path,
        "filename": image.filename,
        "image_url": r2.public_url(cfg.dataset_slug, f"originals/{image.image_key}"),
        "thumb_url": r2.public_url(cfg.dataset_slug, f"thumbs/{image.image_key}.webp"),
        "r2_original_key": r2._key(cfg.dataset_slug, f"originals/{image.image_key}"),
        "r2_thumb_key": r2._key(cfg.dataset_slug, f"thumbs/{image.image_key}.webp"),
        "r2_label_key": r2._key(cfg.dataset_slug, f"labels_raw/{image.image_key}.{'json' if labels_source == 'coco' else 'txt'}"),
        "width": image_width,
        "height": image_height,
        "bytes": image.size,
        "mime_type": image.mime_type,
        "labels_source": labels_source_value,
        "labels_json": labels,
        "imported_labels_json": labels,
        "portion_ordinal": ordinal,
        "warnings": list(warnings),
    }
    return (image, ordinal, ordinal, portion_name(ordinal), item)


def _parse_yolo(image_key: str, classes: list[str], path: str, image_width: int | None, image_height: int | None):
    resolved = _load_classes(None, classes)
    labels, warnings = parse_yolo_file(Path(path), resolved, image_width, image_height)
    return labels["boxes"], warnings


def _image_size(path: str) -> tuple[int | None, int | None]:
    try:
        from PIL import Image

        with Image.open(path) as image:
            return int(image.width), int(image.height)
    except Exception:  # noqa: BLE001 - unreadable/missing images degrade to unknown size
        return None, None


def _upload(config: ImportConfig, r2: Any, image: Any, item: dict[str, Any], labels_dir: str) -> None:
    from . import thumbnails as thumbnails_module

    original_key = f"originals/{image.image_key}"
    thumb_key = f"thumbs/{image.image_key}.webp"
    raw_label_key = f"labels_raw/{image.image_key}.{'json' if item['labels_source'] == 'coco' else 'txt'}"

    original_exists = config.skip_existing_r2 and _head_matches(r2, config.dataset_slug, original_key, size=getattr(image, "size", None))
    thumb_exists = config.skip_existing_r2 and _head_matches(r2, config.dataset_slug, thumb_key)

    if not thumb_exists:
        thumb_bytes = thumbnails_module.make_thumbnail(image.local_path, config.thumb_max_size, config.thumb_quality)
        r2.put_bytes(config.dataset_slug, thumb_key, thumb_bytes, "image/webp")

    if config.upload_raw_labels:
        raw_label_exists = config.skip_existing_r2 and _head_matches(r2, config.dataset_slug, raw_label_key)
        if not raw_label_exists:
            content_type = "application/json" if item["labels_source"] == "coco" else "text/plain; charset=utf-8"
            if item["labels_source"] == "coco":
                raw_label_path = config.coco_json or str(Path(labels_dir) / "labels.json")
            else:
                raw_label_path = str(Path(labels_dir) / Path(image.image_key).with_suffix(".txt"))
            if item["labels_source"] == "coco":
                r2.put_bytes(config.dataset_slug, raw_label_key, open(raw_label_path, "rb").read(), content_type)
            else:
                r2.put_file(config.dataset_slug, raw_label_key, raw_label_path, content_type)

    if not original_exists:
        with open(image.local_path, "rb") as handle:
            r2.put_bytes(config.dataset_slug, original_key, handle.read(), item["mime_type"] or "image/jpeg")


def _head_matches(r2: Any, dataset_slug: str, key: str, size: int | None = None) -> bool:
    try:
        return bool(r2.exists(dataset_slug, key, size=size))
    except Exception:  # noqa: BLE001 - HEAD failures fall through to upload
        return False


def _batch_payload(config: ImportConfig, labels_source: str, categories: list[dict[str, Any]], items: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "dataset": {
            "slug": config.dataset_slug,
            "name": config.dataset_name or config.dataset_slug,
            "description": config.dataset_description,
        },
        "portion_size": config.portion_size,
        "categories": [
            {"id": int(category["id"]), "name": str(category["name"]), "color": str(category["color"])}
            for category in categories
        ],
        "images": items,
    }


def _post_with_retries(post, payload: dict[str, Any], retries: int = 5) -> dict[str, Any]:
    total = max(1, int(retries))
    last_error: Exception | None = None
    for attempt in range(total):
        try:
            return post(payload)
        except Exception as error:  # noqa: BLE001 - retry policy is intentional
            last_error = error
            if attempt < total - 1:
                time.sleep(min(60, 1.0 * (2**attempt) * (0.5 + random.random())))
    raise ImportError_(f"ingest failed after retries: {last_error}")
