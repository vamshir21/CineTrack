"""Desktop SQLite reads and backup checks using a disposable library."""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from desktop import library


class DesktopLibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "cinetrack.db"
        override = patch.object(library, "DB_PATH", self.db)
        override.start()
        self.addCleanup(override.stop)
        with closing(sqlite3.connect(self.db)) as db:
            db.executescript("""
                CREATE TABLE episodes(id,series_id,season_number,episode_number);
                INSERT INTO episodes VALUES(1,4,1,7),(2,4,2,1),(3,5,1,8);
                CREATE TABLE profiles(id);
                INSERT INTO profiles VALUES(1),(2);
                CREATE TABLE settings(key,value);
                CREATE TABLE watch_history(media_type,media_id,profile_id,position_seconds,completed,watched_at);
                INSERT INTO watch_history VALUES('episode',1,1,40,0,100),('episode',1,2,200,1,200);
            """)

    def test_profile_resume(self):
        self.assertEqual(library.resolve("episode", 1, 1)["start"], 40)
        self.assertEqual(library.resolve("episode", 1, 2)["start"], 0)
        self.assertIsNone(library.resolve("episode", 1, 99))

    def test_resume_after_break(self):
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("UPDATE watch_history SET watched_at='2020-01-01T00:00:00'")
            db.commit()
        self.assertEqual(library.resolve("episode", 1, 1)["start"], 32)
        self.assertEqual(library.resolve("episode", 1, 2)["start"], 0)

    def test_episode_boundaries(self):
        self.assertEqual(library.resolve("episode", 1, 1, 1)["id"], 2)
        self.assertEqual(library.resolve("episode", 2, 1, -1)["id"], 1)
        self.assertIsNone(library.resolve("episode", 2, 1, 1))
        self.assertIsNone(library.resolve("episode", 1, 1, -1))

    def test_backups(self):
        manual = library.snapshot()
        daily = library.snapshot(True)
        self.assertNotEqual(manual, daily)
        self.assertEqual(daily, library.snapshot(True))
        self.assertEqual(manual.stat().st_mode & 0o077, 0)
        with closing(sqlite3.connect(manual)) as db:
            self.assertEqual(
                db.execute("SELECT COUNT(*) FROM profiles").fetchone()[0], 2
            )

    def test_inspection_recovery(self):
        from desktop.probe import inspect_file

        movie = self.db.parent / "film.mkv"
        self.assertEqual(inspect_file(movie)["info"]["issue"], "Path unavailable")
        movie.touch()
        self.assertEqual(inspect_file(movie)["info"]["issue"], "Empty file")
        movie.write_bytes(b"clip")
        with patch("desktop.probe.probe", side_effect=StopIteration):
            failed = inspect_file(movie)
            self.assertEqual(failed["info"]["issue"], "No video track")
        with patch("desktop.probe.probe", return_value={"codec": "H264"}) as read:
            record = inspect_file(movie, failed)
            self.assertEqual(inspect_file(movie, record)["info"]["codec"], "H264")
            read.assert_called_once()
            movie.write_bytes(b"new clip")
            inspect_file(movie, record)
            self.assertEqual(read.call_count, 2)
