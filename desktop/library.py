"""Read-only library access and snapshot backups for the desktop."""

import json
import os
import shutil
import sqlite3
import time
from datetime import datetime, timezone
from collections import Counter
from contextlib import closing
from pathlib import Path

from backend.config import DB_PATH


def reader():
    conn = sqlite3.connect(DB_PATH.as_uri() + "?mode=ro", uri=True, timeout=1)
    conn.row_factory = sqlite3.Row
    return closing(conn)


def resolve(kind, item_id, profile, direction=0):
    table = {"movie": "movies", "episode": "episodes"}[kind]
    with reader() as db:
        row = db.execute(f"SELECT * FROM {table} WHERE id=?", (item_id,)).fetchone()
        if (
            not row
            or not db.execute(
                "SELECT id FROM profiles WHERE id=?", (profile,)
            ).fetchone()
        ):
            return None
        if direction and kind == "episode":
            sign, order = (">", "ASC") if direction > 0 else ("<", "DESC")
            row = db.execute(
                f"""SELECT * FROM episodes WHERE series_id=? AND
                (season_number,episode_number) {sign} (?,?)
                ORDER BY season_number {order},episode_number {order} LIMIT 1""",
                (row["series_id"], row["season_number"], row["episode_number"]),
            ).fetchone()
            if not row:
                return None
        progress = db.execute(
            """SELECT position_seconds,completed,watched_at FROM watch_history
            WHERE media_type=? AND media_id=? AND profile_id=? ORDER BY watched_at DESC LIMIT 1""",
            (kind, row["id"], profile),
        ).fetchone()
        settings = dict(db.execute("SELECT key,value FROM settings"))
        start = 0
        if (
            progress
            and not progress["completed"]
            and settings.get("resume_playback") != "false"
        ):
            start = max(0, progress["position_seconds"])
        if start and progress and isinstance(progress["watched_at"], str):
            try:
                then = datetime.fromisoformat(progress["watched_at"])
                if not then.tzinfo:
                    then = then.replace(tzinfo=timezone.utc)
                if (datetime.now(timezone.utc) - then).total_seconds() >= 1800:
                    start = max(0, start - 8)
            except ValueError:
                pass
        return dict(row) | {
            "kind": kind,
            "profile": profile,
            "start": start,
            "auto": settings.get("auto_next_episode", "true") == "true",
            "countdown": settings.get("next_episode_countdown", "15"),
        }


def snapshot(automatic=False):
    folder = DB_PATH.parent / "backups"
    folder.mkdir(mode=0o700, exist_ok=True)
    prefix = "daily" if automatic else "manual"
    name = prefix + time.strftime("-%Y-%m-%d" if automatic else "-%Y-%m-%d-%H%M%S")
    dest = folder / (name + ".db")
    if dest.exists():
        return dest
    temp = dest.with_suffix(".partial")
    with reader() as source, closing(sqlite3.connect(temp)) as target:
        os.chmod(temp, 0o600)
        source.backup(target)
        if target.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("Database check failed")
    temp.replace(dest)
    if automatic:
        for old in sorted(folder.glob("daily-????-??-??.db"))[:-7]:
            old.unlink()
    return dest


def dashboard(profile):
    with reader() as db:
        result = {"folders": [], "months": [], "gaps": [], "duplicates": []}
        for row in db.execute("SELECT name,path FROM media_folders"):
            path = Path(row["path"])
            try:
                free = shutil.disk_usage(path).free if path.is_dir() else None
            except OSError:
                free = None
            result["folders"].append({"name": row["name"], "free": free})
        result["months"] = [
            dict(r)
            for r in db.execute(
                """SELECT substr(watched_at,1,7) AS month,
            count(*) AS titles, sum(completed) AS finished FROM watch_history
            WHERE profile_id=? GROUP BY month ORDER BY month DESC LIMIT 12""",
                (profile,),
            )
        ]
        genres = Counter()
        for record in db.execute(
            """SELECT coalesce(m.genres,t.genres) AS genres
            FROM watch_history h LEFT JOIN movies m ON h.media_type='movie' AND m.id=h.media_id
            LEFT JOIN episodes e ON h.media_type='episode' AND e.id=h.media_id
            LEFT JOIN tv_series t ON e.series_id=t.id WHERE h.profile_id=? AND h.completed=1""",
            (profile,),
        ):
            try:
                values = json.loads(record["genres"] or "[]")
                if isinstance(values, list):
                    genres.update(g for g in values if isinstance(g, str))
            except (ValueError, TypeError):
                continue
        result["genres"] = genres.most_common(5)
        result["duplicates"] = [
            r[0]
            for r in db.execute("""SELECT title FROM movies
            WHERE tmdb_id IS NOT NULL GROUP BY tmdb_id HAVING count(*)>1 ORDER BY title LIMIT 50""")
        ]
        for r in db.execute("""SELECT t.title, e.season_number, group_concat(e.episode_number)
            FROM episodes e JOIN tv_series t ON e.series_id=t.id
            WHERE e.season_number>0 GROUP BY t.id,e.season_number"""):
            numbers = set(map(int, r[2].split(",")))
            missing = sorted(set(range(1, min(1000, max(numbers)))) - numbers)
            if missing:
                result["gaps"].append(
                    f"{r[0]} · S{r[1]} · missing " + ", ".join(map(str, missing[:15]))
                )
        result["art"] = db.execute("""SELECT count(*) FROM (
            SELECT poster_path FROM movies UNION ALL SELECT poster_path FROM tv_series
            ) WHERE coalesce(poster_path,'')=''""").fetchone()[0]
        result["backups"] = len(list((DB_PATH.parent / "backups").glob("*.db")))
        return result


def viewing(profile, guests):
    """Only return guest preferences in aggregate for Movie Night."""
    with reader() as db:
        history = [
            dict(r)
            for r in db.execute(
                """
            SELECT h.media_type AS kind,h.media_id AS id,substr(h.watched_at,1,10) AS day,
            h.completed AS finished, h.position_seconds AS seconds, coalesce(m.genres,t.genres) AS genres
            FROM watch_history h
            LEFT JOIN movies m ON h.media_type='movie' AND h.media_id=m.id
            LEFT JOIN episodes e ON h.media_type='episode' AND h.media_id=e.id
            LEFT JOIN tv_series t ON e.series_id=t.id
            WHERE h.profile_id=? AND (m.id IS NOT NULL OR e.id IS NOT NULL)
            ORDER BY h.watched_at DESC""",
                (profile,),
            )
        ]
        for entry in history:
            try:
                entry["genres"] = json.loads(entry["genres"] or "[]")
            except ValueError:
                entry["genres"] = []
        votes = Counter()
        seen = set()
        for pid in set([profile, *guests]):
            favourite = Counter()
            for row in db.execute(
                """SELECT m.id,m.genres FROM movies m JOIN watch_history h
                ON h.media_type='movie' AND h.media_id=m.id
                WHERE h.profile_id=? AND h.completed=1""",
                (pid,),
            ):
                seen.add(row[0])
                try:
                    values = json.loads(row[1] or "[]")
                    if isinstance(values, list):
                        favourite.update(v for v in values if isinstance(v, str))
                except ValueError:
                    continue
            votes.update(g for g, _ in favourite.most_common(4))
        return {"history": history, "votes": dict(votes), "seen": sorted(seen)}
