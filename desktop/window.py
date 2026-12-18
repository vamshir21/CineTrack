"""Ubuntu window and narrowly scoped bridge to the bundled, loopback UI."""

import base64
import json
import logging
import os
import subprocess
import sys
import time
from pathlib import Path

from PyQt6.QtCore import QEvent, Qt, QSettings, QTimer, QUrl, pyqtSignal
from PyQt6.QtGui import QDesktopServices, QKeySequence, QShortcut
from PyQt6.QtWebEngineCore import QWebEnginePage, QWebEngineSettings
from PyQt6.QtWebEngineWidgets import QWebEngineView
from PyQt6.QtWidgets import (
    QApplication,
    QFileDialog,
    QMainWindow,
    QMenu,
    QMessageBox,
    QStackedWidget,
    QSystemTrayIcon,
)

from backend.config import DB_PATH

from .folders import FolderMonitor
from .library import dashboard, reader, resolve, snapshot, viewing
from .monitor import Monitor
from .player import Cinema
from .probe import Inspection
from .power import ServerPower
from .sessions import Sessions
from . import sharing


# The embedded browser is private and its origin can change on every launch.
# Only desktop preferences belong here, never cookies, credentials or profile data.
UI_PREFERENCES = frozenset(
    {
        "cineTrailers",
        "cineSpoilers",
        "cineMotion",
        "cineView",
        "cineWidth",
        "cinetrack_player_mode",
        "cinetrack_preferred_audio",
        "cinetrack_preferred_sub",
        "cinetrack_sub_size",
        "cinetrack_sub_color",
        "cinetrack_sub_bg",
    }
)


class Browser(QWebEngineView):
    def folder_drop(self, event):
        files = event.mimeData().urls()
        if (
            self.url().path() == "/settings"
            and len(files) == 1
            and files[0].isLocalFile()
        ):
            path = Path(files[0].toLocalFile())
            if path.is_dir():
                return str(path)
        return None

    def dragEnterEvent(self, event):
        if self.folder_drop(event):
            event.acceptProposedAction()
        else:
            event.ignore()

    def dragMoveEvent(self, event):
        if self.folder_drop(event):
            event.acceptProposedAction()
        else:
            event.ignore()

    def dropEvent(self, event):
        folder = self.folder_drop(event)
        if folder:
            event.acceptProposedAction()
            self.page().runJavaScript(
                "window.dispatchEvent(new CustomEvent('cine-folder',{detail:"
                + json.dumps(folder)
                + "}))"
            )
        else:
            event.ignore()


class LocalPage(QWebEnginePage):
    def __init__(self, shell):
        super().__init__(shell)
        self.shell = shell

    def trusted(self, url):
        return (
            hasattr(self.shell, "power")
            and self.shell.power.state == "online"
            and self.shell.process.poll() is None
            and url.scheme() == "http"
            and url.host() == "127.0.0.1"
            and url.port() == self.shell.port
        )

    def acceptNavigationRequest(self, url, kind, main):
        if main and url.toString() == "about:blank":
            return True
        if main and not self.trusted(url):
            if (
                kind == self.NavigationType.NavigationTypeLinkClicked
                and url.scheme() == "https"
            ):
                QDesktopServices.openUrl(url)
            return False
        return super().acceptNavigationRequest(url, kind, main)

    def javaScriptPrompt(self, origin, message, default):
        if message != "cinetrack-native":
            return super().javaScriptPrompt(origin, message, default)
        if not self.trusted(origin) or not self.trusted(self.url()):
            return False, ""
        try:
            result = self.shell.command(json.loads(default))
            return True, json.dumps(result)
        except Exception:
            logging.exception("CineTrack desktop action failed")
            self.shell.warning.emit("Could not complete the desktop action.")
            return False, ""


