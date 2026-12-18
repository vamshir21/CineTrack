"""Qt video surface backed by libVLC. Owns a single local playback session."""

import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtGui import QCursor, QKeySequence, QPixmap
from PyQt6.QtWidgets import (
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QListWidget,
    QMessageBox,
    QPushButton,
    QSlider,
    QSizePolicy,
    QApplication,
    QVBoxLayout,
    QWidget,
)

from .library import resolve
from .surface import Surface
from .probe import probe


def clock(ms):
    minutes, seconds = divmod(max(0, int(ms)) // 1000, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours}:{minutes:02}:{seconds:02}" if hours else f"{minutes}:{seconds:02}"


class Scrubber(QSlider):
    """Jump on click and seek once on release while dragging."""

    def point(self, event):
        pos = round(self.maximum() * event.position().x() / max(1, self.width()))
        self.setSliderPosition(max(0, min(self.maximum(), pos)))

    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.setSliderDown(True)
            self.point(event)

    def mouseMoveEvent(self, event):
        if self.isSliderDown():
            self.point(event)

    def mouseReleaseEvent(self, event):
        if self.isSliderDown():
            self.point(event)
            self.setSliderDown(False)


class Cinema(QWidget):
    def __init__(self, shell):
        super().__init__()
        self.shell = shell
        self.player = self.engine = self.item = None
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.sleep = QTimer(self)
        self.sleep.setSingleShot(True)
        self.sleep.timeout.connect(self.sleep_now)
        self.sound = "Original"
        self.video = Surface(self)
        self.video.setParent(self)
        self.video.lower()
        self.inspect = ThreadPoolExecutor(max_workers=1)
        self.facts = {}
        self.marker = None
        self.skip_marker = QPushButton(self)
        self.skip_marker.clicked.connect(self.skip_segment)
        self.skip_marker.hide()
        self.setStyleSheet("""
            QWidget { background:transparent; color:white; font-size:14px }
            QMenu,QDialog,QComboBox,QAbstractItemView,QSpinBox {background:#171920; color:white}
            QLabel#feature {font-size:18px;font-weight:700}
            QPushButton#primary {background:white;color:#101116;border-radius:18px;padding:10px 20px}
            QPushButton { background:rgba(24,26,34,195); padding:10px 13px; border-radius:12px; font-weight:600 }
            QPushButton:hover, QPushButton:focus, QMenu::item:selected {background:#c80932}
            QMenu::item {padding:9px 18px}
            QSlider::groove:horizontal {background:#40404a; height:5px}
            QSlider::sub-page:horizontal {background:#ee123a}
            QSlider::handle:horizontal {background:white; width:14px; margin:-5px 0; border-radius:7px}
        """)
        layout = self.root = QVBoxLayout(self)
        layout.setContentsMargins(28, 22, 28, 23)
        layout.setSpacing(13)
        top = QHBoxLayout()
        self.top = QWidget()
        self.top.setLayout(top)
        top.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.top)
        self.button(top, "←  Back", self.finish)
        self.title = QLabel()
        self.title.setObjectName("feature")
        self.title.setSizePolicy(
            QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred
        )
        self.title.setTextFormat(Qt.TextFormat.PlainText)
        top.addWidget(self.title, 1)
        self.status = QLabel()
        top.addWidget(self.status)
        self.button(top, "Audio", lambda: self.menu("audio"))
        self.button(top, "Subtitles", lambda: self.menu("sub"))
        self.button(top, "Mini", self.mini)
        self.button(top, "Options", lambda: self.menu("options"))
        layout.addStretch(1)
        self.timeline = Scrubber(Qt.Orientation.Horizontal)
        self.timeline.setAccessibleName("Playback position")
        self.timeline.sliderReleased.connect(lambda: self.seek(self.timeline.value()))
        self.preview = QLabel(self)
        self.preview.setStyleSheet(
            "background:#12131a;border:2px solid white;border-radius:5px"
        )
        self.preview.hide()
        self.preview_timer = QTimer(self)
        self.preview_timer.setSingleShot(True)
        self.preview_timer.timeout.connect(self.thumbnail)
        self.timeline.sliderMoved.connect(self.scrub)
        self.timeline.sliderReleased.connect(self.preview.hide)
        self.timeline.sliderReleased.connect(self.preview_timer.stop)
        from PyQt6.QtNetwork import QNetworkAccessManager

        self.network = QNetworkAccessManager(self)
        self.network.finished.connect(self.show_preview)
        self.request = None
        self.pip = False
        self.panel = None
        self.skip_marker.raise_()
        layout.addWidget(self.timeline)
        bottom = QHBoxLayout()
        self.bottom = QWidget()
        self.bottom.setLayout(bottom)
        bottom.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.bottom)
        self.pointer = QCursor.pos()
        self.button(bottom, "−10 s", lambda: self.skip(-10))
        self.toggle = self.button(bottom, "Pause", self.pause)
        self.toggle.setObjectName("primary")
        self.button(bottom, "+10 s", lambda: self.skip(10))
        self.elapsed = QLabel()
        bottom.addWidget(self.elapsed)
        bottom.addStretch()
        self.previous = self.button(bottom, "Previous", lambda: self.adjacent(-1))
        self.next = self.button(bottom, "Next", lambda: self.adjacent(1))
        self.mute_button = self.button(bottom, "Mute", self.mute)
        self.volume = QSlider(Qt.Orientation.Horizontal)
        self.volume.setAccessibleName("Volume")
        self.volume.setRange(0, 100)
        self.volume.setValue(int(shell.prefs.value("volume", 85)))
        self.volume.setFixedWidth(105)
        self.volume.valueChanged.connect(self.change_volume)
        bottom.addWidget(self.volume)
        self.button(bottom, "Full screen", shell.fullscreen)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.tick)
        keys = {
            "Space": self.pause,
            ".": self.frame_step,
            "Esc": self.back,
            "F": shell.fullscreen,
            "M": self.mute,
            "N": lambda: self.adjacent(1),
            "P": lambda: self.adjacent(-1),
            "A": lambda: self.menu("audio"),
            "S": lambda: self.menu("sub"),
            "?": self.help,
            "C": lambda: self.menu("chapter"),
            "Media Play": self.pause,
            "Up": lambda: self.volume.setValue(self.volume.value() + 5),
            "Down": lambda: self.volume.setValue(self.volume.value() - 5),
        }
        for key, seconds in (
            ("Left", -10),
            ("Right", 10),
            ("Shift+Left", -60),
            ("Shift+Right", 60),
        ):
            keys[key] = lambda s=seconds: self.skip(s)
        self.keys = {
            QKeySequence(key)[0].toCombined(): action
            for key, action in keys.items()
            if not QKeySequence(key).isEmpty()
        }
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.timeline.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.volume.setFocusPolicy(Qt.FocusPolicy.NoFocus)

    def resizeEvent(self, event):
        self.video.setGeometry(self.rect())
        if self.panel is not None:
            self.panel.move(self.width() - 350, 80)
        super().resizeEvent(event)

    def frame_step(self):
        if self.player:
            self.player.set_pause(1)
            self.player.next_frame()

    def sleep_now(self):
        if self.player:
            self.player.set_pause(1)
            self.persist()
            self.status.setText("Sleep timer ended")
            if self.deadline:
                self.finish()

    def audio_mode(self, name):
        import vlc

        settings = {
            "Original": (0, [0] * 10),
            "Dialogue": (-3, [-3, -2, -1, 0, 2, 4, 3, 2, 0, -1]),
            "Night": (-7, [-8, -6, -4, -1, 2, 3, 2, 0, -4, -5]),
        }
        gain, bands = settings[name]
        eq = vlc.AudioEqualizer()
        try:
            eq.set_preamp(gain)
            for i, value in enumerate(bands):
                eq.set_amp_at_index(value, i)
            if self.player.set_equalizer(eq) == 0:
                self.sound = name
                self.shell.prefs.setValue("sound", name)
                self.status.setText(name)
        finally:
            eq.release()

    def keyPressEvent(self, event):
        action = self.keys.get(event.keyCombination().toCombined())
        if event.text() == "?":
            action = self.help
        if action:
            event.accept()
            if not event.isAutoRepeat() or event.key() in (
                Qt.Key.Key_Left,
                Qt.Key.Key_Right,
                Qt.Key.Key_Up,
                Qt.Key.Key_Down,
            ):
                self.show_until = time.monotonic() + 2
                action()
        else:
            super().keyPressEvent(event)

    def button(self, row, label, callback):
        button = QPushButton(label)
        button.clicked.connect(lambda: callback())
        button.setAccessibleName(label)
        button.setCursor(Qt.CursorShape.PointingHandCursor)
        button.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        row.addWidget(button)
        return button

    def scrub(self, position):
        self.elapsed.setText(clock(position))
        self.preview_timer.start(220)

    def thumbnail(self):
        from PyQt6.QtCore import QUrl
        from PyQt6.QtNetwork import QNetworkRequest

        if not self.item or not self.timeline.isSliderDown():
            return
        if self.request:
            self.request.abort()
        bucket = self.timeline.sliderPosition() // 5000 * 5
        url = f"{self.shell.origin}/api/stream/thumbnail/{self.item['kind']}/{self.item['id']}?t={bucket}"
        self.request = self.network.get(QNetworkRequest(QUrl(url)))

    def show_preview(self, reply):
        reply.deleteLater()
        if self.request is not reply:
            return
        self.request = None
        if not self.timeline.isSliderDown() or reply.error().value:
            return
        image = QPixmap()
        if image.loadFromData(reply.readAll()):
            self.preview.setPixmap(image.scaledToWidth(180))
            self.preview.adjustSize()
            x = int(
                self.width() * self.timeline.sliderPosition() / max(1, self.duration)
            )
            self.preview.move(
                max(0, min(self.width() - 190, x - 90)),
                self.timeline.y() - self.preview.height() - 8,
            )
            self.preview.raise_()
            self.preview.show()

    def back(self):
        if self.panel is not None:
            self.dismiss()
        elif self.pip:
            self.mini()
        else:
            self.finish()

    def mini(self):
        self.dismiss()
        shell = self.shell
        if not self.pip:
            self.original = shell.saveGeometry()
            self.pip = True
            self.chrome(False)
            shell.showNormal()
            shell.setMinimumSize(320, 180)
            shell.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, True)
            shell.resize(480, 270)
            rect = shell.screen().availableGeometry()
            shell.move(rect.right() - 500, rect.bottom() - 320)
            shell.setWindowTitle("CineTrack · Esc to restore")
            shell.show()
        else:
            self.pip = False
            shell.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, False)
            shell.setMinimumSize(960, 600)
            self.chrome(True)
            shell.restoreGeometry(self.original)
            shell.setWindowTitle("CineTrack")
            shell.show()
        shell.raise_()
        shell.activateWindow()
        self.setFocus()
        QTimer.singleShot(100, self.setFocus)

    def help(self):
        QMessageBox.information(
            self.shell,
            "Player shortcuts",
            "Space   Play / pause\n←  →   Seek 10 seconds · Shift for 60\n↑  ↓   Volume · M   Mute\n"
            "A   Audio · S   Subtitles · C   Chapters\nN / P   Next / previous episode\nF   Full screen · Esc   Back",
        )

    def chrome(self, visible):
        if self.top.isHidden() == (not visible):
            return
        for widget in (self.top, self.bottom, self.timeline):
            widget.setVisible(visible)
        self.video.update()
        self.video.setCursor(
            Qt.CursorShape.ArrowCursor if visible else Qt.CursorShape.BlankCursor
        )

    def start(self, item):
        import vlc

        if not item or not Path(item["file_path"]).is_file():
            QMessageBox.warning(
                self.shell,
                "File unavailable",
                "Reconnect the drive or check the media folder.",
            )
            return
        self.stop()
        self.item = item
        self.facts = {}
        self.inspection = self.inspect.submit(probe, Path(item["file_path"]))
        self.last_marker = None
        self.chrome(not self.pip)
        self.show_until = time.monotonic() + 3
        self.series_key = f"tracks/{item['profile']}/{item.get('series_id', 'movies')}/"
        filters = (
            ["--audio-filter=normvol"]
            if self.shell.prefs.value("normalize", False, type=bool)
            else []
        )
        self.engine = vlc.Instance(
            *filters,
            "--no-video-title-show",
            "--no-snapshot-preview",
            "--freetype-background-opacity="
            + str(self.shell.prefs.value("captionBg", 0)),
            "--freetype-color="
            + str(self.shell.prefs.value("captionColour", 16777215)),
            "--sub-margin=" + str(self.shell.prefs.value("captionMargin", 0)),
            "--avcodec-hw="
            + (
                "any"
                if self.shell.prefs.value("hardware", False, type=bool)
                else "none"
            ),
            "--freetype-rel-fontsize=" + str(self.shell.prefs.value("captionSize", 16)),
        )
        self.player = p = self.engine.media_player_new()
        media = self.engine.media_new_path(item["file_path"])
        if item["start"]:
            media.add_option(f":start-time={item['start']}")
        p.set_media(media)
        media.release()
        self.shell.stack.setCurrentWidget(self)
        self.setFocus()
        self.video.attach(p)
        ep = item["kind"] == "episode"
        self.next.setVisible(ep or bool(item.get("queue")))
        self.previous.setVisible(ep)
        self.title.setText(
            (f"S{item['season_number']} E{item['episode_number']}   " if ep else "")
            + (item["title"] or "Episode")[:65]
        )
        self.title.setToolTip(self.title.text())
        self.status.setText("Opening…")
        self.muted = False
        self.mute_button.setText("Mute")
        self.timeline.setRange(0, 0)
        self.elapsed.clear()
        self.duration = self.position = self.last_saved = 0
        self.ready = False
        self.deadline = None
        self.started = time.monotonic()
        if p.play() < 0:
            self.fail()
            return
        self.timer.start(350)

    def fail(self):
        self.finish()
        QMessageBox.warning(
            self.shell,
            "Unable to play",
            "Try the browser player or external VLC in Settings → Playback.",
        )

    def pause(self):
        if self.player:
            self.show_until = time.monotonic() + 2
            self.player.pause()
            self.persist()

    def change_volume(self, value):
        if self.player:
            self.player.audio_set_volume(value)
        self.shell.prefs.setValue("volume", value)

    def mute(self):
        if self.player:
            self.muted = not self.muted
            self.player.audio_set_mute(self.muted)
            self.mute_button.setText("Unmute" if self.muted else "Mute")

    def seek(self, ms):
        if self.player and self.duration:
            self.player.set_time(max(0, min(ms, self.duration - 1)))

    def skip(self, seconds):
        if self.player:
            self.seek(self.player.get_time() + seconds * 1000)

    def tracks(self, kind):
        p = self.player
        tracks = (
            p.audio_get_track_description()
            if kind == "audio"
            else p.video_get_spu_description()
        )
        return [
            (i, name.decode(errors="replace") if isinstance(name, bytes) else str(name))
            for i, name in tracks or []
        ]

    def track(self, kind, number, label):
        change = (
            self.player.audio_set_track
            if kind == "audio"
            else self.player.video_set_spu
        )
        if change(number) == 0:
            self.shell.prefs.setValue(self.series_key + kind, label)
            if kind == "audio":
                self.player.audio_set_mute(self.muted)

    def menu(self, kind):
        p = self.player
        if not p:
            return
        self.dismiss()
        menu = QListWidget(self)
        self.panel = menu
        menu.setAccessibleName(kind.capitalize())
        menu.setStyleSheet("""
            QListWidget {background:rgba(16,17,24,247);border:1px solid #41424b;border-radius:14px;padding:8px;outline:none}
            QListWidget::item {padding:11px 14px;border-radius:8px;font-size:15px}
            QListWidget::item:selected {background:#cd1438;color:white}
            QListWidget::item:hover {background:#383c49}
        """)
        callbacks = []

        def preference(label, key):
            enabled = self.shell.prefs.value(key, False, type=bool)
            option(label, lambda: self.shell.prefs.setValue(key, not enabled), enabled)

        def option(title, func, checked=False):
            menu.addItem(("✓  " if checked else "    ") + title)
            callbacks.append(func)
            if checked:
                menu.setCurrentRow(len(callbacks) - 1)

        if kind in ("audio", "sub"):
            active = p.audio_get_track() if kind == "audio" else p.video_get_spu()
            for i, name in self.tracks(kind):
                option(name, lambda i=i, n=name: self.track(kind, i, n), i == active)
            option("Adjust sync…", lambda: self.delay(kind))
            if kind == "audio":
                preference("Normalize volume · next video", "normalize")
                for mode in ("Original", "Dialogue", "Night"):
                    option(mode, lambda m=mode: self.audio_mode(m), mode == self.sound)
            if kind == "sub":
                option("Load subtitle file…", self.subtitle)
                option("Subtitle appearance…", self.style_dialog)
        elif kind == "sleep":
            for minutes in (15, 30, 45, 60, 90):
                option(
                    f"Pause in {minutes} min",
                    lambda m=minutes: self.sleep.start(m * 60000),
                )
            if self.sleep.isActive():
                option(
                    f"Cancel timer · {self.sleep.remainingTime() // 60000 + 1} min left",
                    self.sleep.stop,
                )
        elif kind == "chapter":
            for i in range(p.get_chapter_count()):
                option(
                    f"Chapter {i + 1}",
                    lambda i=i: p.set_chapter(i),
                    i == p.get_chapter(),
                )
            if not callbacks:
                option("No chapters · Back", lambda: self.menu("options"))
        else:
            preference("Auto-skip labelled chapters", "binge")
            option("Chapters", lambda: self.menu("chapter"))
            option("Next frame  .", self.frame_step)
            option("Sleep timer", lambda: self.menu("sleep"))
            for speed in (0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3):
                option(
                    f"{speed}×", lambda s=speed: p.set_rate(s), p.get_rate() == speed
                )
            for ratio in ("Original", "Zoom", "Stretch", "16:9", "4:3", "2.35:1"):
                option(
                    ratio, lambda r=ratio: self.aspect(r), self.video.aspect == ratio
                )
            option("Playback information", self.information)
            option("Keyboard shortcuts", self.help)

        def select(item):
            if self.panel is not menu or p is not self.player:
                return
            action = callbacks[menu.row(item)]
            self.dismiss()
            # Enter modal dialogs only after the list has finished handling the click.
            QTimer.singleShot(0, lambda: action() if self.player is p else None)

        menu.itemClicked.connect(select)
        menu.itemActivated.connect(select)
        if menu.currentRow() < 0:
            menu.setCurrentRow(0)
        menu.setGeometry(
            self.width() - 350,
            80,
            320,
            min(44 * len(callbacks) + 32, self.height() - 220),
        )
        menu.show()
        menu.raise_()
        menu.setFocus()

    def dismiss(self):
        if self.panel is not None:
            self.panel.hide()
            self.panel.deleteLater()
            self.panel = None
            self.show_until = time.monotonic() + 3
            self.setFocus()

    def aspect(self, ratio):
        self.video.aspect = ratio
        self.video.update()

    def information(self):
        p = self.player
        width, height = p.video_get_size(0)
        QMessageBox.information(
            self,
            "Playback",
            f"{width} × {height}  ·  {p.get_fps():.2f} fps  ·  {p.get_rate()}×\nLocal video · libVLC  {self.facts.get('codec', '')}  {self.facts.get('range', '')}",
        )

    def style_dialog(self):
        prefs = self.shell.prefs
        dlg = QDialog(self)
        dlg.setWindowTitle("Text subtitles")
        layout = QVBoxLayout(dlg)
        preview = QLabel("A night at the movies")
        preview.setAlignment(Qt.AlignmentFlag.AlignCenter)
        preview.setMinimumSize(410, 110)
        layout.addWidget(preview)
        size = QComboBox()
        style = QComboBox()
        for label, value in {
            "Small": 22,
            "Medium": 16,
            "Large": 12,
            "Extra large": 9,
        }.items():
            size.addItem(label, value)
        size.setCurrentIndex(
            max(0, size.findData(prefs.value("captionSize", 16, type=int)))
        )
        for label, value in {
            "White": (16777215, 0),
            "White on black": (16777215, 220),
            "Yellow on black": (16776960, 220),
            "Warm white": (16773083, 90),
        }.items():
            style.addItem(label, value)
            if value == (
                prefs.value("captionColour", 16777215, type=int),
                prefs.value("captionBg", 0, type=int),
            ):
                style.setCurrentIndex(style.count() - 1)
        margin = QSlider(Qt.Orientation.Horizontal)
        margin.setRange(0, 300)
        margin.setValue(prefs.value("captionMargin", 0, type=int))
        note = QLabel()

        def update():
            colour, opacity = style.currentData()
            preview.setStyleSheet(
                f"color: #{colour:06x}; font-size:{320 // size.currentData()}px;background:rgba(0,0,0,{opacity});"
            )
            note.setText(
                f"Bottom margin · {margin.value()} px · Applies from next video"
            )

        for widget in (size, style):
            layout.addWidget(widget)
            widget.currentIndexChanged.connect(update)
        layout.addWidget(note)
        layout.addWidget(margin)
        margin.valueChanged.connect(update)
        update()
        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Save
            | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(dlg.accept)
        buttons.rejected.connect(dlg.reject)
        layout.addWidget(buttons)
        if dlg.exec():
            colour, opacity = style.currentData()
            for key, value in {
                "Size": size.currentData(),
                "Colour": colour,
                "Bg": opacity,
                "Margin": margin.value(),
            }.items():
                prefs.setValue("caption" + key, value)
        dlg.deleteLater()

    def delay(self, kind):
        p = self.player
        audio = kind == "audio"
        current = p.audio_get_delay() if audio else p.video_get_spu_delay()
        ms, ok = QInputDialog.getInt(
            self,
            "Synchronization",
            "Delay in milliseconds",
            int(current / 1000),
            -60000,
            60000,
            50,
        )
        if ok and p is self.player:
            (p.audio_set_delay if audio else p.video_set_spu_delay)(ms * 1000)

    def subtitle(self):
        name, _ = QFileDialog.getOpenFileName(
            self, "Open subtitles", "", "Subtitles (*.srt *.ass *.vtt *.sub *.ssa)"
        )
        if name and self.player:
            self.player.video_set_subtitle_file(name)

    def adjacent(self, direction):
        if direction == 1 and self.item and self.item.get("queue"):
            queue = self.item["queue"]
            while queue:
                item = resolve("movie", queue.pop(0), self.item["profile"])
                if item and Path(item["file_path"]).is_file():
                    item["queue"] = queue
                    self.shell.play(item)
                    return
            self.finish()
            return
        if self.item and self.item["kind"] == "episode":
            item = resolve("episode", self.item["id"], self.item["profile"], direction)
            if item and Path(item["file_path"]).is_file():
                self.shell.play(item)
                return
            self.status.setText("No available episode")
            if self.deadline:
                self.finish()

    def skip_segment(self):
        if self.marker:
            self.last_marker = self.marker
            self.seek(self.marker[1])
            self.skip_marker.hide()

    def update_marker(self):
        if self.inspection and self.inspection.done():
            try:
                self.facts = self.inspection.result()
            except Exception:
                self.facts = {}
            self.inspection = None
        labels = {
            "intro",
            "opening",
            "opening credits",
            "recap",
            "end credits",
            "outro",
        }
        self.marker = next(
            (
                m
                for m in self.facts.get("markers", [])
                if m[2] in labels and m[0] <= self.position < m[1] <= self.duration
            ),
            None,
        )
        if not self.marker or self.marker == self.last_marker:
            self.skip_marker.hide()
            return
        if self.shell.prefs.value("binge", False, type=bool):
            self.skip_segment()
            return
        self.skip_marker.setText("Skip " + self.marker[2] + "  ›")
        self.skip_marker.adjustSize()
        self.skip_marker.move(
            self.width() - self.skip_marker.width() - 34, self.height() - 185
        )
        self.skip_marker.setVisible(not self.pip and self.panel is None)
        self.skip_marker.raise_()

    def tick(self):
        import vlc

        p = self.player
        state = p.get_state()
        now = time.monotonic()
        if self.pointer != QCursor.pos():
            self.pointer = QCursor.pos()
            self.show_until = now + 2.8
        self.chrome(
            not self.pip
            and (
                state != vlc.State.Playing
                or self.panel is not None
                or QApplication.activePopupWidget() is not None
                or self.top.underMouse()
                or self.bottom.underMouse()
                or now < self.show_until
                or self.timeline.isSliderDown()
            )
        )
        if state == vlc.State.Error or (not self.ready and now - self.started > 25):
            self.fail()
            return
        if state == vlc.State.Ended:
            if not self.deadline:
                self.position = self.duration
                self.persist()
                if not self.item.get("queue") and (
                    self.item["kind"] != "episode" or not self.item["auto"]
                ):
                    self.finish()
                    return
                self.deadline = now + (
                    min(120, int(self.item["countdown"]))
                    if self.item["countdown"].isdigit()
                    else 15
                )
            self.status.setText(
                f"Next in {max(0, int(self.deadline - now))}s · Esc to exit"
            )
            if now >= self.deadline:
                self.adjacent(1)
            return
        if state not in (vlc.State.Playing, vlc.State.Paused):
            return
        if not self.ready:
            self.ready = True
            self.status.clear()
            self.change_volume(self.volume.value())
            self.player.audio_set_mute(self.muted)
            mode = self.shell.prefs.value("sound", "Original")
            if mode in ("Dialogue", "Night"):
                self.audio_mode(mode)
            for kind in ("audio", "sub"):
                for number, label in self.tracks(kind):
                    if label == self.shell.prefs.value(self.series_key + kind):
                        self.track(kind, number, label)
                        break
        self.duration = max(0, p.get_length())
        self.position = max(0, p.get_time())
        self.update_marker()
        self.toggle.setText("Resume" if state == vlc.State.Paused else "Pause")
        if not self.timeline.isSliderDown():
            self.timeline.setRange(0, self.duration)
            self.timeline.setValue(self.position)
            self.elapsed.setText(clock(self.position) + "  /  " + clock(self.duration))
        if abs(self.position - self.last_saved) >= 10000:
            self.persist()

    def persist(self):
        if self.position <= 0 or self.duration <= 0 or self.last_saved == self.position:
            return
        self.last_saved = self.position
        data = dict(
            media_type=self.item["kind"],
            media_id=self.item["id"],
            position_seconds=self.position / 1000,
            duration_seconds=self.duration / 1000,
        )
        self.worker.submit(self.report, data, self.item["profile"])

    def report(self, data, profile):
        for _ in range(2):
            try:
                requests.post(
                    self.shell.origin + "/api/stream/progress",
                    json=data,
                    headers={"X-Profile-ID": str(profile)},
                    timeout=2,
                ).raise_for_status()
                return
            except requests.RequestException:
                continue
        self.shell.warning.emit("Playback progress could not be saved.")

    def stop(self):
        self.skip_marker.hide()
        self.marker = None
        self.timer.stop()
        self.dismiss()
        self.preview.hide()
        self.preview_timer.stop()
        if self.pip:
            self.mini()
        if self.player:
            self.persist()
            self.player.stop()
            self.player.release()
            self.player = None
            self.video.frame = None
        if self.engine:
            self.engine.release()
            self.engine = None
        self.item = None

    def finish(self):
        self.stop()
        self.sleep.stop()
        self.shell.stack.setCurrentWidget(self.shell.web)
        self.shell.web.setFocus()
        self.worker.submit(self.shell.refreshed.emit)
