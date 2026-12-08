from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps
from PySide6.QtCore import QObject, Signal, Qt
from PySide6.QtGui import QImage


@dataclass
class Decoded:
    image: QImage | None
    width: int = 0
    height: int = 0
    error: str = ""


def decode(path: Path, limit: int) -> Decoded:
    try:
        with Image.open(path) as source:
            width, height = source.size
            if Image.MAX_IMAGE_PIXELS and width * height > Image.MAX_IMAGE_PIXELS:
                raise ValueError("The image exceeds Pillow's safe pixel limit.")
            if source.getexif().get(274) in (5, 6, 7, 8):
                width, height = height, width
            if limit:
                source.draft("RGB", (limit, limit))
                source.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            ImageOps.exif_transpose(source, in_place=True)
            mode = "RGBA" if "A" in source.getbands() or "transparency" in source.info else "RGB"
            image = source if source.mode == mode else source.convert(mode)
            data = image.tobytes()
            channels = len(mode)
            fmt = QImage.Format.Format_RGBA8888 if channels == 4 else QImage.Format.Format_RGB888
            qimage = QImage(data, image.width, image.height, image.width * channels, fmt).copy()
            if qimage.isNull():
                raise ValueError("Qt could not allocate the preview.")
        return Decoded(qimage, width, height)
    except Exception as error:
        if isinstance(error, FileNotFoundError):
            return Decoded(None, error="The file is missing or has been moved.")
        return Decoded(None, error=str(error))


def image_key(path: Path, limit: int):
    try:
        info = path.stat()
        return (path, info.st_mtime_ns, info.st_size, info.st_ino, limit)
    except OSError:
        return (path, None, None, None, limit)


class ImageLoader(QObject):
    ready = Signal(tuple, object)
    completed = Signal(tuple, object)

    def __init__(self, parent=None, workers=2, byte_limit=128 * 1024 * 1024):
        super().__init__(parent)
        self.pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="decode")
        self.jobs = {}
        self.requested = set()
        self.cache = OrderedDict()
        self.used = 0
        self.byte_limit = byte_limit
        self.completed.connect(self.receive, Qt.ConnectionType.QueuedConnection)

    def set_requests(self, keys):
        self.requested = set(keys)
        for key, future in list(self.jobs.items()):
            if key not in self.requested and future.cancel():
                self.jobs.pop(key, None)
        for key in keys:
            if key in self.cache:
                self.cache.move_to_end(key)
            elif key not in self.jobs:
                future = self.pool.submit(decode, key[0], key[-1])
                self.jobs[key] = future

                def done(task, key=key):
                    if not task.cancelled():
                        self.completed.emit(key, task.result())

                future.add_done_callback(done)

    def receive(self, key, result):
        self.jobs.pop(key, None)
        if key not in self.requested:
            return
        size = result.image.sizeInBytes() if result.image else 0
        if key[-1] and size <= self.byte_limit:
            self.cache[key] = (result, size)
            self.used += size
            while self.used > self.byte_limit or len(self.cache) > 128:
                _, (_, amount) = self.cache.popitem(last=False)
                self.used -= amount
        self.ready.emit(key, result)

    def cached(self, key):
        cached = self.cache.get(key)
        return cached[0] if cached else None

    def close(self):
        self.pool.shutdown(wait=True, cancel_futures=True)
