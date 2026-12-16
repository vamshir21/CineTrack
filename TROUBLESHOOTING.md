# Troubleshooting CineTrack

## The laptop app will not start

Run `cinetrack` in a terminal to see startup output. For a source install use `./launch-cinetrack.sh` in the project folder. The packaged release targets Ubuntu 26.04 with the Universe repository enabled. Install with `sudo apt install ./cinetrack_5.0.0_all.deb` so APT resolves dependencies.

If a source installation previously created `~/.local/share/applications/cinetrack.desktop`, it can take precedence over the system launcher. Inspect its `Exec` line. Move the old shortcut aside if it still points to a checkout you no longer use.

## TV or phone cannot find the server

1. Leave CineTrack open on Ubuntu. Confirm the address under **Settings → Local Network (LAN) & Profiles**.
2. On the laptop, visit `http://127.0.0.1:8088/health`. Substitute the displayed port if 8088 was busy. A healthy server returns `{"status":"healthy"}`.
3. Try the displayed numeric LAN address from another device. If it works but `cinema.local` fails, use the numeric address or check Avahi and multicast support.
4. Check that neither device is isolated on guest Wi-Fi. The laptop firewall must allow the selected TCP port from the home network.

## Library or Continue Watching is empty

Choose the same profile on both screens. In the administrator profile on Ubuntu, check that external drives are mounted and readable. Add the folders under **Settings → Media Folders** and run **Scan Media Library**. Then refresh the TV library. Continue Watching is hidden when there are no eligible entries.

For missing artwork, check the TMDB key in Settings and the laptop's internet connection. Local playback does not require downloading a new copy of the video.

## Playback or subtitles fail

- Check that the file still exists and plays in VLC on the laptop.
- For remote playback, check `ffmpeg -version` and `ffprobe -version` on Ubuntu. Try **Auto** first, then **720p** in TV playback options.
- Press Up in the TV player and select an available text subtitle track. Scanned image subtitles may not convert to WebVTT.
- If only one file fails, include its video, audio and subtitle formats in the issue report.

## Upgrading

Close the app before upgrading. Back up `~/.cinetrack/`, especially `cinetrack.db`. Install the new Debian package with APT. On TV, open the new release APK and choose **Update**. A signature mismatch usually means a debug build or a different signing key. Uninstalling the old client clears its local connection and playback preferences.

## Reporting a problem

[Open a GitHub issue](https://github.com/vamshir21/CineTrack/issues). Include your Ubuntu and TV versions, the selected player, which screen was open and the exact remote presses. Desktop logs are in `~/.cinetrack/cinetrack.log`. For a connected Android TV device, `adb logcat -b crash -d` shows recent crash entries. Redact API keys, personal paths and private addresses before sharing.
