<p align="center">
  <img src="docs/media/banner.svg" width="100%" alt="CineTrack">
</p>

<h1 align="center">Start on your laptop. Pick up on your TV.</h1>

<p align="center">
  CineTrack turns your Ubuntu laptop into a media server for your home.<br>
  Watch your own movies and shows on Android TV or in a browser, with a separate list and viewing history for each profile.
</p>

<p align="center">
  <a href="https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/cinetrack_5.0.0_all.deb"><img src="docs/media/ubuntu.svg" width="40%" alt="Download CineTrack 5.0.0 for Ubuntu (.deb)"></a>
  &nbsp;
  <a href="https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/CineTrack-TV-3.2.1.apk"><img src="docs/media/android-tv.svg" width="40%" alt="Download CineTrack TV 3.2.1 for Android TV (.apk)"></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
  <a href="#tour">Tour</a> &nbsp;·&nbsp;
  <a href="#tv-remote">TV remote</a> &nbsp;·&nbsp;
  <a href="#faq">FAQ</a> &nbsp;·&nbsp;
  <a href="https://github.com/vamshir21/CineTrack/releases/tag/v5.0.0">Release notes</a>
</p>

![CineTrack on Android TV with a featured title and a row of movies](docs/screenshots/android-tv-home.png)

<p align="center">
  <a href="https://github.com/vamshir21/CineTrack/releases"><img alt="Latest GitHub release" src="https://img.shields.io/github/v/release/vamshir21/CineTrack?color=d7082a&amp;label=release"></a>
  <a href="https://github.com/vamshir21/CineTrack/releases"><img alt="Total release asset downloads" src="https://img.shields.io/github/downloads/vamshir21/CineTrack/total?color=394457"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-394457"></a>
</p>

**New in [v5.0.0](CHANGELOG.md)** · Install the Ubuntu server with APT, browse the library with your TV remote, and switch audio or adjust captions during playback. The server and TV app have independent version numbers.

## Quick start

![Media folders connect to the Ubuntu server, which streams over home Wi-Fi to Android TV and web browsers](docs/media/network.svg)

### 1. Start the server

Download the [Ubuntu installer](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/cinetrack_5.0.0_all.deb) and run these commands in the download folder. The package targets **Ubuntu 26.04** with the **Universe** repository enabled and includes the web app.

```bash
sudo apt update
sudo apt install ./cinetrack_5.0.0_all.deb
cinetrack
```

You can also launch **CineTrack** from the applications menu. Keep the laptop awake and the app open while another device is watching.

### 2. Add movies and shows

Choose an administrator profile and open **Settings → Media Folders**. For posters and descriptions, first add a TMDB key under **Settings → The Movie Database (TMDB) Integration**. Then add your folders and select **Scan Media Library**. CineTrack indexes the files where they are.

### 3. Choose a screen

Open **Settings → Stream on Phone & TV** on the laptop. Connect your other devices to the same home network.

