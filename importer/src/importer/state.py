"""Resumable import state file handling."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

STATE_VERSION = 1


class StateError(RuntimeError):
    """Raised when an existing state file cannot be loaded."""


def state_path_for(dataset_slug: str, shard_index: int, shard_count: int) -> str:
    base = dataset_slug or "dataset"
    return f".import-state/{base}.shard-{shard_index}-of-{shard_count}.json"


def new_state(dataset_slug: str, shard_index: int, shard_count: int, source: str) -> dict[str, Any]:
    return {
        "version": STATE_VERSION,
        "dataset_slug": dataset_slug,
        "shard_index": shard_index,
        "shard_count": shard_count,
        "source": source,
        "started_at": "",
        "updated_at": "",
        "completed_image_keys": [],
        "failed": {},
        "stats": {"uploaded": 0, "ingested": 0, "skipped": 0},
    }


def load_state(path: str) -> dict[str, Any] | None:
    file_path = Path(path)
    if not file_path.exists():
        return None
    try:
        data = json.loads(file_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise StateError(f"could not read state file {path}: {error}") from error
    if not isinstance(data, dict) or data.get("version") != STATE_VERSION:
        raise StateError(f"unsupported state file version in {path}")
    return data


def save_state(path: str, state: dict[str, Any]) -> None:
    file_path = Path(path)
    file_path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        "w",
        encoding="utf-8",
        dir=str(file_path.parent),
        prefix=f".{file_path.name}.",
        delete=False,
    )
    try:
        json.dump(state, handle, indent=2, sort_keys=True)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
        handle.close()
        os.replace(handle.name, file_path)
    except BaseException:
        try:
            os.unlink(handle.name)
        except OSError:
            pass
        raise


def mark_done(state: dict[str, Any], image_key: str) -> None:
    state.setdefault("completed_image_keys", []).append(image_key)
    state["completed_image_keys"] = sorted(set(state["completed_image_keys"]))
    state["updated_at"] = _now()


def mark_failed(state: dict[str, Any], image_key: str, error: str) -> None:
    state.setdefault("failed", {})[image_key] = {
        "error": error,
        "attempts": int(state.get("failed", {}).get(image_key, {}).get("attempts") or 0) + 1,
        "at": _now(),
    }
    state["updated_at"] = _now()


def _now() -> str:
    import datetime

    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def is_done(state: dict[str, Any], image_key: str) -> bool:
    return image_key in set(state.get("completed_image_keys") or [])
