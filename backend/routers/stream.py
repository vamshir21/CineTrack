"""
In-Browser HTTP 206 Partial Content & Adaptive Transcoding Video Streaming Router.
Enables instant, hardware-accelerated playback on any LAN device (iPhone, Android, tablet, laptop, Smart TV)
as well as desktop browsers and PyQt6 WebEngineView.
Supports Direct Play (HTTP 206), fast H.264/AAC fMP4 remux/transcode, VP9/Opus WebM transcode,
real-time scrub-bar frame thumbnails, and offset-synced WebVTT subtitle extraction.
"""
import os
import re
import json
import mimetypes
import threading
from functools import lru_cache
from backend.services import segments, storyboards
import logging
import subprocess
from typing import Optional, List, Dict, Any
from pathlib import Path
from fastapi import APIRouter, Request, HTTPException, Depends, Header, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from datetime import datetime, timezone

from backend.database import get_db
from backend.models import Movie, Episode, WatchHistory, Profile
from backend.config import STREAM_CACHE_DIR
from backend.services.language_service import ISO_639_1_MAP, extract_media_languages

# Ensure static-ffmpeg is available in PATH
try:
    import static_ffmpeg
    static_ffmpeg.add_paths()
except Exception:
    pass

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/stream", tags=["stream"])

TEXT_SUBTITLE_CODECS = {
    "subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "vtt", "text", "utf8"
}


def _resolve_media_file(media_type: str, media_id: int, db: Session) -> Optional[str]:
    """Resolve file_path on disk for a movie or episode."""
    if media_type == "movie":
        movie = db.query(Movie).filter(Movie.id == media_id).first()
        return movie.file_path if movie else None
    if media_type == "episode":
        ep = db.query(Episode).filter(Episode.id == media_id).first()
        return ep.file_path if ep else None
    return None


def parse_range_header(range_header: str, file_size: int) -> tuple[int, int]:
    """Parse 'Range: bytes=start-end' header into (start, end) offsets."""
    if not range_header or not range_header.startswith("bytes="):
        return 0, file_size - 1

    range_val = range_header.replace("bytes=", "").strip()
    parts = range_val.split("-")
    start = int(parts[0]) if parts[0] else 0
    end = int(parts[1]) if len(parts) > 1 and parts[1] else file_size - 1

    if start >= file_size:
        start = file_size - 1
    if end >= file_size:
        end = file_size - 1
    if start > end:
        start = end

    return start, end


def stream_file_chunk(path: str, start: int, end: int, chunk_size: int = 1024 * 1024):
    """Yield file chunks from start to end (1MB chunks for smooth buffer)."""
    with open(path, "rb") as f:
        f.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            read_size = min(chunk_size, remaining)
            data = f.read(read_size)
            if not data:
                break
            remaining -= len(data)
            yield data


def get_video_response(file_path: str, request: Request):
    """Build HTTP 206 Partial Content or 200 OK StreamingResponse."""
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Media file not found on disk")

    file_size = os.path.getsize(file_path)
    range_header = request.headers.get("Range")

    mime_type, _ = mimetypes.guess_type(file_path)
    if not mime_type:
        ext = os.path.splitext(file_path)[1].lower()
        if ext == ".mkv":
            mime_type = "video/x-matroska"
        elif ext == ".mp4":
            mime_type = "video/mp4"
        elif ext == ".webm":
            mime_type = "video/webm"
        elif ext in [".avi", ".mov"]:
            mime_type = "video/quicktime" if ext == ".mov" else "video/x-msvideo"
        else:
            mime_type = "video/mp4"

    if range_header:
        start, end = parse_range_header(range_header, file_size)
        content_length = end - start + 1
        headers = {
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(content_length),
            "Content-Type": mime_type,
        }
        return StreamingResponse(
            stream_file_chunk(file_path, start, end),
            status_code=206,
            headers=headers,
        )
    else:
        headers = {
            "Accept-Ranges": "bytes",
            "Content-Length": str(file_size),
            "Content-Type": mime_type,
        }
        return StreamingResponse(
            stream_file_chunk(file_path, 0, file_size - 1),
            status_code=200,
            headers=headers,
        )


