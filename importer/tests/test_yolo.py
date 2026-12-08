from pathlib import Path

import pytest

from importer.yolo import YoloError, parse_yolo_file


def _write(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def test_parses_yolo_line_with_confidence(tmp_path: Path) -> None:
    path = _write(tmp_path, "img1.txt", "0 0.5 0.5 0.2 0.3 0.91\n# comment\n\n1 0.2 0.2 0.1 0.1\n")
    labels, warnings = parse_yolo_file(path, ["beetle", "moth"], 100, 100)
    boxes = labels["boxes"]
    assert len(boxes) == 2
    assert boxes[0]["category_id"] == 0
    assert boxes[0]["confidence"] == 0.91
    assert boxes[1]["category_id"] == 1
    assert warnings == []


def test_rejects_unknown_class(tmp_path: Path) -> None:
    path = _write(tmp_path, "img1.txt", "5 0.5 0.5 0.2 0.3\n")
    with pytest.raises(YoloError):
        parse_yolo_file(path, ["beetle", "moth"], 100, 100)


def test_rejects_invalid_field_count(tmp_path: Path) -> None:
    path = _write(tmp_path, "img1.txt", "0 0.5 0.5 0.2\n")
    with pytest.raises(YoloError):
        parse_yolo_file(path, ["beetle"], 100, 100)


def test_rejects_box_outside_image(tmp_path: Path) -> None:
    path = _write(tmp_path, "img1.txt", "0 -0.05 0.5 0.2 0.3\n")
    with pytest.raises(YoloError):
        parse_yolo_file(path, ["beetle"], 100, 100)
