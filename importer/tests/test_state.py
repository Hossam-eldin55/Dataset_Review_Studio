import json

from importer.state import load_state, mark_done, new_state, save_state


def test_new_state_defaults(tmp_path) -> None:
    state = new_state("pest-survey", 0, 1, "/content/drive/dataset")
    assert state["version"] == 1
    assert state["dataset_slug"] == "pest-survey"
    assert state["completed_image_keys"] == []


def test_mark_done_and_persist(tmp_path) -> None:
    path = str(tmp_path / "state.json")
    state = new_state("pest-survey", 0, 1, "/content/drive/dataset")
    mark_done(state, "a.jpg")
    mark_done(state, "b.jpg")
    save_state(path, state)
    loaded = load_state(path)
    assert loaded is not None
    assert loaded["completed_image_keys"] == ["a.jpg", "b.jpg"]


def test_load_rejects_bad_version(tmp_path) -> None:
    path = str(tmp_path / "state.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump({"version": 999}, handle)
    try:
        load_state(path)
    except Exception:
        return
    raise AssertionError("expected StateError for unsupported version")
