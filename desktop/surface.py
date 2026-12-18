"""Paint libVLC frames in Qt so the video and controls share one window."""

import ctypes as c
import time

from PyQt6 import sip
from PyQt6.QtCore import QRect, Qt, pyqtSignal
from PyQt6.QtGui import QImage, QPainter, QLinearGradient, QColor
from PyQt6.QtWidgets import QWidget

# Unlike c_char_p, a void pointer keeps the writable address of VLC's fourcc.
_uint = c.POINTER(c.c_uint)
_format = c.CFUNCTYPE(
    c.c_uint, c.POINTER(c.c_void_p), c.c_void_p, _uint, _uint, _uint, _uint
)


class Surface(QWidget):
    repaint_ready = pyqtSignal()

    def __init__(self, cinema):
        super().__init__()
        self.cinema = cinema
        self.frame = None
        self.aspect = "Original"
        self.repaint_ready.connect(self.update, Qt.ConnectionType.QueuedConnection)

    def attach(self, player):
        import vlc

        self.frame = None
        self.aspect = "Original"
        self.buffers = {}
        self.serial = 0

        @_format
        def setup(opaque, chroma, width, height, pitches, lines):
            w, h = width[0], height[0]
            if not (0 < w <= 8192 and 0 < h <= 8192 and w * h <= 34000000):
                return 0
            c.memmove(chroma, b"RV32", 4)
            pitch = pitches[0] = (w * 4 + 31) & ~31
            rows = lines[0] = (h + 31) & ~31
            buf = c.create_string_buffer(pitch * rows + 31)
            addr = (c.addressof(buf) + 31) & ~31
            self.serial += 1
            opaque[0] = self.serial
            self.buffers[self.serial] = (buf, addr, w, h, pitch)
            return 1

        @vlc.CallbackDecorators.VideoLockCb
        def lock(token, planes):
            planes[0] = self.buffers[token][1]
            return token

        @vlc.CallbackDecorators.VideoDisplayCb
        def display(token, picture):
            _, addr, w, h, pitch = self.buffers[token]
            # VLC reuses this buffer immediately after display returns.
            self.frame = QImage(
                sip.voidptr(addr), w, h, pitch, QImage.Format.Format_RGB32
            ).copy()
            self.repaint_ready.emit()

        @vlc.CallbackDecorators.VideoCleanupCb
        def cleanup(token):
            self.buffers.pop(token, None)

        self.callbacks = (setup, lock, display, cleanup)
        player.video_set_callbacks(lock, None, display, None)
        player.video_set_format_callbacks(setup, cleanup)

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.fillRect(self.rect(), Qt.GlobalColor.black)
        image = self.frame
        if image is None:
            return
        ratio = image.width() / image.height()
        if ":" in self.aspect:
            a, b = self.aspect.split(":")
            ratio = float(a) / float(b)
        width = min(self.width(), int(self.height() * ratio))
        if self.aspect == "Zoom":
            width = max(self.width(), int(self.height() * ratio))
        height = int(width / ratio)
        if self.aspect == "Stretch":
            width, height = self.width(), self.height()
        rect = QRect(
            (self.width() - width) // 2, (self.height() - height) // 2, width, height
        )
        painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
        # Downsample in physical pixels. QPainter's bilinear transform alone
        # discards detail when shrinking a UHD source onto a smaller display.
        pixels = rect.size() * self.devicePixelRatioF()
        if not pixels.isEmpty() and image.width() > pixels.width() * 1.25:
            image = image.scaled(
                pixels,
                Qt.AspectRatioMode.IgnoreAspectRatio,
                Qt.TransformationMode.SmoothTransformation,
            )
        painter.drawImage(rect, image)
        if not self.cinema.top.isHidden():
            gradient = QLinearGradient(0, 0, 0, self.height())
            for at, alpha in (
                (0, 216),
                (0.19, 28),
                (0.32, 0),
                (0.62, 0),
                (0.85, 90),
                (1, 242),
            ):
                gradient.setColorAt(at, QColor(3, 4, 10, alpha))
            painter.fillRect(self.rect(), gradient)

    def mousePressEvent(self, event):
        self.cinema.dismiss()
        self.cinema.chrome(not self.cinema.pip)

    def wheelEvent(self, event):
        volume = self.cinema.volume
        delta = event.angleDelta().y()
        if delta:
            volume.setValue(volume.value() + (5 if delta > 0 else -5))
            self.cinema.show_until = time.monotonic() + 2
            event.accept()

    def mouseDoubleClickEvent(self, event):
        self.cinema.mini() if self.cinema.pip else self.cinema.shell.fullscreen()
