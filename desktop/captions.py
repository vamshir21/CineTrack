"""Adjustable text captions. Leave bitmap subtitles and failed conversions with VLC."""

import html
import re
import subprocess
from bisect import bisect_right

from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtWidgets import QLabel, QGraphicsDropShadowEffect


def parse_srt(text):
    def timestamp(token):
        hours, minutes, seconds, millis = map(int, re.split("[:,.]", token))
        return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis

    cues = []
    for block in re.split(r"\n\s*\n", text.replace("\r", "").strip()):
        match = re.search(
            r"(\d+:\d\d:\d\d[.,]\d{3}) --> (\d+:\d\d:\d\d[.,]\d{3}).*\n", block
        )
        if match:
            cue = html.unescape(
                re.sub(r"<[^>]+>|\{\\[^}]*\}", "", block[match.end() :])
            ).strip()
            if cue:
                cues.append((timestamp(match[1]), timestamp(match[2]), cue))
    return sorted(cues)


def extract(path, index):
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-i",
            path,
            "-map",
            f"0:s:{index}",
            "-c:s",
            "srt",
            "-f",
            "srt",
            "pipe:1",
        ],
        stderr=subprocess.DEVNULL,
        timeout=12,
    )
    return parse_srt(raw.decode("utf-8-sig", errors="replace"))


class Captions:
    def __init__(self, cinema):
        self.cinema = cinema
        self.label = QLabel(cinema)
        self.label.setTextFormat(Qt.TextFormat.PlainText)
        self.label.setWordWrap(True)
        self.label.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        self.label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        shadow = QGraphicsDropShadowEffect(self.label)
        shadow.setOffset(1, 2)
        shadow.setColor(Qt.GlobalColor.black)
        shadow.setBlurRadius(4)
        self.label.setGraphicsEffect(shadow)
        self.timer = QTimer(cinema)
        self.timer.timeout.connect(self.paint)
        self.loading = None
        self.reset()

    def reset(self):
        self.timer.stop()
        if self.loading:
            self.loading.cancel()
        self.loading = None
        self.track = None
        self.delay = 0
        self.label.hide()
        self.cues = []
        self.layout = None

    def activate(self, number, external=None):
        if self.track == number:
            return
        self.reset()
        tracks = [i for i, _ in self.cinema.tracks("sub") if i >= 0]
        if number not in tracks:
            return
        self.track = number
        self.loading = self.cinema.inspect.submit(
            extract,
            external or self.cinema.item["file_path"],
            0 if external else tracks.index(number),
        )
        self.timer.start(80)

    def paint(self):
        player = self.cinema.player
        if not player:
            return
        if self.loading:
            if not self.loading.done():
                return
            try:
                self.cues = self.loading.result()
            except (OSError, subprocess.SubprocessError, ValueError):
                self.cues = []
            self.loading = None
            if not self.cues or player.video_get_spu() != self.track:
                self.reset()
                self.cinema.status.setText("Using original subtitles")
                return
            self.starts = [c[0] for c in self.cues]
            self.delay = player.video_get_spu_delay()
            if player.video_set_spu(-1) != 0:
                self.reset()
                return
        if not self.cues:
            return
        t = player.get_time() - self.delay // 1000
        end = bisect_right(self.starts, t)
        text = "\n".join(c[2] for c in self.cues[max(0, end - 5) : end] if t < c[1])
        if not text:
            self.label.hide()
            return
        c = self.cinema
        size, colour, bg, margin = c.caption_style
        font = max(14, round(c.height() * 0.64 / size))
        bottom = max(
            margin, c.height() - c.timeline.y() + 10 if c.timeline.isVisible() else 24
        )
        layout = (text, c.width(), c.height(), font, colour, bg, bottom)
        if self.layout != layout:
            self.layout = layout
            self.label.setStyleSheet(
                f"background:rgba(0,0,0,{bg});color:#{colour:06x};font-size:{font}px;font-weight:600;padding:4px 10px"
            )
            self.label.setText(text)
            self.label.setFixedWidth(int(c.width() * 0.84))
            self.label.setFixedHeight(
                min(c.height() // 2, self.label.heightForWidth(self.label.width()) + 8)
            )
            self.label.move(
                (c.width() - self.label.width()) // 2,
                max(0, c.height() - bottom - self.label.height()),
            )
        self.label.show()
