from pathlib import Path

from importer.coco import CocoError, load_coco, parse_coco_annotations, resolve_image_id


def _write(tmp_path: Path, name: str, payload: dict) -> Path:
    path = tmp_path / name
    path.write_text(__import__("json").dumps(payload), encoding="utf-8")
    return path


def test_converts_coco_bbox_to_normalized() -> None:
    data = {
        "images": [{"id": 1, "file_name": "img1.jpg", "width": 100, "height": 50}],
        "annotations": [
            {"id": 1, "image_id": 1, "category_id": 0, "bbox": [10, 5, 20, 10], "score": 0.88},
        ],
        "categories": [{"id": 0, "name": "beetle"}],
    }
    boxes, warnings = parse_coco_annotations(data, 100, 50)
    assert len(boxes) == 1
    box = boxes[0]
    # bbox [10, 5, 20, 10] -> cx = (10 + 10) / 100 = 0.2, cy = (5 + 5) / 50 = 0.2, w = 20/100, h = 10/50
    assert box["cx"] == 0.2
    assert box["cy"] == 0.2
    assert box["w"] == 0.2
    assert box["h"] == 0.2
    assert box["confidence"] == 0.88


def test_coco_parser_filters_by_image_id() -> None:
    data = {
        "images": [
            {"id": 1, "file_name": "images/a.jpg", "width": 100, "height": 50},
            {"id": 2, "file_name": "images/b.jpg", "width": 100, "height": 50},
        ],
        "annotations": [
            {"id": 1, "image_id": 1, "category_id": 0, "bbox": [10, 5, 20, 10], "score": 0.9},
            {"id": 2, "image_id": 2, "category_id": 0, "bbox": [1, 2, 3, 4], "score": 0.7},
        ],
        "categories": [{"id": 0, "name": "beetle"}],
    }
    boxes, warnings = parse_coco_annotations(data, 100, 50, image_id=2)
    assert len(boxes) == 1
    assert boxes[0]["confidence"] == 0.7
    assert warnings == []


def test_coco_parser_without_image_id_returns_all_boxes() -> None:
    data = {
        "images": [{"id": 1, "file_name": "img1.jpg", "width": 100, "height": 50}],
        "annotations": [{"id": 1, "image_id": 1, "category_id": 0, "bbox": [10, 5, 20, 10], "score": 0.88}],
        "categories": [{"id": 0, "name": "beetle"}],
    }
    boxes, warnings = parse_coco_annotations(data, 100, 50)
    assert len(boxes) == 1


def test_resolve_image_id_by_file_name_and_basename() -> None:
    data = {
        "images": [
            {"id": 7, "file_name": "images/Acalymma_vittatum__Acalymma_vittatum_0001.jpg", "width": 227, "height": 227},
        ],
        "annotations": [],
        "categories": [],
    }
    assert resolve_image_id(data, "images/Acalymma_vittatum__Acalymma_vittatum_0001.jpg") == 7
    assert resolve_image_id(data, "Acalymma_vittatum__Acalymma_vittatum_0001.jpg") == 7
    assert resolve_image_id(data, "Acalymma_vittatum_0001.jpg") is None


def test_rejects_missing_coco_file(tmp_path: Path) -> None:
    try:
        load_coco(tmp_path / "nope.json")
    except CocoError:
        return
    raise AssertionError("expected CocoError for missing COCO file")