def probe_media_info(file_path: str) -> Dict[str, Any]:
    """Inspect video codec, resolution, duration, audio tracks, and subtitle tracks using ffprobe."""
    audio_tracks: List[Dict[str, Any]] = []
    subtitle_tracks: List[Dict[str, Any]] = []
    media_info: Dict[str, Any] = {
        "video_codec": None,
        "video_profile": None,
        "pix_fmt": None,
        "width": 0,
        "height": 0,
        "duration_seconds": 0.0,
        "container": os.path.splitext(file_path)[1].lstrip(".").lower() if file_path else "",
    }

    if not file_path or not os.path.isfile(file_path):
        return {
            "audio_tracks": audio_tracks,
            "subtitle_tracks": subtitle_tracks,
            "media_info": media_info,
        }

    try:
        cmd = [
            "ffprobe", "-v", "error",
            "-show_streams", "-show_format",
            "-of", "json", file_path,
        ]
        out = subprocess.check_output(cmd, timeout=5)
        data = json.loads(out)
        streams = data.get("streams", [])
        fmt = data.get("format", {})

        try:
            media_info["duration_seconds"] = float(fmt.get("duration") or 0.0)
        except (TypeError, ValueError):
            media_info["duration_seconds"] = 0.0

        # Detect fallback languages from filename
        filename_langs = extract_media_languages(file_path)

        a_idx = 0
        s_idx = 0
        got_primary_video = False
        for s in streams:
            ctype = s.get("codec_type")
            codec_name = (s.get("codec_name") or "").lower()
            tags = s.get("tags") or {}
            lang_code = (tags.get("language") or "").lower()
            channels = s.get("channels", 2)

            if ctype == "video" and not got_primary_video and codec_name not in ("png", "mjpeg", "webp"):
                got_primary_video = True
                media_info["video_codec"] = codec_name
                media_info["video_profile"] = s.get("profile")
                media_info["pix_fmt"] = s.get("pix_fmt")
                media_info["width"] = int(s.get("width") or 0)
                media_info["height"] = int(s.get("height") or 0)

            elif ctype == "audio":
                lang_name = ISO_639_1_MAP.get(lang_code)
                if not lang_name and a_idx < len(filename_langs):
                    lang_name = filename_langs[a_idx]
                elif not lang_name:
                    lang_name = f"Audio Track {a_idx + 1}"

                label = f"{lang_name} [Original]" if a_idx == 0 else lang_name
                if channels == 6:
                    label += " 5.1"
                elif channels == 8:
                    label += " 7.1"

                audio_tracks.append({
                    "id": str(a_idx),
                    "stream_index": s.get("index"),
                    "label": label,
                    "language": lang_code[:2] if lang_code else "en",
                    "codec": codec_name,
                    "channels": channels,
                    "default": a_idx == 0,
                })
                a_idx += 1

            elif ctype == "subtitle":
                lang_name = ISO_639_1_MAP.get(lang_code)
                if not lang_name:
                    lang_name = "English" if s_idx == 0 else f"Subtitle {s_idx + 1}"

                text_supported = codec_name in TEXT_SUBTITLE_CODECS
                label = f"{lang_name} [CC]" if s_idx == 0 else lang_name
                if not text_supported:
                    label += " (Image Sub)"

                subtitle_tracks.append({
                    "id": str(s_idx),
                    "stream_index": s.get("index"),
                    "label": label,
                    "language": lang_code[:2] if lang_code else "en",
                    "codec": codec_name,
                    "text_supported": text_supported,
                    "default": False,
                })
                s_idx += 1

    except Exception as e:
        logger.warning("ffprobe failed on %s: %s", file_path, e)

    # Fallback to filename detection if probe returned no audio
    if not audio_tracks:
        detected = extract_media_languages(file_path) if file_path else ["English"]
        for idx, lang in enumerate(detected):
            audio_tracks.append({
                "id": str(idx),
                "stream_index": idx,
                "label": f"{lang} [Original]" if idx == 0 else lang,
                "language": lang.lower()[:2],
                "codec": "aac",
                "channels": 2,
                "default": idx == 0,
            })

    return {
        "audio_tracks": audio_tracks,
        "subtitle_tracks": subtitle_tracks,
        "media_info": media_info,
    }


