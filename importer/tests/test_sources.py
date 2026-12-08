import os

from importer.sources import SourceError, normalize_rel_path, scan_source


def test_normalize_rel_path_converts_separators() -> None:
    assert normalize_rel_path("Insects\\Beetles\\img001.jpg") == "Insects/Beetles/img001.jpg"
    assert normalize_rel_path("  a//b/./c.jpg ") == "a/b/c.jpg"


def test_normalize_rel_path_rejects_parent_refs() -> None:
    try:
        normalize_rel_path("../etc/passwd.jpg")
    except SourceError:
        return
    raise AssertionError("expected SourceError for '..' segments")


def test_scan_source_lists_images_sorted(tmp_path) -> None:
    (tmp_path / "z").mkdir()
    (tmp_path / "a").mkdir()
    (tmp_path / "a" / "img2.jpg").write_bytes(b"x")
    (tmp_path / "img1.png").write_bytes(b"x")
    (tmp_path / "notes.txt").write_text("ignore me")
    (tmp_path / "z" / "img3.jpg").symlink_to(tmp_path / "a" / "img2.jpg")
    images = scan_source(str(tmp_path))
    assert [image.image_key for image in images] == ["a/img2.jpg", "img1.png"]


def test_scan_source_missing_dir_raises(tmp_path) -> None:
    try:
        scan_source(str(tmp_path / "nope"))
    except SourceError:
        return
    raise AssertionError("expected SourceError for missing source")
