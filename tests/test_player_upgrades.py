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

from backend.services import segments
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