class Window(QMainWindow):
    warning = pyqtSignal(str)
    refreshed = pyqtSignal()

    def __init__(self, port, launch):
        super().__init__()
        self.port = port
        self.process = None
        self.origin = f"http://127.0.0.1:{port}"
        self.started = time.monotonic()
        self.prefs = QSettings("CineTrack", "Desktop")
        self.restore_until = 0.0
        self.setWindowTitle("CineTrack")
        self.resize(1360, 850)
        self.setMinimumSize(960, 600)
        if self.prefs.contains("geometry"):
            self.restoreGeometry(self.prefs.value("geometry"))
            # Older builds could save a fullscreen player as the startup window.
            self.setWindowState(self.windowState() & ~Qt.WindowState.WindowFullScreen)
        self.windowed_geometry = None
        self.was_maximized = False
        self.setStyleSheet("QMainWindow {background:#090a0e}")
        self.stack = QStackedWidget()
        self.setCentralWidget(self.stack)
        self.web = Browser()
        self.web.setAcceptDrops(True)
        self.metrics = Monitor()
        self.inhibitor = None
        self.startup = (
            Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
            / "autostart/cinetrack-desktop.desktop"
        )
        self.page = LocalPage(self)
        self.web.setPage(self.page)
        profile = self.page.profile()
        profile.setHttpUserAgent(profile.httpUserAgent() + " CineTrackDesktop/1")
        settings = self.web.settings()
        settings.setAttribute(
            QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False
        )
        settings.setAttribute(
            QWebEngineSettings.WebAttribute.FullScreenSupportEnabled, True
        )
        self.page.fullScreenRequested.connect(self.web_fullscreen)
        self.stack.addWidget(self.web)
        self.cinema = Cinema(self)
        QApplication.instance().aboutToQuit.connect(self.cinema.stop)
        self.stack.addWidget(self.cinema)
        QShortcut(QKeySequence("Ctrl+R"), self).activated.connect(self.web.reload)
        QShortcut(QKeySequence("F11"), self).activated.connect(self.fullscreen)
        QShortcut(QKeySequence("Ctrl+Q"), self).activated.connect(self.quit_server)
        self.warning.connect(lambda msg: self.statusBar().showMessage(msg, 6000))
        self.refreshed.connect(self.changed)
        self.tray = QSystemTrayIcon(QApplication.windowIcon(), self)
        self.tray.setToolTip("CineTrack · Home server")
        self.menu = QMenu(self)
        self.menu.addAction("Open CineTrack", self.reopen)
        self.sharing = sharing.Sharing(port)
        self.sessions = Sessions(self)
        self.sharing_action = self.menu.addAction("Enable TV & phone sharing")
        self.sharing_action.triggered.connect(
            lambda: self.set_sharing(not self.sharing.address)
        )
        self.power = ServerPower(self, launch)
        self.stack.addWidget(self.power)
        self.quit_action = self.menu.addAction("Quit CineTrack", self.quit_server)
        self.tray.setContextMenu(self.menu)
        self.tray.activated.connect(
            lambda reason: (
                self.reopen()
                if reason == QSystemTrayIcon.ActivationReason.Trigger
                else None
            )
        )
        if self.tray.isSystemTrayAvailable():
            self.tray.show()
        self.exiting = False
        self.folders = FolderMonitor(self)
        self.inspection = Inspection()
        self.lock = DB_PATH.parent / "desktop.lock"
        self.activation = self.lock.stat().st_mtime_ns if self.lock.exists() else 0
        self.stamp = None
        self.watch = QTimer(self)
        self.watch.timeout.connect(self.monitor)
        self.watch.start(3000)
        self.web.loadFinished.connect(self.loaded)
        self.power.offline()
        self.power.start()

    def loaded(self, success):
        if not success and self.power.state == "online":
            self.warning.emit("Could not load CineTrack. Press Ctrl+R to reconnect.")

    def monitor(self):
        if self.lock.exists() and self.activation != self.lock.stat().st_mtime_ns:
            self.activation = self.lock.stat().st_mtime_ns
            self.reopen()
        if self.power.state != "online":
            return
        if self.process.poll() is not None:
            self.power.shutdown()
            return
        if self.sharing.address and (
            sharing.lan_address() != self.sharing.address
            or not self.sharing.thread.is_alive()
        ):
            self.set_sharing(False)
            self.warning.emit("Sharing turned off after a network change.")
        if self.page.url().path() == "/server" and self.isVisible():
            self.metrics.sample(self.process.pid, self.port)
        try:
            stamp = tuple(
                f.stat().st_mtime_ns if f.exists() else 0
                for f in (DB_PATH, Path(str(DB_PATH) + "-wal"))
            )
        except OSError:
            return
        if (
            self.stamp
            and self.stamp != stamp
            and self.isVisible()
            and not self.cinema.item
        ):
            self.changed()
        self.stamp = stamp

    def backup(self, automatic=False):
        def run():
            try:
                snapshot(automatic)
                if not automatic:
                    self.warning.emit("Backup saved in ~/.cinetrack/backups")
                self.refreshed.emit()
            except Exception:
                self.warning.emit(
                    "Backup failed. Check free disk space and permissions."
                )

        self.cinema.worker.submit(run)

    def preferences_file(self, importing):
        fields = {
            "hardware": (bool, [True, False]),
            "background": (bool, [True, False]),
            "volume": (int, range(101)),
            "captionSize": (int, [9, 12, 16, 22]),
            "captionMargin": (int, range(301)),
            "captionColour": (int, range(16777216)),
            "captionBg": (int, range(256)),
        }
        if importing:
            filename, _ = QFileDialog.getOpenFileName(
                self, "Import desktop preferences", "", "CineTrack preferences (*.json)"
            )
            if not filename:
                return False
            if Path(filename).stat().st_size > 16384:
                raise ValueError("Oversized preferences")
            values = json.loads(Path(filename).read_text())["cinetrack-desktop"]
            if not isinstance(values, dict) or not values:
                raise ValueError("Invalid preferences")
            for field, value in values.items():
                kind, allowed = fields[field]
                if type(value) is not kind or value not in allowed:
                    raise ValueError("Unsupported preference")
            answer = QMessageBox.question(
                self,
                "Apply preferences?",
                "Replace the following desktop preferences?\n" + ", ".join(values),
            )
            if answer != QMessageBox.StandardButton.Yes:
                return False
            for field, value in values.items():
                self.prefs.setValue(field, value)
            if "volume" in values:
                self.cinema.volume.setValue(values["volume"])
        else:
            filename, _ = QFileDialog.getSaveFileName(
                self,
                "Export desktop preferences",
                "CineTrack.json",
                "CineTrack preferences (*.json)",
            )
            if not filename:
                return False
            values = {
                key: self.prefs.value(key, type=kind)
                for key, (kind, _) in fields.items()
                if self.prefs.contains(key)
            }
            values["volume"] = self.cinema.volume.value()
            Path(filename).write_text(
                json.dumps({"cinetrack-desktop": values}, indent=2)
            )
        return True

    def command(self, data):
        if data["action"] in ("sessions", "remote"):
            return self.sessions.command(data)
        action = data["action"]
        if action == "uiPreferences":
            return {
                key: self.prefs.value("ui/" + key, type=str)
                for key in UI_PREFERENCES
                if self.prefs.contains("ui/" + key)
            }
        if action == "saveUiPreference":
            key, value = data.get("key"), data.get("value")
            if (
                key not in UI_PREFERENCES
                or not isinstance(value, str)
                or len(value) > 256
            ):
                return False
            self.prefs.setValue("ui/" + key, value)
            self.prefs.sync()
            if self.prefs.status() != QSettings.Status.NoError:
                raise OSError("Could not save desktop preferences")
            return True
        profile = int(data.get("profile", 0))
        if action in ("importPrefs", "exportPrefs"):
            return self.preferences_file(action == "importPrefs")
        if action == "logo":
            movie = data["kind"] == "movie"
            query = (
                "SELECT file_path FROM movies WHERE id=?"
                if movie
                else "SELECT file_path FROM episodes WHERE series_id=? LIMIT 1"
            )
            with reader() as db:
                row = db.execute(query, (int(data["id"]),)).fetchone()
            if row:
                path = Path(row[0])
                choices = [path.with_suffix(".logo.png"), path.parent / "logo.png"]
                if not movie and path.parent.name.lower().startswith("season"):
                    choices.append(path.parent.parent / "logo.png")
                for logo in choices:
                    if (
                        logo.is_file()
                        and not logo.is_symlink()
                        and logo.stat().st_size < 1500000
                    ):
                        content = logo.read_bytes()
                        if content.startswith(b"\x89PNG\r\n\x1a\n"):
                            return (
                                "data:image/png;base64,"
                                + base64.b64encode(content).decode()
                            )
            return None
        if action == "viewing":
            return viewing(profile, [int(i) for i in data.get("guests", [])[:20]])
        if action == "queue":
            ids = list(dict.fromkeys(int(i) for i in data["ids"][:20]))
            if not ids:
                return False
            item = resolve("movie", ids[0], profile)
            if not item or not Path(item["file_path"]).is_file():
                return False
            item["queue"] = ids[1:]
            QTimer.singleShot(0, lambda: self.play(item))
            return True
        if action == "probe":
            return self.inspection.state
        if action == "inspect":
            self.inspection.start()
            return True
        if action == "folder":
            return QFileDialog.getExistingDirectory(self, "Select a media folder")
        if action == "play":
            item = resolve(data["kind"], int(data["id"]), profile)
            if not item:
                return False
            if data.get("restart"):
                item["start"] = 0
            QTimer.singleShot(0, lambda: self.play(item))
            return True
        if action == "sharing":
            if isinstance(data.get("enabled"), bool):
                self.set_sharing(data["enabled"])
            return self.sharing.status()
        if action == "performance":
            return self.metrics.metrics
        if action == "dashboard":
            return dashboard(profile) | {
                "metrics": self.metrics.metrics,
                "awake": bool(self.inhibitor and self.inhibitor.poll() is None),
                "watchFolders": self.folders.refresh.isActive(),
                "startup": self.startup.exists(),
                "port": self.port,
                "seconds": int(time.monotonic() - self.started),
                "online": self.power.state == "online",
                "tray": self.tray.isVisible(),
                "hardware": self.prefs.value("hardware", True, type=bool),
                "daily": self.prefs.value("daily", False, type=bool),
                "background": self.prefs.value("background", False, type=bool),
            }
        if action == "awake":
            if data["enabled"] and (
                not self.inhibitor or self.inhibitor.poll() is not None
            ):
                self.inhibitor = subprocess.Popen(
                    [
                        "systemd-inhibit",
                        "--what=idle:sleep",
                        "--who=CineTrack",
                        "--why=Home streaming",
                        "--mode=block",
                        "cat",
                    ],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                )
            elif not data["enabled"] and self.inhibitor:
                self.inhibitor.stdin.close()
                self.inhibitor = None
            return True
        if action == "startup":
            if self.startup.is_symlink() or (
                self.startup.exists()
                and "X-CineTrack-Managed=true"
                not in self.startup.read_text().splitlines()
            ):
                self.warning.emit("Existing login entry left unchanged.")
                return False
            if data["enabled"]:
                self.startup.parent.mkdir(parents=True, exist_ok=True)

                def quoted(path):
                    return (
                        '"'
                        + str(path)
                        .replace("\\", "\\\\")
                        .replace('"', '\\"')
                        .replace("%", "%%")
                        + '"'
                    )

                cmd = (
                    quoted(sys.executable)
                    + " "
                    + quoted(Path(__file__).resolve().parents[1] / "app.py")
                )
                self.startup.write_text(
                    "[Desktop Entry]\nName=CineTrack\nX-CineTrack-Managed=true\nType=Application\nExec="
                    + cmd
                    + " --background\n"
                )
            elif self.startup.exists():
                self.startup.unlink()
            return True
        if action == "watchFolders":
            self.folders.enable(bool(data["enabled"]))
        if action in ("daily", "background", "hardware", "watchFolders"):
            self.prefs.setValue(action, bool(data["enabled"]))
        elif action == "backup":
            self.backup()
        elif action == "backups":
            folder = DB_PATH.parent / "backups"
            folder.mkdir(exist_ok=True, mode=0o700)
            return QDesktopServices.openUrl(QUrl.fromLocalFile(str(folder)))
        elif action == "exitFullscreen":
            self.exit_fullscreen()
        elif action == "fullscreen":
            self.fullscreen()
        else:
            return False
        return True

    def play(self, item):
        try:
            self.cinema.start(item)
        except Exception:
            logging.exception("Native playback unavailable")
            self.cinema.fail()

    def changed(self):
        self.page.runJavaScript("window.dispatchEvent(new Event('cine-refresh'))")

    def web_fullscreen(self, request):
        request.accept()
        if request.toggleOn():
            self.enter_fullscreen()
        else:
            self.exit_fullscreen()

    def enter_fullscreen(self):
        self.restore_until = 0.0
        if self.isFullScreen():
            return
        if self.cinema.pip:
            self.cinema.mini()
            if self.isFullScreen():
                return
        self.windowed_geometry = self.saveGeometry()
        self.was_maximized = self.isMaximized()
        self.showFullScreen()

    def exit_fullscreen(self):
        if self.windowed_geometry is None and not self.isFullScreen():
            return
        self.windowed_geometry = None
        self.restore_until = time.monotonic() + 2
        self.restore_window()

    def restore_window(self):
        if time.monotonic() < self.restore_until and self.isFullScreen():
            if self.was_maximized:
                self.showMaximized()
            else:
                self.showNormal()

    def changeEvent(self, event):
        super().changeEvent(event)
        # Wayland can acknowledge the earlier fullscreen request after Escape.
        # Defer until Qt has finished applying the compositor's state.
        if (
            event.type() == QEvent.Type.WindowStateChange
            and self.isFullScreen()
            and time.monotonic() < self.restore_until
        ):
            QTimer.singleShot(0, self.restore_window)

    def fullscreen(self):
        if self.isFullScreen():
            self.exit_fullscreen()
        else:
            self.enter_fullscreen()

    def reopen(self):
        self.show()
        if self.isMinimized():
            self.showNormal()
        self.raise_()
        self.activateWindow()
        self.changed()

    def update_sharing(self):
        enabled = bool(self.sharing.address)
        self.sharing_action.setText(
            "Stop TV & phone sharing" if enabled else "Enable TV & phone sharing"
        )
        self.tray.setToolTip(
            "CineTrack · Sharing on" if enabled else "CineTrack · Laptop only"
        )
        self.page.runJavaScript("window.dispatchEvent(new Event('cine-sharing'))")

    def set_sharing(self, enabled):
        if enabled:
            if self.power.state != "online" or self.sharing.address:
                return
            if (
                QMessageBox.question(
                    self,
                    "Share on this network?",
                    "Devices on this network will be able to access CineTrack without a password. Only enable sharing on a trusted home network.",
                    QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                    QMessageBox.StandardButton.No,
                )
                != QMessageBox.StandardButton.Yes
            ):
                return
            if self.power.state != "online":
                return
            self.sharing.start()
            if self.sharing.error:
                self.warning.emit(self.sharing.error)
        else:
            self.sharing.stop()
            self.sessions.refresh()
        self.update_sharing()

    def quit_server(self):
        if not self.sharing.address or (
            QMessageBox.question(
                self,
                "Stop CineTrack?",
                "This ends playback on all connected devices. Quit the server?",
            )
            == QMessageBox.StandardButton.Yes
        ):
            self.exiting = True
            self.close()

    def closeEvent(self, event):
        self.prefs.setValue(
            "geometry",
            self.windowed_geometry
            or (self.cinema.original if self.cinema.pip else self.saveGeometry()),
        )
        if not self.exiting and self.sharing.address:
            background = self.prefs.value("background", False, type=bool)
            if not background:
                box = QMessageBox(self)
                box.setWindowTitle("Close CineTrack")
                box.setText("Keep sharing with TVs and phones?")
                keep = box.addButton("Keep running", QMessageBox.ButtonRole.AcceptRole)
                quit_button = box.addButton(
                    "Quit and stop sharing", QMessageBox.ButtonRole.DestructiveRole
                )
                box.addButton(QMessageBox.StandardButton.Cancel)
                box.exec()
                if box.clickedButton() not in (keep, quit_button):
                    event.ignore()
                    return
                background = box.clickedButton() == keep
            if background:
                event.ignore()
                if self.cinema.item:
                    self.cinema.finish()
                self.page.runJavaScript(
                    "document.querySelectorAll('video').forEach(v=>v.pause())"
                )
                if self.tray.isVisible():
                    self.hide()
                else:
                    self.showMinimized()
                return
        self.prefs.sync()
        self.sessions.timer.stop()
        self.sharing.close()
        self.watch.stop()
        self.power.poll.stop()
        self.cinema.stop()
        if self.inhibitor:
            self.inhibitor.stdin.close()
        self.folders.close()
        self.inspection.close()
        self.cinema.inspect.shutdown(wait=False, cancel_futures=True)
        self.cinema.worker.shutdown(wait=True)
        self.tray.hide()
        event.accept()
        QApplication.quit()
