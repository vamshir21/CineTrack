#!/usr/bin/env python3
"""
CineTrack Native Desktop Application.
Runs the FastAPI backend and renders the Netflix-style UI in a native desktop window.
"""

import fcntl
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

# Paths
APP_DIR = Path(__file__).parent.resolve()
ICON_PATH = APP_DIR / "assets" / "icon.png"
VENV_PYTHON = APP_DIR / "venv" / "bin" / "python"
if not VENV_PYTHON.exists():
    VENV_PYTHON = Path(sys.executable)


def find_available_port(preferred=8088, fallback=8089):
    """Find a guaranteed available port to bind to."""
    for port in [preferred, fallback, 8000, 8090, 8091, 8092]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for_server(port, timeout=15):
    """Wait until backend server is ready."""
    import requests

    start = time.time()
    url = f"http://127.0.0.1:{port}/health"
    while time.time() - start < timeout:
        try:
            r = requests.get(url, timeout=1)
            if r.status_code == 200 and r.json().get("status") == "healthy":
                return True
        except Exception:
            pass
        time.sleep(0.3)
    return False


def run_backend(port):
    """Run uvicorn server in a subprocess."""
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind(("127.0.0.1", port))
    cmd = [
        str(VENV_PYTHON),
        "-m",
        "uvicorn",
        "desktop.local:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "--log-level",
        "warning",
    ]
    parent, child = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    parent.setblocking(False)
    try:
        with child:
            process = subprocess.Popen(
                cmd,
                cwd=str(APP_DIR),
                pass_fds=(child.fileno(),),
                env={
                    **os.environ,
                    "CINETRACK_PORT": str(port),
                    "CINETRACK_CONTROL_FD": str(child.fileno()),
                },
            )
    except OSError:
        parent.close()
        raise
    process.control = parent
    return process


def launch_desktop_gui():
    from PyQt6.QtGui import QIcon
    from PyQt6.QtWidgets import QApplication

    from desktop.window import Window

    app = QApplication(sys.argv)
    app.setApplicationName("CineTrack")
    app.setDesktopFileName("cinetrack")
    if ICON_PATH.exists():
        app.setWindowIcon(QIcon(str(ICON_PATH)))
    window = Window(find_available_port(), run_backend)
    if "--background" in sys.argv:
        if not window.tray.isVisible():
            window.showMinimized()
    elif "--fullscreen" in sys.argv:
        window.enter_fullscreen()
    else:
        window.show()
    try:
        return app.exec()
    finally:
        window.sharing.close()
        window.power.cleanup()


def claim_desktop():
    directory = Path.home() / ".cinetrack"
    directory.mkdir(exist_ok=True, mode=0o700)
    path = directory / "desktop.lock"
    lock = path.open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        path.touch()
        lock.close()
        return None
    return lock


def main():
    instance = claim_desktop()
    if instance is None:
        return
    sys.exit(launch_desktop_gui())


if __name__ == "__main__":
    main()
