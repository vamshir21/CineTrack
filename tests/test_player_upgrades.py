"""Exercise both clients' shared analysis and the actual TV audio pipeline."""

import random
import subprocess
import tempfile
import unittest
import wave
from array import array
from math import pi, sin
from pathlib import Path
from unittest.mock import patch

from backend.services import segments, storyboards
from backend.routers import stream


class PlayerTests(unittest.TestCase):
    def test_chapter_names(self):
        self.assertEqual(segments.chapter_name("Chapter 02 - Opening Theme"), "intro")
        self.assertEqual(segments.chapter_name("ED"), "credits")
        self.assertIsNone(segments.chapter_name("The opening night"))

    def test_credit_roll(self):
        frames = []
        for i in range(12):
            frame = bytearray(96 * 54)
            for row in range(5 + i, 25 + i, 2):
                frame[row * 96 + 42 : row * 96 + 54] = bytes([220]) * 12
            frames.append(frame)
        blank = bytes(96 * 54)
        result = segments.credit_frames(blank + b"".join(frames) + blank * 4, 300)
        self.assertEqual((result["start"], result["end"]), (302000, 326000))
        self.assertIsNone(segments.credit_frames(frames[0] * 20, 300))
        self.assertIsNone(segments.credit_frames(blank * 20, 300))

    def test_end_credit_video(self):
        # A short scene follows the titles. The skip must leave it intact.
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "ending.mkv")
            blank = bytes(96 * 54)
            frames = []
            for i in range(24):
                frame = bytearray(blank)
                for y in range(4, 48, 4):
                    offset = (y + i % 4) * 96 + 39
                    frame[offset : offset + 15] = bytes([215]) * 15
                frames.append(frame)
            subprocess.run(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "rawvideo",
                    "-pixel_format",
                    "gray",
                    "-video_size",
                    "96x54",
                    "-framerate",
                    "1",
                    "-i",
                    "pipe:0",
                    "-c:v",
                    "libx264",
                    "-g",
                    "1",
                    path,
                ],
                input=blank * 152 + b"".join(frames) + blank * 4,
                check=True,
                timeout=12,
            )
            stamp = segments._stamp(path)
            duration, labels = segments.chapters(stamp)
            results = list(labels)
            segments.analyze(stamp, None, duration, set(), results)
            self.assertEqual(
                results,
                [dict(label="credits", source="video", start=152000, end=176000)],
            )

    def test_common_theme(self):
        if b"chromaprint" not in subprocess.check_output(
            ["ffmpeg", "-hide_banner", "-muxers"]
        ):
            self.skipTest("FFmpeg built without Chromaprint")

        def music(seed):
            rng = random.Random(seed)
            result = array("h")
            for _ in range(160):
                f = rng.uniform(170, 1150)
                result.extend(
                    int(16000 * sin(2 * pi * f * i / 11025)) for i in range(2205)
                )
            return result

        with tempfile.TemporaryDirectory() as folder:

            def encode(name, data):
                path = str(Path(folder) / name)
                with wave.open(path, "wb") as audio:
                    audio.setparams((1, 2, 11025, 0, "NONE", ""))
                    audio.writeframes(data.tobytes())
                return segments.fingerprint(segments._stamp(path))

            theme = music(7)
            a = encode("first.wav", music(1)[:65536] + theme + music(2))
            b = encode("second.wav", music(3)[:131072] + theme + music(4))
            result = segments.match_intro(a, b)
            self.assertAlmostEqual(result["start"], 6000, delta=2500)
            self.assertAlmostEqual(result["end"], 38000, delta=2500)
            self.assertIsNone(
                segments.match_intro(a, encode("different.wav", music(99)))
            )
            self.assertIsNone(segments.match_intro([0] * 400, [0] * 400))

    def test_original_10bit_video_survives_audio_mix(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "sample.mkv")
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=160x90:rate=8",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440",
                    "-t",
                    "3",
                    "-c:v",
                    "libx265",
                    "-preset",
                    "ultrafast",
                    "-x265-params",
                    "pools=1:log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
                    "-pix_fmt",
                    "yuv420p10le",
                    "-color_trc",
                    "smpte2084",
                    "-c:a",
                    "aac",
                    path,
                ],
                timeout=15,
            )
            self.assertIn(
                b"smpte2084",
                subprocess.check_output(
                    [
                        "ffprobe",
                        "-v",
                        "error",
                        "-show_entries",
                        "stream=color_transfer",
                        path,
                    ]
                ),
            )

            def encode(cmd, mime):
                self.assertEqual(cmd[cmd.index("-c:v") + 1], "copy")
                return subprocess.check_output(cmd, timeout=15)

            with patch.object(stream, "_stream_transcoded_pipe", encode):
                data = stream.build_transcode_stream(
                    path, "mp4", 0, 0, "original", True, False
                )

            def digest(src, data=None):
                return subprocess.check_output(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-i",
                        src,
                        "-map",
                        "0:v:0",
                        "-f",
                        "hash",
                        "-",
                    ],
                    input=data,
                    timeout=10,
                )

            self.assertEqual(digest(path), digest("pipe:0", data))
            desc = subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=codec_name,pix_fmt,color_transfer",
                    "-of",
                    "csv=p=0",
                    "pipe:0",
                ],
                input=data,
            )
            self.assertIn(b"hevc,yuv420p10le,smpte2084", desc)

    def test_two_hour_storyboard(self):
        # One frame every ten seconds keeps this two-hour fixture inexpensive.
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(storyboards, "STREAM_CACHE_DIR", Path(folder)),
        ):
            path = Path(folder) / "feature.mkv"
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=160x90:rate=1/10",
                    "-t",
                    "7200",
                    "-g",
                    "1",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    str(path),
                ],
                timeout=20,
            )
            data = storyboards.sheet(path)
            raw = subprocess.check_output(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    "pipe:0",
                    "-pix_fmt",
                    "gray",
                    "-f",
                    "rawvideo",
                    "-",
                ],
                input=data,
            )
            self.assertEqual(len(raw), 2560 * 2160)
            self.assertGreater(max(raw[-160:]), 100)

    def test_storyboard_reuse_and_invalidation(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(storyboards, "STREAM_CACHE_DIR", Path(folder)),
        ):
            path = Path(folder) / "preview.mkv"
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=160x90:rate=2",
                    "-t",
                    "48",
                    "-g",
                    "2",
                    "-c:v",
                    "libx264",
                    str(path),
                ]
            )
            data = storyboards.sheet(path)
            raw = subprocess.check_output(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    "pipe:0",
                    "-pix_fmt",
                    "gray",
                    "-f",
                    "rawvideo",
                    "-",
                ],
                input=data,
            )
            self.assertEqual(len(raw), 2560 * 270)
            # The last cell must have a distinct frame, not padding.
            self.assertNotEqual(raw[:160], raw[-160:])
            self.assertGreater(max(raw[-160:]), 100)
            with patch.object(
                storyboards.subprocess,
                "check_output",
                side_effect=AssertionError("cache miss"),
            ):
                self.assertEqual(storyboards.sheet(path), data)
            newer = path.stat().st_mtime + 2
            import os

            os.utime(path, (newer, newer))
            self.assertTrue(storyboards.sheet(path))
            self.assertEqual(len(list(Path(folder).rglob("*.jpg"))), 2)

    def test_preview_and_normalized_mix(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "sample.mp4")
            subprocess.check_call(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=size=160x90:rate=8",
                    "-f",
                    "lavfi",
                    "-i",
                    "anullsrc=channel_layout=5.1:sample_rate=48000",
                    "-t",
                    "3",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    path,
                ]
            )
            self.assertTrue(stream._thumbnail(path, 0, 2).startswith(b"\xff\xd8"))

            def encode(cmd, mime):
                self.assertIn("dynaudnorm", " ".join(cmd))
                return subprocess.check_output(cmd, timeout=15)

            with patch.object(stream, "_stream_transcoded_pipe", encode):
                for surround, count in [(True, 6), (False, 2)]:
                    data = stream.build_transcode_stream(
                        path, "mp4", 0, 0, "auto", True, surround
                    )
                    channels = subprocess.check_output(
                        [
                            "ffprobe",
                            "-v",
                            "error",
                            "-select_streams",
                            "a:0",
                            "-show_entries",
                            "stream=channels",
                            "-of",
                            "csv=p=0",
                            "pipe:0",
                        ],
                        input=data,
                    )
                    self.assertEqual(int(channels), count)
