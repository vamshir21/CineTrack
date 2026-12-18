"""Shared seek sheets with 16 columns of 160 × 90 frames and up to 24 rows."""

import hashlib
import math
import os
import subprocess
import tempfile
import threading

from backend.config import STREAM_CACHE_DIR
from backend.services import segments

_slot = threading.Lock()
_LIMIT = 128


def sheet(path):
    stamp = segments._stamp(path)
    key = hashlib.sha256(repr(stamp).encode()).hexdigest()
    root = STREAM_CACHE_DIR / "storyboards-v1"
    cached = root / (key + ".jpg")
    if cached.is_file():
        os.utime(cached, None)
        return cached.read_bytes()
    if not _slot.acquire(blocking=False):
        return None
    try:
        duration, _ = segments.chapters(stamp)
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("Invalid duration")
        # Decode only keyframes, then repeat the last sample through the final cell.
        rows = min(24, max(3, math.ceil(duration / 160)))
        count = 16 * rows
        filters = (
            "scale=160:90:force_original_aspect_ratio=decrease,"
            "pad=160:90:(ow-iw)/2:(oh-ih)/2,setsar=1,"
            f"fps={count}/{duration:.6f}:start_time=0:round=up:eof_action=pass,"
            f"tpad=stop_mode=clone:stop={count},tile=16x{rows}"
        )
        data = subprocess.check_output(
            [
                "nice",
                "-n",
                "15",
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-threads",
                "1",
                "-skip_frame",
                "nokey",
                "-i",
                str(path),
                "-map",
                "0:V:0",
                "-an",
                "-filter_threads",
                "1",
                "-vf",
                filters,
                "-frames:v",
                "1",
                "-threads",
                "1",
                "-q:v",
                "4",
                "-c:v",
                "mjpeg",
                "-f",
                "image2pipe",
                "pipe:1",
            ],
            stderr=subprocess.DEVNULL,
            timeout=55,
        )
        if not data or segments._stamp(path) != stamp:
            raise ValueError("No current frames")
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.NamedTemporaryFile(dir=root, delete=False) as tmp:
            tmp.write(data)
        os.replace(tmp.name, cached)
        for old in sorted(
            root.glob("*.jpg"), key=lambda p: p.stat().st_mtime, reverse=True
        )[_LIMIT:]:
            old.unlink(missing_ok=True)
        return data
    finally:
        _slot.release()
