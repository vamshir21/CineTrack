"""Opt-in background inspection. Do not open network URLs or modify media."""

import json
import shutil
import stat
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .library import DB_PATH, reader


def probe(path):
    binary = shutil.which("ffprobe")
    if not binary:
        binary = (
            Path(sys.prefix)
            / "lib"
            / f"python{sys.version_info.major}.{sys.version_info.minor}"
            / "site-packages/static_ffmpeg/bin/linux/ffprobe"
        )
    raw = subprocess.check_output(
        [
            str(binary),
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_streams",
            "-show_chapters",
            "-show_format",
            "-of",
            "json",
            str(path),
        ],
        timeout=12,
        stderr=subprocess.DEVNULL,
    )
    result = json.loads(raw)
    streams = result["streams"]
    video = next(
        s
        for s in streams
        if s["codec_type"] == "video"
        and not s.get("disposition", {}).get("attached_pic")
    )
    audio = [s for s in streams if s["codec_type"] == "audio"]
    height = video["height"]
    transfer = video.get("color_transfer")
    return {
        "format": "4K" if video["width"] >= 3800 else f"{height}p",
        "codec": video["codec_name"].upper(),
        "range": {
            "smpte2084": "HDR (PQ)",
            "arib-std-b67": "HDR (HLG)",
            "bt709": "SDR",
        }.get(transfer, "Unknown"),
        "markers": [
            (
                int(float(chapter["start_time"]) * 1000),
                int(float(chapter["end_time"]) * 1000),
                chapter.get("tags", {}).get("title", "").strip().lower(),
            )
            for chapter in result.get("chapters", [])
            if "start_time" in chapter and "end_time" in chapter
        ],
        "folder": path.parent.name,
        "duration": float(result["format"].get("duration") or 0) / 60,
        "sound": [str(s["channels"]) + " channels" for s in audio if s.get("channels")],
        "languages": [s.get("tags", {}).get("language", "und") for s in audio],
        "subtitles": any(s["codec_type"] == "subtitle" for s in streams),
    }


def inspect_file(path, previous=None):
    """Reuse successful probes only when the underlying file is unchanged."""
    missing = {
        "format": "",
        "codec": "",
        "folder": path.parent.name,
        "sound": [],
        "range": "",
        "languages": [],
        "subtitles": False,
        "duration": 0,
        "offline": True,
    }

    def failure(reason):
        return {"info": {**missing, "issue": reason}}

    try:
        if not path.is_absolute():
            return failure("Path unavailable")
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            return failure("Path unavailable")
        with path.open("rb") as source:
            if not source.read(1):
                return failure("Empty file")
    except FileNotFoundError:
        return failure("Path unavailable")
    except PermissionError:
        return failure("Access denied")
    except OSError:
        return failure("Read error")
    signature = [
        metadata.st_dev,
        metadata.st_ino,
        metadata.st_size,
        metadata.st_mtime_ns,
    ]
    if (
        isinstance(previous, dict)
        and previous.get("signature") == signature
        and isinstance(previous.get("info"), dict)
    ):
        return previous
    try:
        info = probe(path)
        info.pop("markers", None)
    except FileNotFoundError:
        return failure("FFprobe missing")
    except subprocess.TimeoutExpired:
        return failure("Inspection timed out")
    except StopIteration:
        return failure("No video track")
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        return failure("Inspection failed")
    return {"signature": signature, "info": info}


class Inspection:
    def __init__(self):
        self.cancel = threading.Event()
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.cache = DB_PATH.parent / "desktop-files.json"
        self.state = {"running": False, "progress": 0, "total": 0, "catalog": {}}
        self.records = {}
        self.pool.submit(self.load)

    def load(self):
        try:
            records = json.loads(self.cache.read_text())
            if not isinstance(records, dict):
                return
            self.records = records
            with reader() as db:
                ids = dict(db.execute("SELECT id,file_path FROM movies"))
            self.state["catalog"] = {
                i: records[path]["info"] for i, path in ids.items() if path in records
            }
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def start(self):
        if not self.state["running"]:
            self.state.update(running=True, progress=0)
            self.pool.submit(self.run)

    def run(self):
        try:
            with reader() as db:
                movies = db.execute("SELECT id,file_path FROM movies").fetchall()
            self.state["total"] = len(movies)
            records = {}
            catalog = {}
            for mid, filename in movies:
                if self.cancel.is_set():
                    return
                record = inspect_file(Path(filename), self.records.get(filename))
                records[filename] = record
                catalog[mid] = record["info"]
                self.state["progress"] += 1
            self.records = records
            self.state["catalog"] = catalog
            temp = self.cache.with_suffix(".tmp")
            temp.write_text(json.dumps(records))
            temp.chmod(0o600)
            temp.replace(self.cache)
        finally:
            self.state["running"] = False

    def close(self):
        self.cancel.set()
        self.pool.shutdown(wait=False, cancel_futures=True)
