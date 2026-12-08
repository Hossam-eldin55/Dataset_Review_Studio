from importer.labels import LABEL_FORMAT, make_labels


def test_make_labels_assigns_stable_ids_and_format() -> None:
    labels = make_labels(
        [
            {"category_id": 0, "category_name": "beetle", "cx": 0.5, "cy": 0.5, "w": 0.2, "h": 0.1, "confidence": 0.9},
        ],
        1920,
        1080,
    )
    assert labels["format"] == LABEL_FORMAT
    assert labels["image_width"] == 1920
    assert labels["image_height"] == 1080
    box = labels["boxes"][0]
    assert box["id"] == "b_0"
    assert box["category_id"] == 0
    assert box["confidence"] == 0.9
    assert box["w"] == 0.2


def test_make_labels_clamps_out_of_bounds() -> None:
    # Within the import tolerance (1e-3) the box is clamped into bounds.
    labels = make_labels([{"category_id": 0, "cx": -0.0005, "cy": 0.5, "w": 0.001, "h": 0.002}])
    assert labels["boxes"][0]["cx"] == 0.0


def test_make_labels_rejects_fully_out_of_bounds() -> None:
    try:
        make_labels([{"category_id": 0, "cx": 0.9, "cy": 0.9, "w": 0.5, "h": 0.5}])
    except ValueError:
        return
    raise AssertionError("expected ValueError for box fully outside image")