| Screen | How to watch |
| --- | --- |
| Android TV 8.0 or later | [Download the APK](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/CineTrack-TV-3.2.1.apk) and [install it on the TV](docs/ANDROID_TV.md#install-and-connect). Select the discovered server. If it doesn't appear, enter the LAN address shown on the laptop. |
| Phone or tablet | Scan the QR code with your camera to open the web player. |
| Another computer | Open [cinema.local:8088](http://cinema.local:8088) or use the displayed LAN address and port. |
| Ubuntu laptop | Play locally with VLC or select the browser player in Settings. Press **F11** for fullscreen. |

**Can't connect?** [Check the server and network](TROUBLESHOOTING.md#tv-or-phone-cannot-find-the-server).

**Already using CineTrack?** [Read the upgrade notes](TROUBLESHOOTING.md#upgrading) · [Download SHA-256 checksums](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/SHA256SUMS)

## Tour

### Resume on another screen

Pause an episode on the laptop. Choose the same profile on the TV and press **OK** on the title in **Continue Watching**. Each profile has its own progress and **My List**, so someone else can start the same series from episode one.

| Ubuntu desktop | Android TV |
| :---: | :---: |
| [![CineTrack desktop library with a featured film and posters](docs/screenshots/hero_home.jpg)](docs/screenshots/hero_home.jpg) | [![Android TV series details with language options and episode summaries](docs/screenshots/android-tv-details.png)](docs/screenshots/android-tv-details.png) |
| Browse posters and manage folders. | Browse seasons and choose an episode. |

### Find something for tonight

On the desktop, **Surprise Me by Vibe** narrows the choices by mood. On TV, **Surprise me** opens an unwatched suggestion so you can read the synopsis before starting it.

<details>
<summary><strong>See library statistics, the next-episode prompt and TV startup animation</strong></summary>

#### Library statistics

![Library dashboard with title counts, storage use and watch time](docs/screenshots/library_stats.jpg)

#### Next episode

![Countdown with Play Now and Watch Credits actions](docs/screenshots/player_upnext.png)

#### TV startup preview

![CineTrack animated wordmark](tv/CineTrack-intro.gif)

The startup sound can be turned off under **Settings → Playback** on the TV.

</details>

## TV remote

| During playback | Action |
| :--- | :--- |
| <kbd>OK</kbd> | Pause or resume |
| <kbd>←</kbd> &nbsp; <kbd>→</kbd> | Skip back or forward 10 seconds |
| <kbd>↑</kbd> | Choose audio, subtitles and caption appearance |
| <kbd>↓</kbd> | Change quality, playback speed or picture size |
| <kbd>Back</kbd> | Close an open menu, or return from playback to Home |

**On Home**, press Left at the first card to open navigation. Right returns to your selected card. Up and Down change rows, and Right stops at the last title.

[Android TV setup and controls](docs/ANDROID_TV.md) · [Troubleshooting](TROUBLESHOOTING.md)

## FAQ

<details>
<summary><strong>Does the laptop need to stay on?</strong></summary>

Yes. The Ubuntu app runs the server and reads your media files. Closing it or putting the laptop to sleep interrupts streaming. Keep external drives mounted while watching.

</details>

<details>
<summary><strong>Where are my files and viewing history stored?</strong></summary>

Your videos stay in the folders you select. CineTrack stores its SQLite database, artwork and stream cache under `~/.cinetrack/` on the laptop. Online metadata lookups contact external services. Back up the data directory before upgrading.

</details>

<details>
<summary><strong>Why does a video play on the laptop but buffer on TV?</strong></summary>

Local VLC playback and the TV's decoder support different formats. CineTrack can use FFmpeg on the laptop to convert a stream. Try **Down → Playback Options → 720p** and check both Wi-Fi quality and laptop CPU usage. Some image-based subtitles cannot be converted to text.

</details>

<details>
<summary><strong>Can I use CineTrack outside my home?</strong></summary>

CineTrack is designed for a trusted home network. Its server uses HTTP and listens on the laptop's network interfaces. Keep it off the public internet. Profiles organize viewing activity and do not provide network access control.

</details>

<details>
<summary><strong>How does CineTrack fit alongside other media centers?</strong></summary>

CineTrack pairs an Ubuntu desktop player and server with a native Android TV app and a browser player. If your setup calls for something else, compare the projects by the devices and playback paths you need.

| If you need… | Explore |
| --- | --- |
| Dedicated clients for devices such as Roku, iOS and webOS | [Jellyfin's client catalog](https://jellyfin.org/downloads/) |
| A server with a documented remote access workflow | [Plex Remote Access](https://support.plex.tv/articles/200289506-remote-access/) |
| A TV interface for local video, music, photos and games | [Kodi's media center](https://kodi.tv/about/) |

</details>

## Development

| Guide | What's inside |
| --- | --- |
| [Build from source](docs/DEVELOPMENT.md) | Ubuntu setup, React development, Debian packaging and TV signing |
| [Architecture](docs/MASTER_ARCHITECTURE_GUIDE.md) | FastAPI, SQLite, VLC, FFmpeg, Compose and Media3 playback paths |
| [Remote navigation check](docs/DEVELOPMENT.md#remote-navigation-check) | Reproduce rapid scrolling, row boundaries and sidebar focus on Android TV |
| [Changelog](CHANGELOG.md) | Release history and upgrade notes |

### Where to help next

- **Device coverage** — share your TV model, Android version, file format and playback results. The [release checks](docs/ANDROID_TV.md#release-checks) cover emulated navigation.
- **Ubuntu installation** — report fresh-install results and any missing dependencies with your Ubuntu version.
- **Accessibility** — suggest improvements to caption readability, focus contrast and remote navigation.

Read the [contribution guide](CONTRIBUTING.md), [report a bug](https://github.com/vamshir21/CineTrack/issues/new?template=bug.yml) or [propose a feature](https://github.com/vamshir21/CineTrack/issues/new?template=feature.yml).

CineTrack is available under the [MIT License](LICENSE).
