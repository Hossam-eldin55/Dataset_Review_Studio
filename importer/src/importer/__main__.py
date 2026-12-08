"""Allow running the importer as ``python -m importer``."""

from __future__ import annotations

import sys
from typing import Sequence

from .cli import main

if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
