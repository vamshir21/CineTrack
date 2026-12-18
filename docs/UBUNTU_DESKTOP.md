# CineTrack for Ubuntu

The desktop build uses the same media library, profile IDs and progress API as the TV app. Keep only one copy of CineTrack running. Quit any older copy after active streams have finished before starting this build.

## Install or upgrade

From the directory containing the downloaded Ubuntu installer, run the following command. Use the filename of your download if the version differs.

```bash
sudo apt install ./cinetrack_5.0.0+desktop5_all.deb
```

Launch **CineTrack** from the applications menu or run `cinetrack` in a terminal. If you previously used a checkout, its launcher runs the source tree independently of the package. Both use the same library under `~/.cinetrack/`.

## Saved settings

CineTrack remembers the playback engine, browser audio and subtitle preferences, preview and motion toggles, spoiler visibility, library layout and card width on this laptop. These settings survive a restart even if the local port changes. Preferences that were lost before this fix need to be selected once more. Use **Save** on settings panels that offer it.

## Watch

Choose **Settings → Playback → Auto** to use the integrated libVLC player. The browser player and external VLC remain selectable. Right-click a poster to open its actions or use **Tab** and **Enter** to browse. **Space** on a card plays a movie or opens the episode list. Continue Watching resumes on the first click.

| Integrated player | Action |
| --- | --- |
| Space | Pause or resume |
| Left / Right | Seek 10 seconds, or 60 with Shift |
| Up / Down, M | Adjust volume or mute |
| A / S | Select audio or subtitles, adjust sync or load a subtitle file |
| C | Open chapters if the file has them |
| D | Toggle live diagnostics for resolution, frame rate, dropped frames, input rate and buffering |
| N / P | Next or previous episode |
| F / F11 | Toggle full screen |
| Ctrl Q | Quit CineTrack. If sharing is active, confirm before disconnecting devices. |
| Esc | Leave mini-player or return to browsing |
| ? | Show player shortcuts |

Returning to the library from fullscreen playback restores the window controls and the previous normal or maximized state. F11 also leaves fullscreen while browsing.

Use **Options** for speed, aspect ratio and video information. **Mini** shrinks the window. Double-click the video to restore it. Always-on-top behavior depends on the window manager.

Scroll on the video to adjust volume. Press **.** to step one frame. **Options** includes a sleep timer and optional automatic skipping of labelled intros, recaps and credits. For unlabelled episodes, CineTrack looks for repeated opening music in another episode of the same season when FFmpeg supports Chromaprint. It also looks for changing light text on dark backgrounds near the end of a video. These estimates can trigger a manual skip button or an Up Next card. Automatic skipping applies exclusively to named chapters. After a break of at least 30 minutes, resume includes eight seconds of context.

The built-in player opens the original file directly. Hardware decoding defaults to automatic unless you have already chosen a setting. CineTrack scales to the display’s physical pixel size. The Qt video surface still outputs 8 bits per colour channel, so it cannot deliver native 10-bit HDR.

Hover over the timeline, drag it or seek with the arrow keys to preview a frame. The server prepares 48 to 384 frames per title and keeps the latest 128 preview sheets in `~/.cinetrack/stream_cache/storyboards-v1`. The cache includes images from watched media. A file change triggers a rebuild. Nearby detailed frames are fetched at two-second intervals. The time appears immediately, even if a first preview is still being prepared.

**Previous** and **Next** use locally prepared episode files where available. With autoplay enabled, choose **Options → Next episode without countdown** to continue immediately at the end.

When another episode is available, **Up Next** appears at the start of detected credits. Click **Play Now** or **Watch Credits**, or use Left and Right followed by Enter. Escape also cancels autoplay for this episode. Pausing freezes the countdown.

With autoplay on, a labelled final credits chapter starts your configured countdown. If a later scene follows the credits or detection is an estimate, the card offers manual playback and automatic switching waits for the end of the file. When there is no credits marker, the card appears during the final countdown window. The last episode has no card.

Open **Subtitles → Subtitle appearance** to preview text size, colour, background and bottom margin during playback. Save to keep your changes. Bitmap captions and tracks that cannot be converted retain VLC rendering.

Choose **Audio** for Dialogue or Night equalization. Turn on **Normalize volume** for the next video, or reopen **Audio → Apply audio now** to reload at the current position. **Speaker output** offers automatic output for compatible surround systems, stereo, a Dolby Surround mix and headphones. Changing the output briefly reloads playback.

