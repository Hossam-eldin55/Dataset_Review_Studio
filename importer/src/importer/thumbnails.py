"""Thumbnail generation (WebP, max dimension, quality)."""

from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, ImageOps


def make_thumbnail(path: str | Path, max_size: int = 1024, quality: int = 80) -> bytes:
    """Return WebP thumbnail bytes; never upscale."""
    with Image.open(str(path)) as image:
        image = ImageOps.exif_transpose(image)
        width, height = image.size
        scale = min(1.0, float(max_size) / max(1, max(width, height)))
        new_size = (
            max(1, int(width * scale)),
            max(1, int(height * scale)),
        )
        resized = image.resize(new_size, Image.LANCZOS)
        buffer = io.BytesIO()
        resized.convert("RGB").save(buffer, format="WEBP", quality=quality)
        return buffer.getvalue()
