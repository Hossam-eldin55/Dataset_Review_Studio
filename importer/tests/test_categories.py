from importer.categories import category_color, extract_categories_coco, extract_categories_yolo


def test_yolo_categories_start_at_zero_and_use_palette() -> None:
    categories = extract_categories_yolo(["beetle", "moth", "frog"])
    assert [c["id"] for c in categories] == [0, 1, 2]
    assert [c["name"] for c in categories] == ["beetle", "moth", "frog"]
    assert categories[0]["color"] == category_color(0)
    assert categories[2]["color"] == category_color(2)


def test_coco_categories_preserve_ids() -> None:
    categories = extract_categories_coco(
        [{"id": 3, "name": "beetle"}, {"id": 7, "name": "moth"}]
    )
    assert [c["id"] for c in categories] == [3, 7]
    assert [c["name"] for c in categories] == ["beetle", "moth"]


def test_palette_is_deterministic() -> None:
    assert category_color(0) == category_color(0)
    assert category_color(4) != category_color(0)
