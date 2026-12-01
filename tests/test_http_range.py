"""Regression tests for HTTP byte-range parsing used by the media streamer."""
import unittest

from backend.routers.stream import parse_range_header


class TestByteRangeParsing(unittest.TestCase):
    def test_explicit_range(self):
        self.assertEqual(parse_range_header("bytes=10-19", 100), (10, 19))

    def test_open_ended_range(self):
        self.assertEqual(parse_range_header("bytes=90-", 100), (90, 99))

    def test_suffix_range(self):
        self.assertEqual(parse_range_header("bytes=-10", 100), (90, 99))

    def test_suffix_larger_than_file(self):
        self.assertEqual(parse_range_header("bytes=-200", 100), (0, 99))

    def test_end_is_clamped_to_file_size(self):
        self.assertEqual(parse_range_header("bytes=90-200", 100), (90, 99))

    def test_rejects_start_after_eof(self):
        with self.assertRaises(ValueError):
            parse_range_header("bytes=100-", 100)

    def test_rejects_reversed_range(self):
        with self.assertRaises(ValueError):
            parse_range_header("bytes=20-10", 100)

    def test_rejects_malformed_range(self):
        for value in ("bytes=", "items=0-1", "bytes=a-b", "bytes=--", "bytes=-0"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_range_header(value, 100)

    def test_rejects_multiple_ranges(self):
        with self.assertRaises(ValueError):
            parse_range_header("bytes=0-1,5-6", 100)

    def test_rejects_empty_file(self):
        with self.assertRaises(ValueError):
            parse_range_header("bytes=0-", 0)


if __name__ == "__main__":
    unittest.main()
