"""Run with CineTrack Home open on the primary action and Continue Watching first.

Usage: python3 tv/tools/check_home_remote.py emulator-5574
Uses adb on PATH (or set ADB). Never presses Play or changes the library.
"""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PACKAGE = "com.cinetrack.tv"


def shell(*args):
    adb = [os.getenv("ADB", "adb"), "-s", sys.argv[1], "shell"]
    return subprocess.check_output(adb + list(args), timeout=30, text=True).strip()


def press(key, count=1):
    shell("input", "keyevent", *([str(key)] * count))
    time.sleep(0.5)


def selection(pid):
    xml = shell("uiautomator dump /sdcard/cinetrack-focus.xml >/dev/null && cat /sdcard/cinetrack-focus.xml")
    tree = ET.fromstring(xml[xml.index("<?xml"):xml.index("</hierarchy>") + len("</hierarchy>")])
    labels = [n.get("text") for n in tree.iter("node") if n.get("text")]
    focus = [n.get("content-desc", "") for n in tree.iter("node") if n.get("focused") == "true"]
    if shell("pidof", PACKAGE) != pid or not re.search(r"mCurrentFocus=.*com\.cinetrack\.tv/", shell("dumpsys", "window")):
        raise RuntimeError("CineTrack restarted or left the foreground")
    for row, counter in zip(labels, labels[1:]):
        match = re.fullmatch(r"(\d+)\s*/\s*(\d+)", counter)
        if match and any(f.startswith(row + ",") for f in focus):
            result = row, int(match[1]), int(match[2])
            print(result, flush=True)
            return result
    raise RuntimeError("No focused Home row")


def main():
    pid = shell("pidof", PACKAGE)
    press(20)
    name, _, count = selection(pid)
    if name != "Continue Watching":
        raise RuntimeError("Start on the Home hero with Continue Watching first")
    press(22, count + 5)
    last = name, count, count
    if selection(pid) != last:
        raise RuntimeError("Right did not stop on the last card")
    press(4)
    press(22)
    if selection(pid) != last:
        raise RuntimeError("Sidebar did not restore focus")
    # Count available rows individually, then compare against a rapid burst.
    rows = [name]
    for _ in range(12):
        press(20)
        row = selection(pid)[0]
        if row == rows[-1]:
            break
        rows.append(row)
    else:
        raise RuntimeError("Down did not stop at the last row")
    if len(rows) < 2:
        raise RuntimeError("Need at least two Home rows to verify scrolling")
    press(19, len(rows) - 1)
    if selection(pid) != last:
        raise RuntimeError("Rapid Up lost the selected card")
    press(20, len(rows) - 1)
    if selection(pid)[0] != rows[-1]:
        raise RuntimeError("Rapid Down missed a row")
    press(20, 10)
    if selection(pid)[0] != rows[-1]:
        raise RuntimeError("Down left the bottom row")
    print("PASS", len(rows), "rows, PID", pid)


if __name__ == "__main__":
    main()
