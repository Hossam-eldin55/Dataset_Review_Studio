import json
from pathlib import Path

from importer.config import ImportConfig
from importer.pipeline import _resolve


def test_resolve_yolo_uses_labels_source_root() -> None:
    config = ImportConfig(
        source="/content/drive/MyDrive/images",
        dataset_slug="pest-survey",
        format="yolo",
        labels_source="/content/drive/MyDrive/labels",
    )
    labels_source, _categories, classes, labels_dir = _resolve(config, config.source)
    assert labels_source == "yolo"
    assert labels_dir == "/content/drive/MyDrive/labels"
    assert classes == []


def test_resolve_yolo_defaults_to_source_root() -> None:
    config = ImportConfig(source="/tmp/dataset", dataset_slug="pest-survey", format="yolo")
    labels_source, _categories, _classes, labels_dir = _resolve(config, config.source)
    assert labels_source == "yolo"
    assert labels_dir == "/tmp/dataset"


def test_resolve_coco_uses_coco_json(tmp_path: Path) -> None:
    label_path = tmp_path / "labels.json"
    label_path.write_text(json.dumps({"images": [], "annotations": [], "categories": [{"id": 0, "name": "beetle"}]}))
    config = ImportConfig(source=str(tmp_path), dataset_slug="pest-survey", format="coco", coco_json=str(label_path))
    labels_source, categories, _classes, resolved = _resolve(config, config.source)
    assert labels_source == "coco"
    assert resolved == str(label_path)
    assert len(categories) > 0
