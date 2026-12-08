import importlib.util
import json
from pathlib import Path

def _load_export_module():
    module_path = Path(__file__).resolve().parent.parent.parent / "scripts" / "export_accepted.py"
    spec = importlib.util.spec_from_file_location("export_accepted", module_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _accepted_item() -> dict:
    return {
        "image_key": "Insects/Beetles/img001.jpg",
        "filename": "img001.jpg",
        "width": 100,
        "height": 50,
        "labels_json": {
            "format": "normalized_v1",
            "boxes": [
                {
                    "id": "b_0",
                    "category_id": 0,
                    "cx": 0.5,
                    "cy": 0.5,
                    "w": 0.2,
                    "h": 0.3,
                    "confidence": 0.9,
                }
            ],
        },
    }


def test_write_yolo_writes_one_file_per_image(tmp_path) -> None:
    mod = _load_export_module()
    items = [_accepted_item()]
    assert mod.write_yolo(items, tmp_path) == 1
    out = tmp_path / "img001.txt"
    assert out.exists()
    assert out.read_text().startswith("0 0.5 0.5 0.2 0.3 0.9")


def test_write_coco_writes_annotations(tmp_path) -> None:
    mod = _load_export_module()
    items = [_accepted_item()]
    target = tmp_path / "annotations.json"
    assert mod.write_coco(items, target) == 1
    data = json.loads(target.read_text())
    assert data["images"][0]["id"] == 1
    annotation = data["annotations"][0]
    assert annotation["image_id"] == 1
    assert annotation["category_id"] == 0
    assert annotation["bbox"] == [40.0, 17.5, 20.0, 15.0]
    assert annotation["score"] == 0.9
