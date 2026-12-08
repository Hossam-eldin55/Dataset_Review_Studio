"""Command line entrypoint for the Dataset Review Studio importer."""

from __future__ import annotations

import argparse
from typing import Sequence

from . import pipeline as pipeline_module
from .config import load_config


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="drs-import",
        description="Dataset Review Studio importer (M4).",
    )
    parser.add_argument("--source", required=True, help="Path to the dataset source directory.")
    parser.add_argument("--dataset-slug", required=True, help="Dataset slug used in R2 keys and D1.")
    parser.add_argument("--dataset-name", help="Human dataset name.")
    parser.add_argument("--dataset-description", help="Dataset description.")
    parser.add_argument("--format", choices=["auto", "yolo", "coco"], default="auto", help="Label format.")
    parser.add_argument("--coco-json", help="COCO annotation JSON path (required for COCO).")
    parser.add_argument("--classes", help="YOLO classes file (classes.txt / data.yaml names).")
    parser.add_argument("--labels-source", help="Root dir for label files when they live separately from images.")
    parser.add_argument("--ingest-url", help="Worker ingest endpoint.")
    parser.add_argument("--ingest-token", help="Bearer ingest token.")
    parser.add_argument("--r2-endpoint", help="S3 endpoint.")
    parser.add_argument("--r2-access-key-id", help="R2 access key id.")
    parser.add_argument("--r2-secret-access-key", help="R2 secret access key.")
    parser.add_argument("--r2-bucket", help="R2 bucket name.")
    parser.add_argument("--r2-public-base-url", help="Public R2 base URL.")
    parser.add_argument("--portion-size", type=int, default=1000, help="Portion size (default 1000).")
    parser.add_argument("--shard-index", type=int, default=0, help="0-based shard index.")
    parser.add_argument("--shard-count", type=int, default=1, help="Total shards.")
    parser.add_argument("--batch-size", type=int, default=50, help="Images per ingest batch.")
    parser.add_argument("--limit", type=int, default=0, help="Max images to process (0 = all).")
    parser.add_argument("--dry-run", action="store_true", help="Plan work without writing.")
    parser.add_argument("--state-file", help="Resumable state file path.")
    parser.add_argument("--resume", dest="resume", action="store_true", default=True, help="Resume from state file.")
    parser.add_argument("--no-resume", dest="resume", action="store_false", help="Start fresh (ignore state file).")
    parser.add_argument("--upload-raw-labels", dest="upload_raw_labels", action="store_true", default=True)
    parser.add_argument("--no-upload-raw-labels", dest="upload_raw_labels", action="store_false")
    parser.add_argument("--skip-existing-r2", dest="skip_existing_r2", action="store_true", default=True)
    parser.add_argument("--no-skip-existing-r2", dest="skip_existing_r2", action="store_false")
    parser.add_argument("--thumb-max-size", type=int, default=1024, help="Thumbnail max dimension.")
    parser.add_argument("--thumb-quality", type=int, default=80, help="Thumbnail WebP quality.")
    parser.add_argument("--workers", type=int, default=4, help="Local upload concurrency.")
    parser.add_argument("--retries", type=int, default=8, help="Per-operation retries.")
    parser.add_argument("--log-level", default="INFO", help="Logging level.")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    config = load_config(
        source=args.source,
        dataset_slug=args.dataset_slug,
        dataset_name=args.dataset_name,
        dataset_description=args.dataset_description,
        format=args.format,
        coco_json=args.coco_json,
        classes_path=args.classes,
        labels_source=args.labels_source,
        ingest_url=args.ingest_url,
        ingest_token=args.ingest_token,
        r2_endpoint=args.r2_endpoint,
        r2_access_key_id=args.r2_access_key_id,
        r2_secret_access_key=args.r2_secret_access_key,
        r2_bucket=args.r2_bucket,
        r2_public_base_url=args.r2_public_base_url,
        portion_size=args.portion_size,
        shard_index=args.shard_index,
        shard_count=args.shard_count,
        batch_size=args.batch_size,
        limit=args.limit,
        dry_run=args.dry_run,
        state_file=args.state_file,
        resume=args.resume,
        upload_raw_labels=args.upload_raw_labels,
        skip_existing_r2=args.skip_existing_r2,
        thumb_max_size=args.thumb_max_size,
        thumb_quality=args.thumb_quality,
        workers=args.workers,
        retries=args.retries,
        log_level=args.log_level,
    )
    try:
        report = pipeline_module.run_import(config)
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"import failed: {error}")
        return 1
    print(
        "import complete: "
        f"planned={report['images_planned']} pending={report['images_pending']} "
        f"batches={report['batches']} uploaded={report['uploaded']} ingested={report['ingested']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
