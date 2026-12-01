# Dataset Review Studio

Dataset Review Studio is an offline desktop application for reviewing image datasets. It uses Python 3.11+, PySide6 (Qt), Pillow, and a local SQLite database. It supports JPEG, PNG, WebP, BMP, and TIFF, including nested class folders. Each relative folder containing images is a class. Images directly in the dataset folder appear under **Root folder**.

## Run on Windows

Extract the project ZIP and open PowerShell in the directory containing `main.py`. With Python 3.11 or newer installed, run:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe main.py
```

With an activated Python environment, the same setup is:

```bash
pip install -r requirements.txt
python main.py
```

For Linux or macOS, create the environment with `python3 -m venv .venv` and use `.venv/bin/python` for installation and launch. Linux desktop installations need the system libraries required by Qt's platform plugin. Pass a dataset path to open it directly, for example `python main.py "C:\Data\Pest survey"`.

## Review a dataset

1. Select **Open Dataset** and choose the folder that contains the original images or class folders. The initial filter is **Pending**.
2. Optionally open **Settings** to choose an output location, switch to Move mode, or enable a shuffled order. Copy is the default. The default output is a sibling of the dataset folder with `_Reviewed` appended. Change the output location before creating output files for the session.
3. Use **Left Arrow** to reject, **Right Arrow** to accept, and **Up Arrow** to skip. Each successful decision is saved automatically, and the next matching image appears.
4. Select a class or status filter to revisit images. Use the viewer's previous and next buttons to browse without a decision. **History** shows saved decisions, including undo and redo events. Open a row in the reviewer to change the image's decision.
5. Use **Resume** to reopen a session. The class, filter, review order, position, and undo/redo stack are saved. **Export CSV** writes one row per indexed image with filename, relative path, class, current status, UTC decision time, and final destination.

The progress panel treats Skipped as reviewed and Remaining as Pending. Recent speed uses newly reviewed images in the last two minutes. The completion screen offers a return to the skipped queue and a shortcut to the Accepted folder.

| Shortcut | Action |
| --- | --- |
| Right Arrow | Accept |
| Left Arrow | Reject |
| Up Arrow | Skip |
| Ctrl + Z | Undo |
| Ctrl + Y | Redo |
| Space | Switch between fit and 100% zoom |
| + / − | Zoom in / out |
| F | Toggle fullscreen viewer |
| Esc | Exit fullscreen |
| Ctrl + O | Open dataset |
| Ctrl + S | Confirm the current session is saved |

Scroll over the preview to zoom. Drag a zoomed image to pan.

## Files, recovery, and storage

- Output files are placed in `Accepted/` and `Rejected/` beneath the output folder, preserving the relative class path. A filename collision gets a numbered suffix. Keep the output folder separate from the source dataset. The app marks and excludes its output folders from scans.
- Move mode stages and verifies a complete copy on the destination drive before removing the source. Undo in Move mode restores the source at its original path. When that path is occupied or an output has changed, the app preserves the files and reports the conflict. Reversing a Copy decision also requires an intact original before retiring the copy.
- SQLite commits every decision. An interrupted transfer is reconciled on resume. If a drive is disconnected or a conflict prevents recovery, reconnect the drive or resolve the conflict and choose **Rescan dataset** from the top menu. Missing originals stay in the session so existing decisions remain recorded. Place missing files back at their recorded locations before rescanning if you want the app to find them again.
- On Windows the database is stored under Qt's local application-data directory, typically `%LOCALAPPDATA%\DatasetReviewStudio\Dataset Review Studio`. On Linux it is normally under `$XDG_DATA_HOME` or `~/.local/share`. Copy the session database with the app closed when backing up review history. Back up the original and output folders separately.
- On POSIX, final publication uses a hard link from a staged file on the same destination filesystem. Use a filesystem that supports hard links, such as ext4 or APFS, for the destination. On Windows, publication uses a same-volume rename that fails on a filename collision. Transfers between drives are staged on the target drive in both cases.

## Tests

```bash
python -m unittest discover -v
```

The tests create temporary datasets and exercise copy/move, nested classes, filename collisions, undo/redo, change of decision, CSV, missing and corrupt files, recovery after interruption, and the Qt keyboard workflow. The cross-filesystem case uses a second writable filesystem when available.

## Optional Windows executable

Run this on Windows from the project folder using the same environment:

```powershell
.\.venv\Scripts\python.exe -m pip install pyinstaller
.\.venv\Scripts\python.exe -m PyInstaller --noconfirm --clean --windowed --name "Dataset Review Studio" --add-data "ui/styles.qss;ui" --add-data "assets/icons;assets/icons" main.py
```

Launch `dist\Dataset Review Studio\Dataset Review Studio.exe`. Keep the files in its distribution folder together.
