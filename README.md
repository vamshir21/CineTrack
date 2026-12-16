<p align="center">
  <img src="tv/CineTrack-logo.png" alt="CineTrack" width="300">
</p>

<h1 align="center">CineTrack</h1>

<p align="center">
  A home media server for Ubuntu with a native Android TV app and a browser player.
</p>

<p align="center">
  <a href="https://github.com/vamshir21/CineTrack/releases/tag/v5.0.0">Release notes</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/ANDROID_TV.md">TV guide</a> ·
  <a href="TROUBLESHOOTING.md">Troubleshooting</a> ·
  <a href="docs/DEVELOPMENT.md">Development</a>
</p>

![CineTrack desktop showing the featured title and library rows](docs/screenshots/hero_home.jpg)

Keep your movies and shows on your Ubuntu laptop. CineTrack indexes the folders you choose, organizes episodes by season, and streams the files over your home network. Choose the same profile on another screen to pick up where you left off.

## Downloads

| Device | Download | What it does |
| --- | --- | --- |
| Ubuntu laptop | [CineTrack 5.0.0 · .deb](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/cinetrack_5.0.0_all.deb) | Runs the desktop app, library database and streaming server. Targets Ubuntu 26.04. |
| Android TV | [CineTrack TV 3.2.1 · APK](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/CineTrack-TV-3.2.1.apk) | Connects to the laptop. Requires Android TV 8.0 or later. |
| Phone, tablet or browser | Open the LAN address in desktop Settings | Uses the web player without an installation. |

The server and TV client have separate version numbers. Both downloads belong to [release v5.0.0](https://github.com/vamshir21/CineTrack/releases/tag/v5.0.0). [SHA-256 checksums](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/SHA256SUMS)

## Quick start

### 1. Install on Ubuntu

Download the Debian package above. From the folder containing the download, run:

```bash
sudo apt update
sudo apt install ./cinetrack_5.0.0_all.deb
cinetrack
```

You can also launch **CineTrack** from the applications menu. APT installs the runtime dependencies, including VLC and FFmpeg. The web interface is included.

### 2. Add your library

1. Choose an administrator profile and open **Settings → Media Folders**.
2. Add your movie and TV folders. For posters and descriptions, enter a TMDB key under **The Movie Database (TMDB) Integration**.
3. Select **Scan Media Library**. Open **Local Network (LAN) & Profiles** and note the address.

Keep CineTrack running and the laptop awake while streaming. Closing the desktop app stops its server.

### 3. Connect another screen

Install the APK on your TV and select the discovered server. If discovery fails, enter the address from the laptop, including its port. In a browser on the same network, try [cinema.local:8088](http://cinema.local:8088) or the displayed LAN address.

Use CineTrack on a trusted home network. The server listens on the laptop's network interfaces and uses HTTP. Profiles separate viewing history and lists. Keep the service off the public internet.

## Playback

| Feature | How it works |
| --- | --- |
| Desktop | Play locally through VLC or choose browser playback in Settings. Press **F11** for fullscreen. |
| Android TV | Browse with the D-pad, resume an episode, or choose **Surprise me** for an unwatched suggestion. |
| Streaming | Direct playback uses HTTP range requests. FFmpeg handles compatible conversions, thumbnails and text subtitles. |
| Profiles | Continue Watching and My List follow the selected profile. |
| Library | Your files stay in their original folders. CineTrack stores its database and artwork in `~/.cinetrack/`. |

<details>
<summary>More screenshots and TV startup preview</summary>

![Desktop hover card with playback actions](docs/screenshots/hover_card_top10.jpg)
![Web player showing the next episode](docs/screenshots/player_upnext.png)
![Library statistics](docs/screenshots/library_stats.jpg)
![Android TV startup logo animation preview](tv/CineTrack-intro.gif)

</details>

## TV remote

During playback, **OK** pauses or resumes, **Left / Right** skip ten seconds, **Up** opens audio and subtitles, and **Down** opens playback options. **Back** closes an open menu or returns from playback to Home.

See the [Android TV guide](docs/ANDROID_TV.md) for installation, navigation and subtitle settings.

## Project guides

- [Development and packaging](docs/DEVELOPMENT.md) — build either client, run the server and reproduce remote checks.
- [Architecture](docs/MASTER_ARCHITECTURE_GUIDE.md) — playback paths, scanning, storage and API design.
- [Troubleshooting](TROUBLESHOOTING.md) — connection, playback, upgrades and logs.
- [Changelog](CHANGELOG.md) — release history.

## Contributing

[Open an issue](https://github.com/vamshir21/CineTrack/issues) with your server and client versions, device, playback mode and steps to reproduce. For TV issues, include the sequence of remote buttons. Remove private file paths and API keys from logs. Pull requests should describe the change and how you checked it.

## License

CineTrack is distributed under the [MIT License](LICENSE).
