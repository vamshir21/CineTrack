"""Opt-in monitoring for changes inside registered media directories."""

import os
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from PyQt6.QtCore import QFileSystemWatcher, QObject, QTimer, pyqtSignal

from .library import reader


class FolderMonitor(QObject):
    found = pyqtSignal(object)
    message = pyqtSignal(str)

    def __init__(self, shell):
        super().__init__(shell)
        self.origin = shell.origin
        self.cancel = threading.Event()
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.watcher = QFileSystemWatcher(self)
        self.message.connect(shell.warning.emit)
        self.found.connect(self.sync)
        self.scan = QTimer(self)
        self.scan.setSingleShot(True)
        self.scan.timeout.connect(lambda: self.worker.submit(self.request_scan))
        self.watcher.directoryChanged.connect(lambda: self.scan.start(15000))
        self.refresh = QTimer(self)
        self.refresh.setInterval(60000)
        self.refresh.timeout.connect(self.discover)
        self.busy = False
        self.offline = set()

    def enable(self, on):
        if on:
            self.refresh.start()
            self.discover()
        else:
            self.refresh.stop()
            self.scan.stop()
            if self.watcher.directories():
                self.watcher.removePaths(self.watcher.directories())

    def discover(self):
        if self.busy:
            return
        self.busy = True
        self.worker.submit(self.walk)

    def walk(self):
        directories = set()
        offline = set()
        try:
            with reader() as db:
                roots = [
                    Path(row[0]) for row in db.execute("SELECT path FROM media_folders")
                ]
            for root in roots:
                if not root.is_dir():
                    offline.add(str(root))
                    continue
                for directory, _, _ in os.walk(root):
                    if self.cancel.is_set():
                        return
                    directories.add(directory)
        finally:
            if not self.cancel.is_set():
                self.found.emit((directories, offline))

    def sync(self, state):
        self.busy = False
        if not self.refresh.isActive():
            return
        directories, offline = state
        old = set(self.watcher.directories())
        if old - directories:
            self.watcher.removePaths(list(old - directories))
        if directories - old and self.watcher.addPaths(list(directories - old)):
            self.message.emit(
                "Some folders could not be watched. Scan manually from Settings."
            )
        if self.offline.intersection(directories):
            self.scan.start(15000)
        self.offline = offline

    def request_scan(self):
        try:
            requests.post(
                self.origin + "/api/scanner/scan", timeout=3
            ).raise_for_status()
            self.message.emit("Media folders changed. Checking for new titles.")
        except requests.RequestException:
            self.message.emit("Automatic scan failed. Retry in Settings.")

    def close(self):
        self.cancel.set()
        self.enable(False)
        self.worker.shutdown(wait=False, cancel_futures=True)
