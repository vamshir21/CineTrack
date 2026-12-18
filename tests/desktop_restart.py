"""Exercise saved preferences through separate Qt processes and loopback ports."""

import os
import subprocess
import sys
import tempfile
from pathlib import Path


def launch(stage):
    from app import find_available_port, run_backend
    from PyQt6.QtCore import Qt
    from PyQt6.QtWidgets import QApplication
    from PyQt6.QtTest import QTest
    from desktop.window import Window

    app = QApplication([sys.argv[0]])
    app.setApplicationName("CineTrack")
    window = Window(find_available_port(0), run_backend)
    window.show()
    print(
        "Port",
        window.port,
        "off-the-record",
        window.page.profile().isOffTheRecord(),
        flush=True,
    )

    def js(script):
        result = []
        window.page.runJavaScript(script, result.append)
        for _ in range(100):
            QTest.qWait(40)
            if result:
                return result[0]
        raise AssertionError(script)

    def wait_for(condition):
        for _ in range(200):
            if condition():
                return
            QTest.qWait(100)
        raise AssertionError(window.page.url().toString())

    try:
        wait_for(
            lambda: (
                window.power.state == "online" and js("!!document.querySelector('nav')")
            )
        )
        js("localStorage.cinetrack_profile_id='1';location.href='/settings'")
        button = "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Reduce motion'))"
        wait_for(lambda: js("!!" + button))
        select = "document.querySelector('option[value=vlc]').parentElement"
        if stage == "save":
            for label in (
                "Muted YouTube previews",
                "Reduce motion",
                "Hide unwatched episode spoilers",
            ):
                js(button.replace("Reduce motion", label) + ".click()")
            js(
                f"{{ const s={select}; s.value='web';s.dispatchEvent(new Event('change',{{bubbles:true}})) }}"
            )
            wait_for(lambda: js("localStorage.cinetrack_player_mode") == "web")
            window.command({"action": "hardware", "enabled": False})
            js(
                """document.querySelector('button[aria-label="Toggle theme"]').click()"""
            )
            import requests

            wait_for(
                lambda: (
                    requests.get(window.origin + "/api/settings", timeout=2).json()[
                        "theme"
                    ]
                    == "light"
                )
            )
            assert not window.command(
                {"action": "saveUiPreference", "key": "geometry", "value": "bad"}
            )
        wait_for(lambda: js("document.documentElement.dataset.theme === 'light'"))
        expected = ["on", "off", "hide", "web"]
        values = js(
            "[localStorage.cineTrailers,localStorage.cineMotion,localStorage.cineSpoilers,localStorage.cinetrack_player_mode]"
        )
        print(stage, values, flush=True)
        assert values == expected
        assert js(button + ".getAttribute('aria-pressed')") == "true"
        assert js("document.documentElement.classList.contains('quiet')")
        assert js(select + ".value") == "web"
        assert window.prefs.value("hardware", True, type=bool) is False
        assert not window.isFullScreen()
        if stage == "save":
            window.fullscreen()
            wait_for(window.isFullScreen)
        else:
            window.showMaximized()
            wait_for(window.isMaximized)
            window.fullscreen()
            wait_for(window.isFullScreen)
            window.cinema.finish()
            wait_for(lambda: window.isMaximized() and not window.isFullScreen())
            QTest.qWait(800)
            assert window.isMaximized() and not window.isFullScreen()
            QTest.keyClick(window, Qt.Key.Key_Q, Qt.KeyboardModifier.ControlModifier)
            wait_for(lambda: not window.isVisible())
    finally:
        if not window.exiting:
            window.exiting = True
            window.close()
        window.power.cleanup()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root))
    if len(sys.argv) == 2 and os.environ.get("CINETRACK_TEST_HOME") == str(Path.home()):
        launch(sys.argv[1])
    else:
        with tempfile.TemporaryDirectory(prefix="cine-restart-") as folder:
            env = dict(
                os.environ,
                HOME=folder,
                CINETRACK_TEST_HOME=folder,
                XDG_CONFIG_HOME=folder + "/config",
                XDG_CACHE_HOME=folder + "/cache",
                XDG_DATA_HOME=folder + "/data",
            )
            for stage in ("save", "restore"):
                subprocess.run(
                    [sys.executable, __file__, stage],
                    env=env,
                    cwd=root,
                    check=True,
                    timeout=85,
                )
        print("PASS")
