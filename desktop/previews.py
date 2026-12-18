"""Per-title timeline cache. Network callbacks never block the playback thread."""

from collections import OrderedDict
from PyQt6.QtCore import Qt, QTimer, QUrl
from PyQt6.QtGui import QPixmap
from PyQt6.QtNetwork import QNetworkRequest


class Previews:
    def __init__(self, player):
        self.player = player
        self.frames = OrderedDict()
        self.sheet = None
        self.requests = {}
        self.queue = []
        self.retry = QTimer(player)
        self.retry.setSingleShot(True)
        self.retry.timeout.connect(self.load_sheet)

    def reset(self):
        self.retry.stop()
        active, self.requests = self.requests, {}
        for reply in active.values():
            reply.abort()
        self.frames.clear()
        self.queue.clear()
        self.sheet = None
        self.player.still.clear()

    def start(self, position):
        self.attempts = 0
        self.load_sheet()
        self.fetch(position // 2000 * 2)

    def load_sheet(self):
        self.attempts += 1
        self.request(None)

    def fetch(self, second):
        if second is None:
            return
        self.queue = [
            t
            for t in (second, second + 10, second - 10, second + 2, second - 2)
            if 0 <= t * 1000 < self.player.duration
            and t not in self.frames
            and t not in self.requests
        ]
        self.advance()

    def advance(self):
        if self.queue and not any(key is not None for key in self.requests):
            self.request(self.queue.pop(0))

    def request(self, second):
        p = self.player
        if not p.item:
            return
        path = f"{p.item['kind']}/{p.item['id']}"
        route = (
            f"storyboard/{path}" if second is None else f"thumbnail/{path}?t={second}"
        )
        reply = p.network.get(
            QNetworkRequest(QUrl(f"{p.shell.origin}/api/stream/{route}"))
        )
        self.requests[second] = reply

        def done():
            reply.deleteLater()
            if self.requests.get(second) is not reply:
                return
            del self.requests[second]
            image = QPixmap()
            if not reply.error().value and image.loadFromData(reply.readAll()):
                if second is None:
                    if (
                        image.width() == 2560
                        and 270 <= image.height() <= 2160
                        and image.height() % 90 == 0
                    ):
                        self.sheet = image
                else:
                    self.frames[second] = image
                    if len(self.frames) > 64:
                        self.frames.popitem(last=False)
                if p.preview_bucket is not None:
                    self.paint(p.preview_bucket)
                    p.place_preview(p.preview_bucket * 1000)
            elif (
                second is None
                and self.attempts < 4
                and reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute)
                == 202
            ):
                self.retry.start(3500)
            self.advance()

        reply.finished.connect(done)

    def paint(self, second):
        p = self.player
        image = self.frames.get(second)
        if image is not None:
            self.frames.move_to_end(second)
        elif self.sheet and p.duration:
            count = 16 * (self.sheet.height() // 90)
            cell = min(count - 1, second * 1000 * count // p.duration)
            image = self.sheet.copy(cell % 16 * 160, cell // 16 * 90, 160, 90)
        elif self.frames:
            near = min(self.frames, key=lambda t: abs(t - second))
            if abs(near - second) <= 8:
                image = self.frames[near]
        if (
            image is None
            and p.video.frame is not None
            and abs(p.position - second * 1000) < 3000
        ):
            image = QPixmap.fromImage(p.video.frame)
        p.still.setVisible(image is not None)
        if image is not None:
            p.still.setPixmap(
                image.scaled(
                    p.still.size(),
                    Qt.AspectRatioMode.KeepAspectRatio,
                    Qt.TransformationMode.SmoothTransformation,
                )
            )
