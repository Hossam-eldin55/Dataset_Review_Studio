# Dataset Review Studio Importer

Python importer for the Dataset Review Studio backend (M4).

Responsibilities:
- scan a local dataset source directory (or Google Drive mount in Colab)
- parse YOLO or COCO labels into normalized `normalized_v1` JSON
- generate thumbnails (WebP) and upload originals/thumbnails to R2
- ingest metadata into the Worker admin ingest endpoint
- keep resumable per-shard state
- support deterministic portion sharding

CLI:

```bash
python -m importer --source /content/drive/MyDrive/dataset --dataset-slug pest-survey --format yolo
```

Flags (see `importer/src/importer/cli.py` and the implementation plan §12):
`--source`, `--dataset-slug`, `--dataset-name`, `--format {auto,yolo,coco}`,
`--coco-json`, `--classes`, `--labels-source`, `--ingest-url`, `--ingest-token`,
`--r2-endpoint`, `--r2-access-key-id`, `--r2-secret-access-key`, `--r2-bucket`,
`--r2-public-base-url`, `--portion-size`, `--shard-index`, `--shard-count`,
`--batch-size`, `--limit`, `--dry-run`, `--state-file`, `--resume/--no-resume`,
`--upload-raw-labels`, `--skip-existing-r2`, `--thumb-max-size`, `--thumb-quality`,
`--workers`, `--retries`, `--log-level`.

`--labels-source` is used when labels live in a separate tree from images (the
typical case for images and labels delivered as two separate archives):
- images scanned under `--source`,
- YOLO `.txt` siblings resolved under `--labels-source`
  (defaults to `--source` when unset),
- COCO `labels.json` resolved under `--labels-source` when `--coco-json` is unset.

Environment variables (fallback when flags are omitted): `INGEST_URL`, `INGEST_TOKEN`,
`R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL`.

Export:

```bash
python scripts/export_accepted.py --ingest-url http://localhost:8787 \
  --ingest-token "$INGEST_TOKEN" --format yolo --output ./export
```
