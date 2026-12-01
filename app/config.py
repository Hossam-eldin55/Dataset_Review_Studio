from pathlib import Path

NAME = "Dataset Review Studio"
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
STATUSES = ("Pending", "Accepted", "Rejected", "Skipped")
OUTPUT_STATUSES = {"Accepted", "Rejected"}
MARKER = ".dataset-review-studio-output"
MARKER_TEXT = "Dataset Review Studio output\n"


def is_within(path: Path, parent: Path) -> bool:
    return path == parent or parent in path.parents


def validated_paths(root: Path, output: Path) -> tuple[Path, Path]:
    root = root.expanduser().resolve(strict=True)
    output = output.expanduser().resolve()
    if not root.is_dir():
        raise ValueError("Choose an existing dataset folder.")
    if is_within(output, root) or is_within(root, output):
        raise ValueError("Choose a separate output folder outside the dataset, such as a sibling folder.")
    if output.exists() and not output.is_dir():
        raise ValueError("The output path must be a folder.")
    return root, output
