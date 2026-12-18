"""Episode end card. The countdown follows playback and never seeks over a later scene."""

import math
import time
from pathlib import Path

from PyQt6.QtCore import Qt, QUrl, QPropertyAnimation
from PyQt6.QtGui import QPixmap
from PyQt6.QtNetwork import QNetworkRequest
from PyQt6.QtWidgets import (
    QApplication,
    QWidget,
    QLabel,
    QProgressBar,
    QVBoxLayout,
    QHBoxLayout,
    QPushButton,
)

from .library import reader


class UpNext(QWidget):
    def __init__(self, cinema):
        super().__init__(cinema)
        self.cinema = cinema
        self.reply = None
        self.setObjectName("upNext")
        self.setAttribute(Qt.WidgetAttribute.WA_StyledBackground)
        self.setStyleSheet("""
            #upNext {background:rgba(15,16,22,246); border:1px solid #494953; border-radius:16px}
            QLabel#heading {color:#ff6079; font-weight:800; font-size:12px}
            QLabel#series {font-weight:700; font-size:17px}
            QLabel#episode {color:#d0d1d9}
            QProgressBar {background:#383944; border:none; border-radius:2px}
            QProgressBar::chunk {background:#fa2348; border-radius:2px}
            QPushButton {background:#353640; border-radius:9px; padding:9px 15px}
            QPushButton:checked {background:white; color:#101116}
            QPushButton:hover {background:#c80932; color:white}
        """)
        self.setFixedWidth(412)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(16, 16, 16, 16)
        layout.setSpacing(12)
        row = QHBoxLayout()
        layout.addLayout(row)
        self.art = QLabel("▶")
        self.art.setFixedSize(120, 68)
        self.art.setAlignment(Qt.AlignmentFlag.AlignCenter)
        row.addWidget(self.art)
        text = QVBoxLayout()
        row.addLayout(text, 1)
        self.heading = QLabel()
        self.series = QLabel()
        self.episode = QLabel()
        for label, name in (
            (self.heading, "heading"),
            (self.series, "series"),
            (self.episode, "episode"),
        ):
            label.setTextFormat(Qt.TextFormat.PlainText)
            label.setObjectName(name)
            text.addWidget(label)
        self.bar = QProgressBar()
        self.bar.setRange(0, 1000)
        self.bar.setTextVisible(False)
        self.bar.setFixedHeight(4)
        self.animation = QPropertyAnimation(self.bar, b"value", self)
        self.animation.setDuration(220)
        layout.addWidget(self.bar)
        actions = QHBoxLayout()
        layout.addLayout(actions)
        self.play = QPushButton("Play Now")
        self.watch = QPushButton("Watch Credits")
        for button in (self.play, self.watch):
            button.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            button.setCheckable(True)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            actions.addWidget(button)
        self.play.clicked.connect(self.advance)
        self.watch.clicked.connect(self.dismiss)
        self.reset()

    def reset(self):
        self.hide()
        self.animation.stop()
        self.next_item = None
        self.dismissed = False
        self.window = None
        self.art.setText("▶")
        if self.reply:
            reply, self.reply = self.reply, None
            reply.abort()

    def prepare(self, item):
        self.next_item = item
        with reader() as db:
            series = db.execute(
                "SELECT title FROM tv_series WHERE id=?", (item["series_id"],)
            ).fetchone()
        title = item["title"] or f"Episode {item['episode_number']}"
        line = f"S{item['season_number']:02} E{item['episode_number']:02}  ·  {title}"
        for label, value in (
            (self.series, series[0] if series else "Next episode"),
            (self.episode, line),
        ):
            label.setText(
                label.fontMetrics().elidedText(value, Qt.TextElideMode.ElideRight, 236)
            )
            label.setToolTip(value)
        c = self.cinema
        url = f"{c.shell.origin}/api/stream/thumbnail/episode/{item['id']}?t=2"
        reply = c.network.get(QNetworkRequest(QUrl(url)))
        self.reply = reply

        def loaded():
            reply.deleteLater()
            if self.reply is not reply:
                return
            self.reply = None
            image = QPixmap()
            if not reply.error().value and image.loadFromData(reply.readAll()):
                self.art.setPixmap(
                    image.scaled(
                        self.art.size(),
                        Qt.AspectRatioMode.KeepAspectRatio,
                        Qt.TransformationMode.SmoothTransformation,
                    )
                )

        reply.finished.connect(loaded)

    def advance(self):
        if not self.next_item or self.dismissed:
            return
        if not Path(self.next_item["file_path"]).is_file():
            self.dismiss()
            self.cinema.status.setText("Next episode unavailable")
            return
        self.cinema.position = self.cinema.duration
        self.cinema.adjacent(1)

    def dismiss(self):
        self.dismissed = True
        self.hide()

    def handle(self, event):
        if not self.isVisible():
            return False
        key = event.key()
        if key in (Qt.Key.Key_Left, Qt.Key.Key_Right, Qt.Key.Key_Tab):
            left = key == Qt.Key.Key_Left or (
                key == Qt.Key.Key_Tab and not self.play.isChecked()
            )
            self.play.setChecked(left)
            self.watch.setChecked(not left)
        elif key in (Qt.Key.Key_Return, Qt.Key.Key_Enter):
            if not event.isAutoRepeat():
                (self.play if self.play.isChecked() else self.watch).click()
        elif key == Qt.Key.Key_Escape:
            self.dismiss()
        else:
            return False
        return True

    def refresh(self, playing):
        c = self.cinema
        if not self.next_item or self.dismissed or not c.duration:
            return False
        countdown = c.item["countdown"]
        seconds = min(120, int(countdown)) if countdown.isdigit() else 15
        credits = [
            m
            for m in c.segments
            if m[2] == "credits" and 0 <= m[0] < m[1] <= c.duration + 1000
        ]
        if not credits:
            credits = [
                (
                    c.duration - min((seconds or 15) * 1000, c.duration // 3),
                    c.duration,
                    "credits",
                    "fallback",
                )
            ]
        part = next((m for m in credits if m[0] <= c.position < m[1]), None)
        if part is None:
            self.window = None
            self.hide()
            return False
        timed = (
            c.item["auto"]
            and seconds
            and not c.shell.prefs.value("instantNext", False, type=bool)
            and part[1] >= c.duration - 500
            and part[3] in ("chapter", "fallback")
        )
        now = time.monotonic()
        duration = (
            min(seconds, (part[1] - part[0]) / 1000)
            if timed
            else (part[1] - part[0]) / 1000
        )
        fresh = self.window != (part, timed)
        if fresh:
            self.window = (part, timed)
            self.left = duration
            self.last = now
            self.play.setChecked(True)
            self.watch.setChecked(False)
        visible = (
            not c.pip
            and c.panel is None
            and not c.timeline.isSliderDown()
            and QApplication.activeModalWidget() is None
        )
        if not timed or part[3] == "fallback":
            self.left = (part[1] - c.position) / 1000
        elif playing and visible:
            self.left -= now - self.last
        self.last = now
        if self.left <= 0 and timed and playing and visible:
            self.advance()
            return True
        self.heading.setText(
            f"UP NEXT IN {math.ceil(self.left)}s" if timed else "UP NEXT"
        )
        value = max(0, min(1000, round(1000 * self.left / duration)))
        self.animation.stop()
        if fresh:
            self.bar.setValue(value)
        else:
            self.animation.setStartValue(self.bar.value())
            self.animation.setEndValue(value)
            self.animation.start()
        self.adjustSize()
        self.move(
            c.width() - self.width() - 30,
            max(0, c.height() - self.height() - (125 if c.bottom.isVisible() else 32)),
        )
        self.setVisible(visible)
        if visible:
            self.raise_()
        return False
