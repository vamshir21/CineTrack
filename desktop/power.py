"""Native controls that remain usable without the web server."""

import json
import subprocess
import time

from PyQt6.QtCore import Qt, QTimer, QUrl
from PyQt6.QtNetwork import QNetworkAccessManager, QNetworkRequest
from PyQt6.QtWidgets import (
    QFrame,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)


class ServerPower(QWidget):
    def __init__(self, window, launch):
        super().__init__()
        self.window = window
        self.launch = launch
        self.state = "off"
        self.network = QNetworkAccessManager(self)
        self.poll = QTimer(self)
        self.poll.timeout.connect(self.check)
        self.pending = False
        self.failure = ""
        self.setObjectName("power")
        self.setStyleSheet("""
            QWidget#power {background: qradialgradient(cx:0.5,cy:0.2,radius:0.8,
                stop:0 #321421,stop:1 #090a0e)}
            QFrame#card {background:#15161d;border:1px solid #35343f;border-radius:22px}
            QLabel,QCheckBox {color:#bdbec9;font-size:15px}
            QLabel#brand {font-weight:800;color:#ff4764;letter-spacing:4px}
            QLabel#heading {color:white;font-size:32px;font-weight:800}
            QPushButton {color:white;background:#d51338;border:2px solid #d51338;
                padding:13px;border-radius:11px;font-weight:700;font-size:17px}
            QPushButton:hover {background:#ea1b40}
            QPushButton:focus {border-color:white}
            QPushButton:disabled {background:#33343e;border-color:#33343e;color:#aaa}
            QCheckBox {spacing:10px}
        """)
        outer = QVBoxLayout(self)
        card = QFrame()
        card.setObjectName("card")
        card.setFixedWidth(510)
        outer.addWidget(card, alignment=Qt.AlignmentFlag.AlignCenter)
        layout = QVBoxLayout(card)
        layout.setContentsMargins(42, 42, 42, 42)
        layout.setSpacing(19)
        brand = QLabel("CINETRACK")
        brand.setObjectName("brand")
        self.title = QLabel()
        self.title.setObjectName("heading")
        self.detail = QLabel()
        self.detail.setWordWrap(True)
        self.button = QPushButton("Retry")
        self.button.clicked.connect(self.start)
        for widget in (brand, self.title, self.detail, self.button):
            layout.addWidget(widget)

    def show_status(self, state, heading, detail):
        self.state = state
        self.title.setText(heading)
        self.detail.setText(detail)
        self.button.setEnabled(state == "off")
        self.button.setText("Retry" if state == "off" else heading)
        self.window.tray.setToolTip("CineTrack · " + heading)
        self.window.stack.setCurrentWidget(self)
        if state == "off":
            self.button.setFocus()

    def offline(self, message=""):
        self.poll.stop()
        if self.window.process is not None:
            self.window.process.control.close()
        self.window.process = None
        self.show_status(
            "off",
            "Library unavailable",
            message or "Retry to open your library on this laptop.",
        )
        self.window.sharing_action.setEnabled(False)

    def start(self):
        if self.state != "off":
            return
        w = self.window
        self.failure = ""
        self.show_status(
            "starting", "Opening your library…", "TV and phone sharing is off."
        )
        try:
            w.process = self.launch(w.port)
        except OSError:
            self.offline(
                "Could not launch the server. Check the installation and try again."
            )
            return
        self.deadline = time.monotonic() + 25
        self.poll.start(300)

    def check(self):
        w = self.window
        process = w.process
        if process is None:
            return
        if process.poll() is not None:
            self.offline(
                self.failure
                or (
                    "Could not start the server. Check the port and try again."
                    if self.state == "starting"
                    else ""
                )
            )
            return
        if self.state == "stopping":
            if time.monotonic() > self.deadline:
                process.kill()
            return
        if self.state != "starting":
            return
        if time.monotonic() > self.deadline:
            self.failure = "Server startup timed out. Try again."
            self.shutdown()
            return
        if self.pending:
            return
        self.pending = True
        request = QNetworkRequest(QUrl(w.origin + "/health"))
        request.setTransferTimeout(1500)
        reply = self.network.get(request)

        def finished():
            self.pending = False
            status = reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute)
            reply.deleteLater()
            if self.state != "starting" or w.process is not process:
                return
            if status == 200 and process.poll() is None:
                try:
                    data = json.loads(bytes(reply.readAll()))
                except ValueError:
                    return
                if isinstance(data, dict) and data.get("status") == "healthy":
                    self.online()

        reply.finished.connect(finished)

    def online(self):
        self.poll.stop()
        self.state = "online"
        w = self.window
        w.sharing_action.setEnabled(True)
        w.update_sharing()
        w.started = time.monotonic()
        w.folders.enable(w.prefs.value("watchFolders", False, type=bool))
        w.stack.setCurrentWidget(w.web)
        w.web.setUrl(QUrl(w.origin + "/"))
        w.web.setFocus()
        if w.prefs.value("daily", False, type=bool):
            w.backup(True)

    def shutdown(self):
        w = self.window
        self.show_status(
            "stopping",
            "Stopping server…",
            "Closing connections and saving playback progress.",
        )
        w.sharing.stop()
        w.update_sharing()
        w.folders.enable(False)
        if w.inhibitor:
            w.inhibitor.stdin.close()
            w.inhibitor = None
        if w.cinema.item:
            w.cinema.finish()
            w.stack.setCurrentWidget(self)
        w.web.setUrl(QUrl("about:blank"))
        if w.process.poll() is not None:
            self.offline(
                "The server stopped unexpectedly. Start it again to reconnect."
            )
            w.reopen()
            return
        self.deadline = time.monotonic() + 15
        self.poll.start(250)
        # Finish queued progress writes before closing the server.
        w.cinema.worker.submit(w.process.terminate)

    def cleanup(self):
        self.poll.stop()
        process = self.window.process
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        if process is not None:
            process.control.close()
