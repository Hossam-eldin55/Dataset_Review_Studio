"""Runtime configuration for the Dataset Review Studio importer."""

from __future__ import annotations

import os
from dataclasses import dataclass

DEFAULT_INGEST_URL = "http://localhost:8787/api/admin/ingest/images"
DEFAULT_R2_BUCKET = "dataset-review-studio"
DEFAULT_R2_PUBLIC_BASE_URL = "https://pub-TODO.r2.dev"
DEFAULT_PORTION_SIZE = 1000
DEFAULT_THUMB_MAX_SIZE = 1024
DEFAULT_THUMB_QUALITY = 80


@dataclass(frozen=True)
class ImportConfig:
    source: str
    dataset_slug: str
    dataset_name: str | None = None
    dataset_description: str | None = None
    format: str = "auto"
    coco_json: str | None = None
    classes_path: str | None = None
    labels_source: str | None = None
    ingest_url: str = DEFAULT_INGEST_URL
    ingest_token: str | None = None
    r2_endpoint: str | None = None
    r2_access_key_id: str | None = None
    r2_secret_access_key: str | None = None
    r2_bucket: str = DEFAULT_R2_BUCKET
    r2_public_base_url: str = DEFAULT_R2_PUBLIC_BASE_URL
    portion_size: int = DEFAULT_PORTION_SIZE
    shard_index: int = 0
    shard_count: int = 1
    batch_size: int = 50
    limit: int = 0
    dry_run: bool = False
    state_file: str | None = None
    resume: bool = True
    upload_raw_labels: bool = True
    skip_existing_r2: bool = True
    thumb_max_size: int = DEFAULT_THUMB_MAX_SIZE
    thumb_quality: int = DEFAULT_THUMB_QUALITY
    workers: int = 4
    retries: int = 8
    log_level: str = "INFO"


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if value is None or value == "":
        return default
    return value


def load_config(
    source: str,
    dataset_slug: str,
    *,
    dataset_name: str | None = None,
    dataset_description: str | None = None,
    format: str = "auto",
    coco_json: str | None = None,
    classes_path: str | None = None,
    labels_source: str | None = None,
    ingest_url: str | None = None,
    ingest_token: str | None = None,
    r2_endpoint: str | None = None,
    r2_access_key_id: str | None = None,
    r2_secret_access_key: str | None = None,
    r2_bucket: str | None = None,
    r2_public_base_url: str | None = None,
    portion_size: int = DEFAULT_PORTION_SIZE,
    shard_index: int = 0,
    shard_count: int = 1,
    batch_size: int = 50,
    limit: int = 0,
    dry_run: bool = False,
    state_file: str | None = None,
    resume: bool = True,
    upload_raw_labels: bool = True,
    skip_existing_r2: bool = True,
    thumb_max_size: int = DEFAULT_THUMB_MAX_SIZE,
    thumb_quality: int = DEFAULT_THUMB_QUALITY,
    workers: int = 4,
    retries: int = 8,
    log_level: str = "INFO",
) -> ImportConfig:
    return ImportConfig(
        source=source,
        dataset_slug=dataset_slug,
        dataset_name=dataset_name or dataset_slug.replace("-", " ").title(),
        dataset_description=dataset_description,
        format=format,
        coco_json=coco_json,
        classes_path=classes_path,
        labels_source=labels_source,
        ingest_url=ingest_url or _env("INGEST_URL") or DEFAULT_INGEST_URL,
        ingest_token=ingest_token or _env("INGEST_TOKEN"),
        r2_endpoint=r2_endpoint or _env("R2_ENDPOINT"),
        r2_access_key_id=r2_access_key_id or _env("R2_ACCESS_KEY_ID"),
        r2_secret_access_key=r2_secret_access_key or _env("R2_SECRET_ACCESS_KEY"),
        r2_bucket=r2_bucket or _env("R2_BUCKET") or DEFAULT_R2_BUCKET,
        r2_public_base_url=r2_public_base_url or _env("R2_PUBLIC_BASE_URL") or DEFAULT_R2_PUBLIC_BASE_URL,
        portion_size=portion_size,
        shard_index=shard_index,
        shard_count=shard_count,
        batch_size=batch_size,
        limit=limit,
        dry_run=dry_run,
        state_file=state_file or _env("DRS_IMPORT_STATE_FILE"),
        resume=resume,
        upload_raw_labels=upload_raw_labels,
        skip_existing_r2=skip_existing_r2,
        thumb_max_size=thumb_max_size,
        thumb_quality=thumb_quality,
        workers=workers,
        retries=retries,
        log_level=log_level,
    )
