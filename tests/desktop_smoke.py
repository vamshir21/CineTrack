"""Run with venv/bin/python tests/desktop_smoke.py after building the UI."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
import requests
from pathlib import Path

if __name__ != "__main__":
    raise SystemExit("Run this GUI check as a separate process")
root = Path(__file__).resolve().parents[1]
os.chdir(root)
sys.path.insert(0, str(root))
sandbox = tempfile.TemporaryDirectory(prefix="cine-gui-")
folder = Path(sandbox.name)
os.environ.update(
    HOME=str(folder),
    XDG_CONFIG_HOME=str(folder / "config"),
    XDG_CACHE_HOME=str(folder / "cache"),
    XDG_DATA_HOME=str(folder / "data"),
)
ffmpeg = shutil.which("ffmpeg") or next(
    Path(sys.prefix).glob("lib/python*/site-packages/static_ffmpeg/bin/linux/ffmpeg")
)
clip = folder / "example.mkv"
subtitle = folder / "example.srt"
subtitle.write_text("1\n00:00:00,300 --> 00:00:35,000\nCineTrack test captions\n")
chapters = folder / "chapters.txt"
chapters.write_text(""";FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=14000
title=Intro
[CHAPTER]
TIMEBASE=1/1000
START=14000
END=40000
title=Movie
""")
subprocess.run(
    [
        str(ffmpeg),
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "smptebars=size=640x360:rate=24",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=channel_layout=stereo",
        "-i",
        str(subtitle),
        "-i",
        str(chapters),
        "-map_chapters",
        "3",
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-map",
        "1:a",
        "-map",
        "2:s",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-c:s",
        "srt",
        "-metadata:s:a:0",
        "language=eng",
        "-metadata:s:a:1",
        "language=tel",
        "-t",
        "40",
        str(clip),
    ],
    check=True,
)
subtitle.unlink()
from PyQt6.QtWidgets import QApplication
from PyQt6.QtCore import Qt
from PyQt6.QtTest import QTest
from backend.database import init_db, SessionLocal
from backend.models import Movie, WatchHistory
from desktop.window import Window
from desktop.library import snapshot
from app import wait_for_server, find_available_port, run_backend

init_db()
with SessionLocal() as db:
    db.add(
        Movie(
            title="Beyond the stars",
            file_path=str(clip),
            overview="An isolated playback test.",
            runtime=75,
            genres='["Adventure"]',
            vote_average=8.5,
        )
    )
    db.commit()
port = find_available_port(0)


remote = f"http://127.0.0.2:{port}"


def test():
    app = QApplication(sys.argv)
    global w, application
    application = app
    from PyQt6.QtGui import QIcon

    app.setWindowIcon(QIcon(str(root / "assets/icon.png")))
    w = Window(port, run_backend)
    w.resize(960, 600)
    w.show()
    w.activateWindow()
    w.raise_()

    def js(script):
        out = []
        w.page.runJavaScript(script, out.append)
        for _ in range(60):
            QTest.qWait(50)
            if out:
                return out[0]
        raise RuntimeError(script)

    def until(predicate):
        for _ in range(100):
            if predicate():
                return
            QTest.qWait(100)
        raise AssertionError("Timed out at " + w.page.url().toString())

    import socket

    def assert_private():
        assert not w.sharing.address and wait_for_server(port, 1)
        with socket.socket() as check:
            assert check.connect_ex(("127.0.0.2", port)) != 0

    until(lambda: w.power.state == "online")
    assert wait_for_server(port, 1)
    until(lambda: js("Boolean(document.querySelector('nav'))"))
    print("agent", js("navigator.userAgent"))
    js("localStorage.cinetrack_profile_id='1';location.reload()")
    QTest.qWait(1000)
    until(lambda: js("Boolean(document.querySelector('.hero-copy button'))"))
    assert js(
        "document.querySelector('nav').scrollWidth <= document.documentElement.clientWidth"
    )
    assert_private()
    assert not discovery.called
    if "--browser" in sys.argv:
        from PyQt6.QtWebEngineCore import (
            QWebEngineProfile,
            QWebEnginePage,
            QWebEngineSettings,
        )
        from PyQt6.QtWebEngineWidgets import QWebEngineView
        from PyQt6.QtCore import QUrl
        from unittest.mock import patch
        from PyQt6.QtWidgets import QMessageBox

        with patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
        ):
            w.sharing_action.trigger()
        client = QWebEngineView()
        profile = QWebEngineProfile(client)
        page = QWebEnginePage(profile, client)
        client.setPage(page)
        client.settings().setAttribute(
            QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False
        )
        client.setUrl(QUrl(remote))
        client.show()

        def browser(script):
            out = []
            page.runJavaScript(script, out.append)
            until(lambda: bool(out))
            return out[0]

        until(lambda: browser("Boolean(document.querySelector('nav'))"))
        browser("localStorage.cinetrack_profile_id='1';location.reload()")
        QTest.qWait(1200)
        until(lambda: browser("Boolean(document.querySelector('.hero-copy button'))"))
        browser("document.querySelector('.hero-copy button').click()")
        until(lambda: bool(w.sessions.rows))
        key = next(iter(w.sessions.rows))

        def row():
            return w.sessions.rows.get(key, {})

        def send(action):
            assert w.command(dict(action="remote", session=key, control=action))

        print("browser connected", row())
        until(lambda: row().get("state") == "playing")
        send("pause")
        until(lambda: row().get("state") == "paused")
        send("resume")
        until(lambda: row().get("state") == "playing")
        send("stop")
        until(lambda: not w.sessions.rows)
        assert not browser("Boolean(document.querySelector('video'))")
        client.close()
        page.deleteLater()
        QTest.qWait(100)
        w.set_sharing(False)
        w.close()
        print("Browser player pause, resume and stop PASS")
        return
    if "--remote" in sys.argv:
        import json
        import threading
        from unittest.mock import patch
        from PyQt6.QtWidgets import QMessageBox
        from websockets.sync.client import connect
        from backend.models import TVSeries, Episode

        with SessionLocal() as db:
            db.add(TVSeries(id=1, title="Test series"))
            db.add(
                Episode(
                    id=1,
                    series_id=1,
                    season_number=3,
                    episode_number=12,
                    file_path=str(clip),
                )
            )
            db.commit()
        with patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
        ):
            w.sharing_action.trigger()
        js("location.href='/server'")
        until(lambda: js("document.body?.innerText.includes('Now playing')"))
        endpoint = remote.replace("http://", "ws://") + "/api/desktop/player"

        def simulate(name, kind, commands):
            with connect(endpoint, open_timeout=5, proxy=None) as link:
                state = dict(
                    device=name.replace(" ", "-"),
                    name=name,
                    client="tv",
                    kind=kind,
                    id=1,
                    state="playing",
                    position=72 if kind == "movie" else 48,
                    duration=100,
                    width=3840,
                    height=2160,
                    hdr=True,
                )
                for _ in range(120):
                    link.send(json.dumps(state))
                    try:
                        packet = json.loads(link.recv(timeout=0.4))
                    except TimeoutError:
                        continue
                    action = packet["action"]
                    commands.append(action)
                    if action == "stop":
                        return
                    if action == "pause":
                        state["state"] = "paused"
                    if action == "resume":
                        state["state"] = "playing"
                    if action == "seek":
                        state["position"] = packet["seconds"]
                    if action == "forward":
                        state["position"] += 10
                    if action == "back":
                        state["position"] -= 10

        first, second = [], []
        for args in [
            ("Living Room TV", "movie", first),
            ("Bedroom TV", "episode", second),
        ]:
            threading.Thread(target=simulate, args=args, daemon=True).start()

        def appears(text):
            until(lambda: js(f"document.body.innerText.includes('{text}')"))

        for text in [
            "Living Room TV",
            "Bedroom TV",
            "S03 E12",
            "72%",
            "48%",
            "4K",
            "HDR",
        ]:
            appears(text)
        print("Two live sessions, metadata and progress PASS")

        def press(label, room="Living Room TV"):
            script = f"Array.from(document.querySelectorAll('article')).find(el=>el.textContent.includes('{room}'))"
            target = f"Array.from({script}.querySelectorAll('button')).find(el=>el.textContent.includes('{label}'))"
            until(lambda: js(f"Boolean({target})"))
            js(target + ".click()")
            QTest.qWait(300)

        press("Pause")
        appears("Resume")
        assert first == ["pause"] and not second
        press("Resume")
        press("Remote")
        press("+10 s")
        appears("82%")
        press("−10 s")
        appears("72%")
        js(
            """(()=>{const el=document.querySelector('article input[type=range]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'32');el.dispatchEvent(new Event('input',{bubbles:true}))})()"""
        )
        press("Seek to")
        appears("32%")
        press("Stop")
        until(lambda: not js("document.body.innerText.includes('Living Room TV')"))
        assert (
            first == ["pause", "resume", "forward", "back", "seek", "stop"]
            and not second
        )
        press("Stop", "Bedroom TV")
        until(lambda: not w.sessions.rows)
        assert second == ["stop"]
        w.set_sharing(False)
        assert_private()
        w.close()
        print("Pause, resume, seek, skip, stop, per-device isolation and cleanup PASS")
        return
    if "--power" in sys.argv:
        from unittest.mock import patch
        from PyQt6.QtWidgets import QMessageBox

        pid = w.process.pid

        def press(label):
            script = f"Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('{label}'))"
            until(lambda: js(f"Boolean({script})"))
            js(script + ".click()")
            QTest.qWait(300)

        press("Phone & TV")
        assert js(
            "document.querySelector('dialog[open]').innerText.includes('Laptop only')"
        )
        assert_private()
        with patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.No
        ):
            press("Enable sharing")
        assert_private()
        with patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
        ):
            press("Enable sharing")
        until(lambda: js("Boolean(document.querySelector('dialog[open] img'))"))
        assert js(f"document.body.innerText.includes('{remote}')")
        assert requests.get(remote + "/health", timeout=4).ok
        until(lambda: discovery.return_value.register_service.called)
        press("Stop sharing")
        assert_private()
        until(lambda: discovery.return_value.close.called)
        js("document.querySelector('dialog[open] button[aria-label]').click()")
        QTest.qWait(250)
        js("document.querySelector('.hero-copy button').click()")
        until(lambda: w.cinema.ready)
        player = w.cinema.player
        with patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
        ):
            w.sharing_action.trigger()
        live = socket.create_connection(("127.0.0.2", port), timeout=3)
        live.sendall(b"GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n")
        with live.makefile("rb") as stream:
            assert b"200" in stream.readline()
            size = 0
            while (line := stream.readline()) != b"\r\n":
                assert line
                if line.lower().startswith(b"content-length:"):
                    size = int(line.split(b":")[1])
            assert b"healthy" in stream.read(size)
            position = w.cinema.position
            w.sharing_action.trigger()
            assert_private()
            assert not stream.read(1)
        live.close()
        until(lambda: w.cinema.position > position + 500)
        assert w.process.pid == pid and w.cinema.player is player
        print(
            "Sharing off by default, QR, cancel, enable, remote disconnect and uninterrupted playback PASS"
        )
        w.close()
        return
    js("window.dispatchEvent(new Event('cine-menu'))")
    QTest.qWait(350)
    assert js("!!document.querySelector('dialog[open] input')")
    js("document.querySelector('dialog[open]').close()")
    for expected in (True, False):
        js(
            "window.dispatchEvent(new KeyboardEvent('keydown',{key:'F',ctrlKey:true,shiftKey:true}))"
        )
        QTest.qWait(100)
        assert js("document.documentElement.classList.contains('cinema')") == expected
    w.resize(1360, 850)
    QTest.qWait(400)
    print(
        "stats",
        js(
            "window.prompt('cinetrack-native',JSON.stringify({action:'dashboard',profile:1}))"
        ),
    )
    js("document.querySelector('.hero-copy button').click()")
    QTest.qWait(2800)
    c = w.cinema
    print("player", c.ready, c.duration, c.position, c.title.text())
    assert c.ready and c.duration > 30000

    print(
        c.video.geometry(),
        c.video.isVisible(),
        c.player.has_vout(),
        c.player.get_xwindow(),
    )
    frame = c.video.grab().toImage().scaled(60, 35)
    print("frame colours", len({frame.pixel(x, 10) for x in range(60)}))
    assert len({frame.pixel(x, 10) for x in range(60)}) > 5
    assert len(c.tracks("audio")) >= 3 and len(c.tracks("sub")) >= 2
    print("tracks", c.tracks("audio"), c.tracks("sub"), c.player.video_get_size(0))
    assert c.player.video_get_size(0) == (640, 360)
    from PyQt6.QtWidgets import QPushButton
    from PyQt6.QtCore import QPoint

    def click(name, choice=None):
        c.chrome(True)
        c.show_until = time.monotonic() + 3
        button = next(b for b in c.findChildren(QPushButton) if b.text() == name)
        assert button.isVisible() and button.isEnabled(), name
        QTest.mouseClick(button, Qt.MouseButton.LeftButton)
        if choice:
            menu = c.panel
            assert menu, choice
            target = next(
                menu.item(i)
                for i in range(menu.count())
                if choice in menu.item(i).text()
            )
            menu.scrollToItem(target)
            QTest.qWait(80)
            QTest.mouseClick(
                menu.viewport(),
                Qt.MouseButton.LeftButton,
                pos=menu.visualItemRect(target).center(),
            )
            QTest.qWait(100)
        print("click", name, choice or "")

    c.chrome(True)
    until(lambda: c.skip_marker.isVisible())
    click("Skip intro  ›")
    until(lambda: c.position >= 13800)
    c.seek(2000)
    click("Audio", "Telugu")
    click("Subtitles", "Track 1")
    click("Audio", "Dialogue")
    assert c.sound == "Dialogue"
    click("Audio", "Night")
    assert c.sound == "Night"
    click("Audio", "Original")
    click("Options", "1.25×")
    assert c.player.get_rate() == 1.25
    click("Options", "1×")
    click("Options", "Zoom")
    assert c.video.aspect == "Zoom"
    click("Options", "Original")
    from PyQt6.QtCore import QTimer
    from PyQt6.QtWidgets import QDialogButtonBox, QComboBox

    def save_style():
        dialog = app.activeModalWidget()
        if dialog:
            dialog.findChild(QComboBox).setCurrentIndex(2)
            dialog.findChild(QDialogButtonBox).button(
                QDialogButtonBox.StandardButton.Save
            ).click()

    QTimer.singleShot(520, save_style)
    click("Subtitles", "Subtitle appearance")
    assert w.prefs.value("captionSize", type=int) == 12
    until(lambda: c.captions.label.isVisible())
    assert "CineTrack test captions" in c.captions.label.text()
    click("Options", "Live diagnostics")
    until(lambda: c.diagnostics.isVisible() and "Dropped" in c.diagnostics.text())
    QTest.keyClick(c, Qt.Key.Key_D)
    assert c.diagnostics.isHidden()

    def accept_dialog():
        modal = app.activeModalWidget()
        if modal:
            print("dialog", modal.windowTitle())
            modal.accept()

    for button, choice in (
        ("Options", "Playback information"),
        ("Options", "Keyboard shortcuts"),
        ("Audio", "Adjust sync"),
        ("Subtitles", "Adjust sync"),
    ):
        QTimer.singleShot(480, accept_dialog)
        click(button, choice)
    for button, choice, pref in (
        ("Audio", "Normalize volume", "normalize"),
        ("Options", "Auto-skip", "binge"),
    ):
        for value in (True, False):
            click(button, choice)
            assert w.prefs.value(pref, type=bool) == value
    click("Options", "Chapters")
    assert c.panel.count() >= 2
    QTest.keyClick(c.panel, Qt.Key.Key_Return)
    QTest.qWait(200)
    click("Options", "Next frame")
    until(lambda: c.toggle.text() == "Resume")
    click("Resume")
    until(lambda: c.toggle.text() == "Pause")
    click("Options", "Sleep timer")
    assert c.panel and "Pause in" in c.panel.item(0).text()
    QTest.keyClick(c.panel, Qt.Key.Key_Return)
    QTest.qWait(100)
    assert c.sleep.isActive()
    c.sleep.stop()
    click("Mute")
    click("Unmute")
    click("Pause")
    QTest.qWait(550)
    click("Resume")
    click("Full screen")
    QTest.qWait(400)
    assert w.isFullScreen()
    click("Full screen")
    QTest.qWait(400)
    click("+10 s")
    QTest.qWait(600)
    click("−10 s")
    QTest.qWait(500)
    until(lambda: c.previews.sheet is not None)
    c.scrub(27000)
    assert c.still.isVisible() and not c.still.pixmap().isNull()
    assert c.still.text() == ""
    c.hide_preview()
    QTest.mousePress(
        c.timeline, Qt.MouseButton.LeftButton, pos=QPoint(c.timeline.width() // 5, 8)
    )
    until(
        lambda: (
            c.preview.isVisible()
            and c.still.pixmap() is not None
            and not c.still.pixmap().isNull()
        )
    )
    QTest.mouseRelease(
        c.timeline, Qt.MouseButton.LeftButton, pos=QPoint(c.timeline.width() // 5, 8)
    )
    QTest.qWait(600)
    assert 6500 < c.position < 11000, c.position
    QTest.qWait(800)
    assert c.player.audio_get_track() == c.tracks("audio")[-1][0]
    assert c.active_subtitle() == c.tracks("sub")[-1][0]
    click("Mini")
    QTest.qWait(400)
    assert c.pip and w.width() < 600
    c.back()
    QTest.qWait(400)
    assert not c.pip and w.width() >= 960
    QTest.keyClick(c, Qt.Key.Key_Right)
    QTest.qWait(1200)
    print("seek", c.position)
    assert c.position > 10000
    QTest.keyClick(c, Qt.Key.Key_Space)
    QTest.qWait(600)
    assert c.toggle.text() == "Resume"
    click("Full screen")
    until(w.isFullScreen)
    t = time.monotonic()
    QTest.keyClick(c, Qt.Key.Key_Escape)
    print("stop seconds", time.monotonic() - t)
    QTest.qWait(800)
    assert w.stack.currentWidget() == w.web
    assert not w.isFullScreen()
    assert not (w.windowFlags() & Qt.WindowType.FramelessWindowHint)
    with SessionLocal() as db:
        print("progress", db.query(WatchHistory).one().position_seconds)
    w.inspection.start()
    QTest.qWait(1600)
    print("probe", w.inspection.state)
    assert w.inspection.state["catalog"][1]["codec"] == "H264"
    assert js("document.body.innerText.includes('Continue Watching')")
    js("document.querySelector('.hero-copy button').click()")
    QTest.qWait(2100)
    print("resume", c.position)
    assert c.position > 10000
    w.showMaximized()
    until(w.isMaximized)
    click("Full screen")
    until(w.isFullScreen)
    click("←  Back")
    until(
        lambda: (
            w.stack.currentWidget() == w.web
            and w.isMaximized()
            and not w.isFullScreen()
        )
    )
    w.showNormal()
    QTest.qWait(500)

    def press(label):
        script = f"Array.from(document.querySelectorAll('button')).find(b=>!b.disabled && b.textContent.includes('{label}'))"
        until(lambda: js(f"Boolean({script})"))
        js(script + ".click()")
        QTest.qWait(180)
        print("clicked", label)

    for path in ["library", "cinema", "settings", "server"]:
        js("location.href='/" + path + "'")
        QTest.qWait(1800)
        print(path, js("document.body.innerText.slice(0,210)"))
        if path == "cinema":
            press("Build queue")
            assert js(
                "Boolean(document.querySelector('[title=\"Remove from queue\"]'))"
            )
            js("document.querySelector('[title=\"Remove from queue\"]').click()")
            press("Surprise me")
            press("Play queue")
            until(lambda: c.player is not None and c.ready)
            click("←  Back")
            QTest.qWait(600)
        if path == "settings":
            for label in (
                "Muted YouTube previews",
                "Reduce motion",
                "Hide unwatched episode spoilers",
            ):
                for expected in ("true", "false"):
                    press(label)
                    assert (
                        js(
                            f"Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('{label}')).getAttribute('aria-pressed')"
                        )
                        == expected
                    )
        if path == "library":
            js(
                "Array.from(document.querySelectorAll('button')).find(x=>x.innerText.toLowerCase()==='list').click()"
            )
            QTest.qWait(500)
            assert js("document.body.innerText.includes('360p')")
            press("File filters")
            suspended = clip.with_suffix(".disconnected")
            clip.rename(suspended)
            press("Inspect movies")
            press("Path unavailable")
            until(lambda: js("document.body.innerText.includes('example.mkv')"))
            suspended.rename(clip)
            press("Reset")
            press("Inspect movies")
            until(
                lambda: js(
                    "document.body.innerText.includes('360p') && !document.body.innerText.includes('files need attention')"
                )
            )
            print("Library recovered after file returned")
    assert js("document.body.innerText.includes('Server memory')")
    from unittest.mock import patch
    from PyQt6.QtWidgets import QFileDialog, QMessageBox

    for label, pref in (
        ("Hardware decoding", "hardware"),
        ("Daily on startup", "daily"),
    ):
        for state in (False, True) if pref == "hardware" else (True, False):
            press(label)
            until(lambda: w.prefs.value(pref, False, type=bool) == state)
    backupfile = folder / "preferences.json"
    with patch.object(
        QFileDialog, "getSaveFileName", return_value=(str(backupfile), "")
    ):
        press("Export preferences")
        until(backupfile.exists)
    w.prefs.setValue("captionSize", 9)
    with (
        patch.object(
            QFileDialog, "getOpenFileName", return_value=(str(backupfile), "")
        ),
        patch.object(
            QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
        ),
    ):
        press("Import preferences")
        until(lambda: w.prefs.value("captionSize", type=int) == 12)
    w.command({"action": "watchFolders", "enabled": True})
    QTest.qWait(200)
    assert w.folders.refresh.isActive()
    w.command({"action": "watchFolders", "enabled": False})
    assert not w.folders.refresh.isActive()
    assert snapshot().exists()
    assert w.command({"action": "startup", "enabled": True})
    assert w.startup.is_file() and folder in w.startup.parents
    w.command({"action": "startup", "enabled": False})
    assert not w.startup.exists()
    from backend.models import TVSeries, Episode
    from desktop.library import resolve

    with SessionLocal() as db:
        db.add(TVSeries(id=1, title="Test series"))
        for num in (1, 2):
            file = folder / f"ep{num}.mkv"
            if num == 1:
                chapters.write_text(""";FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=22000
title=Story
[CHAPTER]
TIMEBASE=1/1000
START=22000
END=40000
title=End Credits
""")
                subprocess.run(
                    [
                        str(ffmpeg),
                        "-v",
                        "error",
                        "-i",
                        str(clip),
                        "-i",
                        str(chapters),
                        "-map",
                        "0",
                        "-map_chapters",
                        "1",
                        "-c",
                        "copy",
                        str(file),
                    ],
                    check=True,
                )
            else:
                shutil.copyfile(clip, file)
            db.add(
                Episode(
                    id=num,
                    series_id=1,
                    season_number=1,
                    episode_number=num,
                    title=f"Chapter {num}",
                    file_path=str(file),
                )
            )
        db.commit()
    w.play(resolve("episode", 1, 1))
    until(lambda: c.ready)
    for name, num in (("Next", 2), ("Previous", 1)):
        engine = c.engine
        assert c.prepared
        click(name)
        until(lambda: c.ready and c.item["id"] == num)
        assert c.engine is engine
    card = c.up_next
    until(lambda: any(m[2] == "credits" for m in c.segments))
    until(lambda: card.art.pixmap() is not None and not card.art.pixmap().isNull())
    assert not card.isVisible()
    c.seek(22500)
    until(card.isVisible)
    assert c.position < 25000 and card.heading.text().startswith("UP NEXT IN")
    assert card.series.text() == "Test series" and "Chapter 2" in card.episode.text()
    click("Pause")
    until(lambda: c.toggle.text() == "Resume")
    left = card.left
    QTest.qWait(1100)
    assert left == card.left
    QTest.keyClick(c, Qt.Key.Key_Right)
    QTest.keyClick(c, Qt.Key.Key_Return)
    assert card.dismissed and not card.isVisible()
    click("Resume")
    click("Full screen")
    until(w.isFullScreen)
    c.seek(c.duration - 1500)
    until(lambda: c.player is None)
    assert not w.isFullScreen()
    print("Watch Credits cancels autoplay")

    def play_first():
        item = resolve("episode", 1, 1)
        item.update(start=0, countdown="2", auto=True)
        w.play(item)
        until(lambda: c.ready and any(m[2] == "credits" for m in c.segments))

    play_first()
    c.segments = [(22000, 30000, "credits", "chapter")]
    w.prefs.setValue("binge", True)
    c.seek(22500)
    until(card.isVisible)
    assert card.heading.text() == "UP NEXT"
    QTest.qWait(2500)
    assert c.item["id"] == 1 and c.position < 30000
    c.seek(31000)
    until(lambda: not card.isVisible())
    assert c.item["id"] == 1
    w.prefs.setValue("binge", False)
    c.segments = []
    c.item["countdown"] = "10"
    until(card.isVisible)
    click("Play Now")
    until(lambda: c.ready and c.item["id"] == 2)
    assert not card.isVisible() and card.next_item is None
    play_first()
    c.seek(22500)
    until(card.isVisible)
    until(lambda: c.ready and c.item["id"] == 2)
    print("Credit countdown, fallback, final episode and post-credit scene passed")
    play_first()
    click("Options", "Next episode without countdown")
    c.seek(c.duration - 1800)
    until(lambda: c.ready and c.item["id"] == 2)
    click("Audio", "Normalize volume")
    click("Audio", "Apply audio now")
    until(lambda: c.ready)
    assert "--audio-filter=normvol" in c.engine_options
    click("Audio", "Speaker output")
    c.panel.setCurrentRow(2)
    QTest.keyClick(c.panel, Qt.Key.Key_Return)
    until(lambda: c.ready and "--stereo-mode=5" in c.engine_options)
    click("←  Back")
    QTest.qWait(300)
    with patch.object(
        QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes
    ):
        w.sharing_action.trigger()
    assert w.sharing.address == "127.0.0.2"
    w.prefs.setValue("background", True)
    w.close()
    QTest.qWait(400)
    assert wait_for_server(port, 1)
    # Existing TV clients read the profile-scoped home feed and request byte ranges.
    home = requests.get(
        remote + "/api/library/home", headers={"X-Profile-ID": "1"}, timeout=4
    ).json()
    assert any(
        row["progress"]["position"] > 10 for row in home["rails"]["continue_watching"]
    )
    video = requests.get(
        remote + "/api/stream/movie/1", headers={"Range": "bytes=0-255"}, timeout=5
    )
    assert video.status_code == 206 and video.content == clip.read_bytes()[:256]
    assert (
        requests.get(remote + "/api/stream/tracks/movie/1", timeout=5).json()[
            "media_info"
        ]["width"]
        == 640
    )
    print("TV home, tracks and range playback passed with window closed")
    w.reopen()
    w.exiting = True
    w.close()
    print("PASS")


from unittest.mock import patch

try:
    with (
        patch("desktop.sharing.lan_address", return_value="127.0.0.2"),
        patch("zeroconf.Zeroconf") as discovery,
    ):
        test()
finally:
    if "w" in globals():
        w.cinema.stop()
        w.sharing.close()
        w.power.cleanup()
    sandbox.cleanup()