For custom title art, put a PNG under 1.5 MB alongside the movie, for example `Arrival.logo.png` for `Arrival.mkv`. A folder-wide `logo.png` also works. **Settings** offers optional muted YouTube previews for matched titles. These require internet access and are disabled by default.

## My Cinema

Choose a year to see your profile’s viewing summary. The monthly chart uses the last playback date saved for each title. Repeated sessions are not counted separately.

For Movie Night, add guest profiles, narrow the selection by genre, language or runtime and choose **Build queue** or **Surprise me**. Completed movies from any selected profile are excluded. Click a queued title to remove it. **Play queue** starts the integrated player and records progress under the active profile.

## Organize

Open **Settings → Media folders** as an administrator. Choose **Browse** or drop a directory on the Settings window. Confirm the folder and start a scan. Automatic scanning is optional under **Home server**. It watches registered directories and waits for a quiet period before starting a scan.

In **My Library**, combine filters and save them under **Smart collections**. A collection stores the criteria for the current profile on this laptop. It does not copy files. Select **File filters → Inspect movies** to read technical details with FFprobe. Repeat after replacing files or reconnecting a drive. Unchanged files reuse saved results. Choose an issue under **File filters** to see affected movies and their paths. A failed inspection can mean a missing tool or unsupported format. No files are moved or deleted. Language filters use library tags, while the channel, codec, resolution and embedded subtitle filters use the inspection results.

**Ctrl Shift F** toggles cinema controls. Use the arrow keys to navigate focused cards, Enter to open and Space to play. Press F11 for fullscreen.

**Ctrl K** opens search and commands. Example queries include `unwatched Telugu movies under two hours` and `English movies from the 1990s with a rating above 8`. Search matches available metadata. Press **/** for episode search.

## Watch on a phone or TV

CineTrack opens in **Laptop only** mode every time, including at login. A local service on `127.0.0.1` runs your library and player. Other devices cannot connect to it directly. CineTrack does not advertise itself on your network in this mode.

1. On a trusted private network, choose **Phone & TV → Enable sharing** and confirm. Other devices on this network can access CineTrack without a password. Profiles do not restrict access.
2. Scan the QR code with your phone or enter the displayed address on your TV. Compatible TVs can also discover the service automatically.
3. Choose **Stop sharing** from **Phone & TV**, **Home server** or the tray menu. Other devices disconnect and your laptop keeps playing. Sharing also stops when you quit CineTrack or when the app detects that your local network address has changed.

While sharing, choose **Keep running** when you close the window to continue streaming. If the tray is unavailable, the window minimizes. Launch CineTrack again to restore it. **Keep awake** requests a session inhibitor from systemd. The laptop still needs power and connectivity.

## Control other players

Open **Home server → Now playing** while sharing. CineTrack TV 3.3 and browsers using this laptop’s web app report playback once a second. Older TV versions can stream but do not appear here. The quality label comes from the player. HDR appears when the TV reports an HDR transfer format.

Select **Pause**, **Resume** or **Stop** on the device you want. **Remote** opens 10-second skips, a seek slider and an editable device name. Moving the slider previews the time. Press **Seek to** to apply it. Device names are saved on the laptop. Closing a player removes its session. A dropped connection can take several seconds to disappear.

The performance panel samples CPU and network upload for the whole laptop and memory for the library service. The connection count measures distinct network addresses, which can differ from the number of players.

## Backups and recovery

Database snapshots in `~/.cinetrack/backups/` include profile data, history, media paths and settings, which may contain credentials. Keep backups private. Daily snapshots are made at startup and retain seven dates. Manual snapshots are separate. Movies, artwork and desktop-only preferences are outside the database.

To recover a snapshot, fully quit CineTrack and make a separate copy of the complete `~/.cinetrack/` directory. Move the current `cinetrack.db` and any accompanying `cinetrack.db-wal` and `cinetrack.db-shm` files together to a safe location. Copy the desired snapshot into `~/.cinetrack/` as `cinetrack.db` and restart. Verify the profiles and folders before scanning.

## Developer checks

Build with `npm --prefix frontend run build`. Run `venv/bin/python tests/desktop_smoke.py` in a desktop session with VLC, FFmpeg and the project dependencies. This generates a temporary movie, starts a loopback server and exercises the GUI without using your library. Pass `--remote` for a two-player control test or `--power` to the GUI check for sharing and playback isolation tests using a second loopback address and simulated discovery. Run `node --experimental-strip-types --test tests/desktop_catalog.mjs` with Node 22.13 or later for catalog checks.
