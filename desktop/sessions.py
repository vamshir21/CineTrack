"""Current remote sessions, held in memory only. Device aliases stay on the laptop."""

import sqlite3
import json
import time
from PyQt6.QtCore import QTimer
from .library import reader


def title_info(kind, mid):
    with reader() as db:
        if kind == "episode":
            row = db.execute(
                """SELECT t.title, t.poster_path, e.season_number, e.episode_number
                FROM episodes e JOIN tv_series t ON t.id=e.series_id WHERE e.id=?""",
                (mid,),
            ).fetchone()
            if row:
                return {
                    "title": row[0],
                    "poster": row[1],
                    "episode": f"S{row[2]:02d} E{row[3]:02d}",
                }
        else:
            row = db.execute(
                "SELECT title,poster_path FROM movies WHERE id=?", (mid,)
            ).fetchone()
            if row:
                return {"title": row[0], "poster": row[1]}
    return {"title": "Unknown title"}


class Sessions:
    def __init__(self, window):
        self.window = window
        self.rows = {}
        self.timer = QTimer(window)
        self.timer.timeout.connect(self.refresh)
        self.timer.start(250)

    def refresh(self):
        w = self.window
        channel = getattr(w.process, "control", None)
        if not channel or channel.fileno() < 0 or not w.sharing.address:
            self.rows.clear()
        if not channel or channel.fileno() < 0:
            return
        now = time.monotonic()
        for _ in range(128):
            try:
                data = json.loads(channel.recv(4096))
            except OSError:
                break
            if not w.sharing.address:
                continue
            key = data["session"]
            if data.get("closed"):
                self.rows.pop(key, None)
                continue
            old = self.rows.get(key)
            if old and (old["kind"], old["id"]) == (data["kind"], data["id"]):
                meta = old["media"]
            else:
                try:
                    meta = title_info(data["kind"], data["id"])
                except sqlite3.Error:
                    continue
            self.rows[key] = {**data, "seen": now, "media": meta}
        self.rows = {k: v for k, v in self.rows.items() if now - v["seen"] < 7}

    def command(self, data):
        self.refresh()
        prefs = self.window.prefs
        if data["action"] == "sessions":
            return [
                {**r, "alias": prefs.value("devices/" + r["device"], "")}
                for r in self.rows.values()
            ]
        row = self.rows.get(data["session"])
        if not row:
            return False
        action = data["control"]
        if action == "rename":
            prefs.setValue("devices/" + row["device"], data["name"].strip()[:48])
            return True
        if action not in ("pause", "resume", "seek", "stop", "forward", "back"):
            return False
        packet = {"session": data["session"], "action": action}
        if action == "seek":
            packet["seconds"] = max(0, min(int(row["duration"]), int(data["seconds"])))
        try:
            self.window.process.control.send(json.dumps(packet).encode())
            return True
        except OSError:
            return False
