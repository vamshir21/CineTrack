# Android TV

[Download CineTrack TV 3.2.1](https://github.com/vamshir21/CineTrack/releases/download/v5.0.0/CineTrack-TV-3.2.1.apk) · [Ubuntu setup](../README.md#quick-start)

The TV app streams from the Ubuntu server. Both devices need access to the same network. The minimum Android version is 8.0 (API 26).

## Install and connect

1. Transfer the APK to the TV using USB or a file transfer app. Open it with a file manager and allow that installer to install apps if prompted. Developers with an authorized ADB connection can run `adb install -r CineTrack-TV-3.2.1.apk`.
2. Start CineTrack on Ubuntu. Look up the LAN address in **Settings → Local Network (LAN) & Profiles**.
3. Open CineTrack TV. Choose the discovered server or enter the LAN address manually. Dismiss the keyboard and press Down to reach **Connect Server**.
4. Choose your profile. Use the same profile on the laptop to share playback progress.

![Featured row with the selected movie outlined in white](screenshots/android-tv-home.png)

## Control playback from the laptop

TV 3.3.0 adds playback control from CineTrack Desktop 5. Enable sharing on the laptop, start a movie or episode on TV, then open **Home server → Now playing** on the laptop. You can pause, resume, seek or stop that player. Use **Remote** to give each screen a recognizable name. Stopping a title returns the TV to browsing. Only enable sharing on a trusted network.

## Remote controls

| Button | Home | Playing a title |
| --- | --- | --- |
| Left / Right | Move between titles. Left from the first card opens navigation. Right stops at the last card. | Seek backward or forward by 10 seconds. |
| Up / Down | Change rows. Up from the first row reaches the featured actions. | Up opens audio and subtitles. Down opens playback options. |
| OK | Resume in Continue Watching or open title details in other rows. | Pause or resume. |
| Back | Open navigation from the content area. | Close the current menu, or go directly to Home. |

Use **Right** from the Home sidebar item to return to the selected card. **Surprise me** opens the details of an unwatched suggestion. If there are no eligible titles, the action is hidden.

## Choose an episode

Open a series from the library. Select a season, move down to the episode list and press **OK** on an episode to play it.

![Series details with the season selector and episode list](screenshots/android-tv-details.png)

## Tune playback

- **Audio & subtitles** lists tracks present in the file. Choose **Off** to disable subtitles. Change the size, colour, background or vertical position of text captions during playback.
- **Playback options** offers quality, speed, Fit, Zoom and Stretch. A lower resolution can reduce network traffic but increases work on the server. Image-based subtitles may be unavailable during transcoding.
- Press **Left** or **Right** to seek ten seconds. Hold to browse cached previews, then release to settle on the new position. Previews are approximate until the detailed frame arrives. The first playback of a title may show just the timestamp while the cache builds. In **Playback options**, choose **Previous** or **Next** to switch episodes. CineTrack prepares adjacent track lists in advance. With autoplay enabled, **Next episode without countdown** starts the next episode as soon as this one ends. Network and decoder startup can still take time.
- **Up Next** appears at detected credits when another episode is available. Use Left or Right and OK to choose **Play Now** or **Watch Credits**. Back also dismisses the card and cancels autoplay for this episode.
- With autoplay on, a labelled final credits chapter starts a 12-second countdown. Pause freezes it. Estimated credits and credits followed by another scene offer manual switching, with autoplay at the end of the file. Without a marker, the card appears during the final 12 seconds, capped at one third of a short episode.
- **Playback options → Diagnostics** shows direct or server playback, video format, audio channels, buffer duration, rebuffer events and dropped frames.
- Use **Auto** or **Original** with the updated server to preserve the original video. The player tries direct playback first when audio processing is off. If needed, the server can repackage the original video with AAC audio. If the TV cannot decode that video, choose a resolution such as **1080p** for an H.264 conversion. Selecting a fixed resolution can reduce quality even if it matches the source. **Stereo**, **5.1** and **Normalize** request a server MP4 stream. A 5.1 mix requires a source with at least six channels and compatible output hardware. Other sources stay stereo in this mode.
- When a skip prompt appears, press **OK** to skip that section. **Auto-skip chapters** applies only to explicitly named chapters. Repeated opening music and likely credit rolls can also trigger optional prompts. Detection depends on the media and the server’s FFmpeg build.
- **Settings → Playback** controls startup sound, autoplay and playback defaults. The startup sound is enabled by default.
- **Settings → Connection** lets you switch profiles or servers and refresh the library.

## Release checks

TV 3.2.1 was exercised on an Android TV 14 emulator at 1280 × 720. Continue Watching was checked with 0, 1, 4, 12 and 20 entries, including incomplete episode metadata. Checks covered repeated presses past the final card, rapid vertical navigation, sidebar return, Settings entry and the server field. Hardware decoding and remote layouts vary by device.

[Reproduce the navigation check](DEVELOPMENT.md#remote-navigation-check) · [Fix connection or playback problems](../TROUBLESHOOTING.md)
