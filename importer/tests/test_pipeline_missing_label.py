from importer.config import ImportConfig
from importer.pipeline import _prepare
from importer.sources import SourceImage


def _image(tmp_path, key: str) -> SourceImage:
    return SourceImage(
        image_key=key,
        source_relative_path=key,
        local_path=str(tmp_path / "missing.jpg"),
        filename="missing.jpg",
        size=1,
        mime_type="image/jpeg",
    )


class _StubR2:
    def public_url(self, dataset_slug: str, key: str) -> str:
        return f"https://pub-test/r2/{key}"

    def _key(self, dataset_slug: str, key: str) -> str:
        return f"datasets/{dataset_slug}/{key}"


def test_missing_yolo_label_file_imports_empty_boxes(tmp_path) -> None:
    config = ImportConfig(source=str(tmp_path), dataset_slug="pest-survey", format="yolo")
    image = _image(tmp_path, "a/b.jpg")
    _result, _ordinal, _p, _n, item = _prepare(
        config,
        "yolo",
        [],
        _StubR2(),
        image,
        0,
        [],
        str(tmp_path),
        config,
    )
    assert item["labels_source"] == "yolo"
    assert item["labels_json"]["boxes"] == []
    assert item["warnings"] == [f"missing label file: {tmp_path / 'a' / 'b.txt'}"]
