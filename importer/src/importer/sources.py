"""Source scanning helpers: path normalization, image discovery, deterministic ordering."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

IMAGE_EXTENSIONS = frozenset(
    {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".gif", ".heic", ".avif"}
)
LABEL_SUFFIXES = (".txt", ".json")


class SourceError(ValueError):
    """Raised for invalid source paths or unreadable label layouts."""


@dataclass(frozen=True)
class SourceImage:
    image_key: str
    source_relative_path: str
    local_path: str
    filename: str
    size: int
    mime_type: str


def normalize_rel_path(path: str) -> str:
    cleaned = path.replace("\\", "/")
    parts: list[str] = []
    for part in cleaned.split("/"):
        part = part.strip()
        if not part or part == ".":
            continue
        if part == "..":
            raise SourceError(f"path must not contain '..': {path}")
        parts.append(part)
    return "/".join(parts)


def is_image_file(path: Path) -> bool:
    return path.suffix.lower() in IMAGE_EXTENSIONS


def scan_source(source: str) -> list[SourceImage]:
    """Deterministically list images under ``source``.

    Symlinks are skipped, non-image files are ignored, and the result is sorted
    by image_key (Unicode codepoint ascending) which matches the Worker ordering.
    """
    root = Path(source)
    if not root.exists():
        raise SourceError(f"source does not exist: {source}")
    if not root.is_dir():
        raise SourceError(f"source is not a directory: {source}")

    found: list[SourceImage] = []
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            continue
        if not path.is_file():
            continue
        if not is_image_file(path):
            continue
        rel = normalize_rel_path(path.relative_to(root).as_posix())
        if not rel:
            continue
        found.append(
            SourceImage(
                image_key=rel,
                source_relative_path=rel,
                local_path=str(path),
                filename=path.name,
                size=path.stat().st_size,
                mime_type=_guess_mime(path),
            )
        )
    found.sort(key=lambda item: item.image_key)
    return found


def _guess_mime(path: Path) -> str:
    return "image/jpeg" if path.suffix.lower() in {".jpg", ".jpeg"} else "image/png"
