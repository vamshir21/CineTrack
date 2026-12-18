"""Conservative, bounded media analysis shared by the laptop and TV players."""

import json
import re
import struct
import subprocess
import threading
from collections import Counter, OrderedDict
from functools import lru_cache
from pathlib import Path

_ERRORS = (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError)
_LOCK = threading.Lock()
_JOBS = OrderedDict()
_STEP = 4096 / 3 / 11025  # Chromaprint uses 4096 samples and two-thirds overlap.


def _run(args, timeout):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=timeout)


def _stamp(path):
    stat = Path(path).stat()
    return str(path), stat.st_size, stat.st_mtime_ns


def chapter_name(title):
    label = re.sub(r"^(?:chapter\s*)?\d+\W*", "", title.strip().casefold())
    label = re.sub(r"[_\W]+", " ", label).strip()
    if label in {
        "intro",
        "opening",
        "opening credits",
        "main titles",
        "opening theme",
        "op",
        "title sequence",
    }:
        return "intro"
    if label in {
        "outro",
        "credits",
        "end credits",
        "closing credits",
        "ending",
        "ed",
        "ending theme",
        "end titles",
    }:
        return "credits"
    if label in {"previously on", "recap"}:
        return "recap"
    return None


def segment(label, start, end, source):
    return dict(
        label=label, start=round(start * 1000), end=round(end * 1000), source=source
    )


@lru_cache(maxsize=256)
def chapters(stamp):
    raw = _run(
        [
            "ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_chapters",
            "-show_entries",
            "format=duration",
            "-of",
            "json",
            stamp[0],
        ],
        6,
    )
    data = json.loads(raw)
    duration = float(data["format"].get("duration") or 0)
    result = []
    for chapter in data.get("chapters", []):
        name = chapter_name(chapter.get("tags", {}).get("title", ""))
        if not name:
            continue
        start = float(chapter["start_time"])
        end = min(duration, float(chapter["end_time"]))
        if 0 <= start < end and end - start < duration * 0.7:
            result.append(segment(name, start, end, "chapter"))
    return duration, result


@lru_cache(maxsize=32)
def fingerprint(stamp):
    raw = _run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-protocol_whitelist",
            "file",
            "-threads",
            "1",
            "-i",
            stamp[0],
            "-t",
            "300",
            "-map",
            "0:a:0",
            "-ac",
            "1",
            "-ar",
            "11025",
            "-fp_format",
            "raw",
            "-f",
            "chromaprint",
            "pipe:1",
        ],
        16,
    )
    return tuple(n for (n,) in struct.iter_unpack("<I", raw))


def match_intro(a, b):
    """Vote for time offsets then verify sustained, non-silent audio matches."""
    offsets = Counter()
    if min(len(set(a)), len(set(b))) < 60:
        return None
    for i in range(0, len(a), 8):
        if i and a[i] == a[i - 1]:
            continue
        for j, other in enumerate(b):
            if (a[i] ^ other).bit_count() <= 3:
                offsets[j - i] += 1
    best = None
    for offset, votes in offsets.most_common(5):
        if votes < 8:
            break
        first = last = None
        for i in range(max(0, -offset), min(len(a), len(b) - offset) + 1):
            if (
                i < len(a)
                and i + offset < len(b)
                and (a[i] ^ b[i + offset]).bit_count() <= 5
            ):
                if first is None:
                    first = i
                last = i
                continue
            if first is None or (i - last < 10 and i < len(a) and i + offset < len(b)):
                continue
            length = (last - first) * _STEP
            if (
                16 <= length <= 155
                and len(set(a[first:last])) >= 60
                and (not best or length > best[0])
            ):
                best = (length, first * _STEP, last * _STEP)
            first = last = None
    if best:
        return segment("intro", best[1], best[2], "audio")


def credit_frames(raw, start):
    """Find a sustained run of changing bright text-like rows on a dark background."""
    size = 96 * 54
    run = changes = 0
    best = None
    previous = None
    for index in range(len(raw) // size):
        frame = raw[index * size : (index + 1) * size]
        dark = sum(v < 43 for v in frame)
        bright = sum(v > 115 for v in frame)
        rows = sum(
            1
            for y in range(3, 51)
            if sum(v > 115 for v in frame[y * 96 : (y + 1) * 96]) >= 3
        )
        if dark > size * 0.80 and 25 <= bright <= size * 0.14 and rows >= 5:
            run += 1
            changes += int(frame != previous)
            if changes >= 4 and run >= 10 and (not best or run > best[0]):
                best = run, index
        else:
            run = changes = 0
        previous = frame
    if best:
        length, index = best
        return segment(
            "credits",
            start + 2 * (index + 1 - length),
            start + 2 * (index + 1),
            "video",
        )


def analyze(stamp, neighbor, duration, known, result):
    if neighbor and "intro" not in known:
        try:
            marker = match_intro(fingerprint(stamp), fingerprint(neighbor))
            if marker and marker["end"] < duration * 600:
                result.append(marker)
        except _ERRORS:
            pass
    if "credits" not in known:
        try:
            start = max(duration - 300, duration * 0.8)
            raw = _run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-nostdin",
                    "-protocol_whitelist",
                    "file",
                    "-threads",
                    "1",
                    "-skip_frame",
                    "nokey",
                    "-ss",
                    str(start),
                    "-i",
                    stamp[0],
                    "-map",
                    "0:V:0",
                    "-an",
                    "-vf",
                    "fps=1/2,scale=96:54,format=gray",
                    "-frames:v",
                    "151",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ],
                24,
            )
            marker = credit_frames(raw, start)
            if marker:
                marker["end"] = min(marker["end"], round(duration * 1000))
                result.append(marker)
        except _ERRORS:
            pass


def lookup(path, neighbor=None):
    try:
        stamp = _stamp(path)
        duration, labels = chapters(stamp)
    except _ERRORS:
        return {"segments": [], "pending": False}
    try:
        other = _stamp(neighbor) if neighbor else None
    except OSError:
        other = None
    known = {s["label"] for s in labels}
    if duration < 120 or ("credits" in known and ("intro" in known or not other)):
        return {"segments": labels, "pending": False}
    key = (stamp, other)
    with _LOCK:
        if key not in _JOBS:
            if sum(thread.is_alive() for thread, _ in _JOBS.values()) >= 2:
                return {"segments": labels, "pending": True}
            result = list(labels)
            thread = threading.Thread(
                target=analyze,
                args=(stamp, other, duration, known, result),
                daemon=True,
            )
            _JOBS[key] = (thread, result)
            thread.start()
            if len(_JOBS) > 256:
                _JOBS.popitem(last=False)
        thread, result = _JOBS[key]
        pending = thread.is_alive()
        return {"segments": list(result), "pending": pending}