def probe_media_streams(file_path: str) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Backward-compatible wrapper returning (audio_tracks, subtitle_tracks)."""
    info = probe_media_info(file_path)
    return info["audio_tracks"], info["subtitle_tracks"]


def _stream_transcoded_pipe(cmd: List[str], media_type_hdr: str) -> StreamingResponse:
    """Launch FFmpeg stdout pipe with immediate unbuffered reads and clean teardown."""
    logger.info("Starting live stream pipeline: %s", " ".join(cmd))
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        bufsize=0,
    )

    def iter_ffmpeg():
        try:
            assert proc.stdout is not None
            fd = proc.stdout.fileno()
            while True:
                chunk = os.read(fd, 32768)
                if not chunk:
                    break
                yield chunk
        finally:
            try:
                if proc.poll() is None:
                    proc.kill()
                if proc.stdout:
                    proc.stdout.close()
                proc.wait(timeout=2)
            except Exception:
                pass

    return StreamingResponse(
        iter_ffmpeg(),
        media_type=media_type_hdr,
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Accept-Ranges": "none",
        },
    )


def build_transcode_stream(
    file_path: str,
    fmt: str,
    audio: int,
    start: float,
    quality: str,
    normalize: bool = False,
    surround: bool = False,
) -> StreamingResponse:
    """
    Build real-time FFmpeg transcode/remux stream:
    - fmt='mp4': Fragmented MP4 (copies H.264 if possible, or ultrafast x264 + stereo AAC)
    - fmt='webm': VP9 + Opus (compatible with PyQt6 WebEngineView and all browsers)
    """
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Media file not found on disk")

    probed = probe_media_info(file_path)
    info = probed["media_info"]
    vcodec = (info.get("video_codec") or "").lower()
    pix_fmt = (info.get("pix_fmt") or "").lower()

    target_height: Optional[int] = None
    if quality == "1080p":
        target_height = 1080
    elif quality == "720p":
        target_height = 720
    elif quality == "480p":
        target_height = 480

    cmd: List[str] = ["ffmpeg", "-hide_banner", "-loglevel", "error"]
    if start > 0.5:
        cmd.extend(["-ss", f"{start:.3f}"])

    cmd.extend([
        "-i", file_path,
        "-map", "0:V:0",
        "-map", f"0:a:{audio}?",
    ])

    if fmt == "webm":
        # Default max 720p on WebM with fast keyframe/cluster flushing (>2x real-time)
        webm_height = target_height if target_height is not None else 720
        bitrate = "1000k" if webm_height <= 480 else ("1800k" if webm_height <= 720 else "3200k")
        cmd.extend([
            "-vf", f"scale=-2:min({webm_height}\\,ih)",
            "-c:v", "libvpx-vp9",
            "-deadline", "realtime",
            "-cpu-used", "8",
            "-row-mt", "1",
            "-tile-columns", "2",
            "-g", "48",
            "-keyint_min", "48",
            "-lag-in-frames", "0",
            "-threads", "0",
            "-b:v", bitrate,
            "-c:a", "libopus",
            "-ac", "2",
            "-b:a", "128k",
            "-sn",
            "-cluster_time_limit", "800",
            "-flush_packets", "1",
            "-f", "webm",
            "pipe:1",
        ])
        return _stream_transcoded_pipe(cmd, "video/webm")

    # Fragmented MP4 (H.264 + AAC)
    can_copy_h264 = (
        vcodec == "h264"
        and pix_fmt in ("", "yuv420p", "yuvj420p")
        and quality in ("auto", "original")
    )

    # Original is strict, including when only the audio needs processing.
    if quality == "original" or can_copy_h264:
        cmd.extend(["-c:v", "copy"])
        if vcodec == "hevc":
            cmd.extend(["-tag:v", "hvc1"])
    else:
        if target_height is not None:
            cmd.extend(["-vf", f"scale=-2:min({target_height}\\,ih)"])
        crf = "25" if quality == "480p" else ("23" if quality == "720p" else "22")
        cmd.extend([
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-tune", "zerolatency",
            "-crf", crf,
            "-pix_fmt", "yuv420p",
            "-g", "48",
            "-keyint_min", "48",
            "-sc_threshold", "0",
            "-threads", "0",
        ])

    tracks = probed["audio_tracks"]
    multichannel = surround and 0 <= audio < len(tracks) and (tracks[audio].get("channels") or 2) >= 6
    if normalize:
        cmd.extend(["-af", "dynaudnorm=f=150:g=7:p=0.9:m=5"])
    cmd.extend([
        "-c:a", "aac",
        "-ac", "6" if multichannel else "2",
        "-b:a", "448k" if multichannel else "192k",
        "-sn",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof",
        "-frag_duration", "1000000",
        "-flush_packets", "1",
        "-f", "mp4",
        "pipe:1",
    ])
    return _stream_transcoded_pipe(cmd, "video/mp4")


def get_or_create_audio_remux(file_path: str, media_type: str, media_id: int, audio_index: int) -> str:
    """
    Remux video with selected audio track using ffmpeg stream-copy.
    """
    STREAM_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = STREAM_CACHE_DIR / f"{media_type}_{media_id}_a{audio_index}.mkv"

    if cache_file.exists() and os.path.getsize(cache_file) > 1024 * 1024:
        return str(cache_file)

    temp_file = STREAM_CACHE_DIR / f"temp_{media_type}_{media_id}_a{audio_index}.mkv"
    try:
        cmd = [
            "ffmpeg", "-y", "-i", file_path,
            "-map", "0:v:0",
            "-map", f"0:a:{audio_index}",
            "-c", "copy",
            str(temp_file),
        ]
        logger.info("Starting audio remux: %s", " ".join(cmd))
        subprocess.check_call(cmd, timeout=30, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.replace(temp_file, cache_file)
        return str(cache_file)
    except Exception as e:
        logger.error("Audio remux failed: %s", e)
        if temp_file.exists():
            temp_file.unlink()
        return file_path


def _parse_vtt_time(ts: str) -> float:
    parts = ts.strip().replace(",", ".").split(":")
    if len(parts) == 3:
        h, m, s = parts
        return int(h) * 3600 + int(m) * 60 + float(s)
    if len(parts) == 2:
        m, s = parts
        return int(m) * 60 + float(s)
    return float(parts[0])


def _format_vtt_time(seconds: float) -> str:
    seconds = max(0.0, seconds)
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = seconds % 60
    return f"{h:02d}:{m:02d}:{s:06.3f}"


def _shift_vtt_timestamps(vtt_text: str, offset_seconds: float) -> str:
    """Shift WebVTT cue timestamps backward by offset_seconds when streaming from a seek start."""
    if offset_seconds <= 0.1:
        return vtt_text

    cue_re = re.compile(r"^((?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})(.*)$")
    lines = vtt_text.splitlines()
    out_lines: List[str] = []
    i = 0
    while i < len(lines):
        m = cue_re.match(lines[i])
        if m:
            start_s = _parse_vtt_time(m.group(1)) - offset_seconds
            end_s = _parse_vtt_time(m.group(2)) - offset_seconds
            rest = m.group(3) or ""
            # Collect cue payload lines
            payload: List[str] = []
            j = i + 1
            while j < len(lines) and lines[j].strip() != "":
                payload.append(lines[j])
                j += 1
            if end_s > 0.0:
                out_lines.append(f"{_format_vtt_time(max(0.0, start_s))} --> {_format_vtt_time(end_s)}{rest}")
                out_lines.extend(payload)
                out_lines.append("")
            i = j + 1
            continue
        out_lines.append(lines[i])
        i += 1
    return "\n".join(out_lines)


def get_or_create_subtitle_vtt(
    file_path: str,
    media_type: str,
    media_id: int,
    subtitle_index: int,
    offset: float = 0.0,
) -> str:
    """Extract subtitle stream to WebVTT on demand, cache it, and optionally shift by offset."""
    STREAM_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = STREAM_CACHE_DIR / f"{media_type}_{media_id}_s{subtitle_index}.vtt"

    vtt_text = ""
    if cache_file.exists() and os.path.getsize(cache_file) > 0:
        vtt_text = cache_file.read_text(encoding="utf-8", errors="ignore")
    else:
        try:
            cmd = [
                "ffmpeg", "-y", "-i", file_path,
                "-map", f"0:s:{subtitle_index}",
                "-f", "webvtt",
                "pipe:1",
            ]
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            vtt_bytes, _ = proc.communicate(timeout=15)
            candidate = vtt_bytes.decode("utf-8", errors="ignore")

            if candidate.startswith("WEBVTT"):
                cache_file.write_text(candidate, encoding="utf-8")
                vtt_text = candidate
        except Exception as e:
            logger.warning("Subtitle extraction failed for track %s on %s: %s", subtitle_index, file_path, e)

    if not vtt_text:
        return "WEBVTT\n\nNOTE Subtitle stream not available as text (may be image-based PGS/VobSub)\n"

    if offset > 0.1:
        return _shift_vtt_timestamps(vtt_text, offset)
    return vtt_text


@router.get("/movie/{movie_id}")
def stream_movie(
    movie_id: int,
    request: Request,
    audio: int = Query(0, description="Audio track index"),
    format: str = Query("direct", description="Stream mode: direct, mp4, or webm"),
    start: float = Query(0.0, ge=0.0, description="Seek offset in seconds for transcoded streams"),
    quality: str = Query("auto", description="Quality: auto, original, 1080p, 720p, 480p"),
    normalize: bool = False,
    surround: bool = False,
    db: Session = Depends(get_db),
):
    """Stream a movie file to HTML5 <video> (HTTP 206 direct play or live adaptive transcode)."""
    movie = db.query(Movie).filter(Movie.id == movie_id).first()
    if not movie or not movie.file_path:
        raise HTTPException(status_code=404, detail="Movie not found")

    if format in ("mp4", "webm"):
        return build_transcode_stream(movie.file_path, format, audio, start, quality, normalize, surround)

    file_to_stream = movie.file_path
    if audio > 0:
        file_to_stream = get_or_create_audio_remux(movie.file_path, "movie", movie_id, audio)

    return get_video_response(file_to_stream, request)


@router.get("/episode/{episode_id}")
def stream_episode(
    episode_id: int,
    request: Request,
    audio: int = Query(0, description="Audio track index"),
    format: str = Query("direct", description="Stream mode: direct, mp4, or webm"),
    start: float = Query(0.0, ge=0.0, description="Seek offset in seconds for transcoded streams"),
    quality: str = Query("auto", description="Quality: auto, original, 1080p, 720p, 480p"),
    normalize: bool = False,
    surround: bool = False,
    db: Session = Depends(get_db),
):
    """Stream an episode file to HTML5 <video> (HTTP 206 direct play or live adaptive transcode)."""
    ep = db.query(Episode).filter(Episode.id == episode_id).first()
    if not ep or not ep.file_path:
        raise HTTPException(status_code=404, detail="Episode not found")

    if format in ("mp4", "webm"):
        return build_transcode_stream(ep.file_path, format, audio, start, quality, normalize, surround)

    file_to_stream = ep.file_path
    if audio > 0:
        file_to_stream = get_or_create_audio_remux(ep.file_path, "episode", episode_id, audio)

    return get_video_response(file_to_stream, request)


class PrepareAudioPayload(BaseModel):
    audio_track: int


@router.post("/prepare-audio/{media_type}/{media_id}")
def prepare_audio_track(
    media_type: str,
    media_id: int,
    payload: PrepareAudioPayload,
    db: Session = Depends(get_db),
):
    """Prepare audio track remux ahead of switching video source in direct mode."""
    if payload.audio_track == 0:
        return {"status": "ready"}

    file_path = _resolve_media_file(media_type, media_id, db)
    if not file_path or not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Media file not found")

    remux_path = get_or_create_audio_remux(file_path, media_type, media_id, payload.audio_track)
    return {"status": "ready", "path": remux_path}


@router.get("/subtitles/{media_type}/{media_id}")
def get_media_subtitles(
    media_type: str,
    media_id: int,
    track: int = Query(0, description="Subtitle track index"),
    offset: float = Query(0.0, ge=0.0, description="Time offset in seconds for transcoded streams"),
    db: Session = Depends(get_db),
):
    """Return WebVTT subtitle track for HTML5 <track> element."""
    file_path = _resolve_media_file(media_type, media_id, db)
    if not file_path or not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Media file not found")

    vtt_content = get_or_create_subtitle_vtt(file_path, media_type, media_id, track, offset=offset)
    return Response(
        content=vtt_content,
        media_type="text/vtt",
        headers={"Content-Type": "text/vtt; charset=utf-8", "Access-Control-Allow-Origin": "*"},
    )


@router.get("/segments/{media_type}/{media_id}")
def playback_segments(media_type: str, media_id: int, db: Session = Depends(get_db)):
    path = _resolve_media_file(media_type, media_id, db)
    if not path:
        raise HTTPException(404, "Media not found")
    other = None
    if media_type == "episode":
        ep = db.get(Episode, media_id)
        siblings = db.query(Episode).filter(
            Episode.series_id == ep.series_id, Episode.season_number == ep.season_number,
            Episode.id != ep.id, Episode.file_path != path,
        ).order_by(Episode.episode_number).all()
        other = next((s.file_path for s in siblings if s.file_path and os.path.isfile(s.file_path)), None)
    return segments.lookup(path, other)


@router.get("/storyboard/{media_type}/{media_id}")
def get_storyboard(media_type: str, media_id: int, db: Session = Depends(get_db)):
    path = _resolve_media_file(media_type, media_id, db)
    if not path:
        raise HTTPException(404, "Media file not found")
    db.close()  # Release the connection before scanning a long video.
    try:
        sheet = storyboards.sheet(path)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        raise HTTPException(404, "Seek sheet unavailable")
    if sheet is None:
        return Response(status_code=202, headers={"Retry-After": "3"})
    return Response(content=sheet, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


_preview_slots = threading.BoundedSemaphore(2)


@lru_cache(maxsize=128)
def _thumbnail(path, revision, bucket):
    with _preview_slots:
        return subprocess.check_output([
            "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
            "-threads", "1", "-ss", str(bucket), "-i", path, "-map", "0:V:0",
            "-frames:v", "1", "-vf", "scale=320:180:force_original_aspect_ratio=decrease",
            "-q:v", "5", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
        ], timeout=6, stderr=subprocess.DEVNULL)


@router.get("/thumbnail/{media_type}/{media_id}")
def get_scrub_thumbnail(
    media_type: str, media_id: int, t: float = Query(0.0, ge=0.0, le=604800),
    db: Session = Depends(get_db),
):
    path = _resolve_media_file(media_type, media_id, db)
    if not path or not os.path.isfile(path):
        raise HTTPException(404, "Media file not found")
    try:
        image = _thumbnail(path, os.stat(path).st_mtime_ns, int(t // 2) * 2)
        if image:
            return Response(content=image, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=60"})
    except (OSError, subprocess.SubprocessError) as error:
        logger.debug("Preview unavailable: %s", error)
    raise HTTPException(404, "Preview frame unavailable")


@router.get("/tracks/{media_type}/{media_id}")
def get_media_tracks(media_type: str, media_id: int, db: Session = Depends(get_db)):
    """Return available audio/subtitle tracks and codec metadata for adaptive streaming."""
    file_path = _resolve_media_file(media_type, media_id, db)

    if not file_path or not os.path.isfile(file_path):
        return {
            "audio_tracks": [{"id": "0", "label": "Default Audio", "language": "en", "codec": "aac", "channels": 2, "default": True}],
            "subtitle_tracks": [{"id": "off", "label": "Off", "language": "off", "default": True}],
            "media_info": {
                "video_codec": None,
                "video_profile": None,
                "pix_fmt": None,
                "width": 0,
                "height": 0,
                "duration_seconds": 0.0,
                "container": "",
            },
        }

    probed = probe_media_info(file_path)

    # Subtitle choices always include "Off"
    subtitle_tracks = [{"id": "off", "label": "Off", "language": "off", "default": True}]
    subtitle_tracks.extend(probed["subtitle_tracks"])

    return {
        "audio_tracks": probed["audio_tracks"],
        "subtitle_tracks": subtitle_tracks,
        "media_info": probed["media_info"],
    }


class StreamProgressPayload(BaseModel):
    media_type: str  # 'movie' or 'episode'
    media_id: int
    position_seconds: float
    duration_seconds: float
    completed: bool = False


@router.post("/progress")
def update_stream_progress(
    payload: StreamProgressPayload,
    x_profile_id: Optional[int] = Header(None, alias="X-Profile-ID"),
    db: Session = Depends(get_db),
):
    """
    Update watch progress for in-browser HTML5 player.
    Scoped directly to the active profile!
    """
    profile_id = x_profile_id
    if not profile_id:
        p = db.query(Profile).filter(Profile.is_admin == True).order_by(Profile.id.asc()).first()
        profile_id = p.id if p else 1

    progress = db.query(WatchHistory).filter(
        WatchHistory.profile_id == profile_id,
        WatchHistory.media_type == payload.media_type,
        WatchHistory.media_id == payload.media_id,
    ).first()

    now = datetime.now(timezone.utc)
    completed = payload.completed or (
        payload.duration_seconds > 0
        and (payload.position_seconds / payload.duration_seconds) >= 0.92
    )

    if progress:
        progress.position_seconds = payload.position_seconds
        progress.duration_seconds = payload.duration_seconds
        progress.watched_at = now
        progress.completed = completed
    else:
        progress = WatchHistory(
            profile_id=profile_id,
            media_type=payload.media_type,
            media_id=payload.media_id,
            position_seconds=payload.position_seconds,
            duration_seconds=payload.duration_seconds,
            watched_at=now,
            completed=completed,
        )
        db.add(progress)

    db.commit()
    return {"status": "ok", "profile_id": profile_id, "completed": completed}
