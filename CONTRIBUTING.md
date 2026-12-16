# Contributing to CineTrack

A reproducible bug report, a correction to the setup guide, or a remote layout that works better on a particular TV are all useful contributions.

## Report a problem

[Search existing issues](https://github.com/vamshir21/CineTrack/issues) before [opening a report](https://github.com/vamshir21/CineTrack/issues/new/choose). Include the **server version** and, if applicable, **TV app version**. They have independent release numbers.

- For navigation issues, describe the starting screen, focused item, row length, and buttons in order. For example, “Home → Resume → Down → Right five times in a four-title row → Down.”
- For playback issues, include the client, playback mode, container, codecs, and whether switching to 720p changes the result.
- For scanning issues, provide a small example folder tree with fictional filenames.

Remove personal paths, network addresses, API keys and private media from screenshots and logs.

## Propose a change

1. Read the [development guide](docs/DEVELOPMENT.md) and set up only the client or service you need.
2. Branch from `main`. Keep behavior changes, packaging work and documentation in focused commits.
3. Run the checks relevant to your change. For a TV navigation fix, include the steps you tried on an emulator or physical device. For an interface change, add before and after screenshots where possible.
4. Update any affected setup instructions, shortcuts or API notes. Open a pull request describing what changed and what remains unverified.

Keep signing files, personal configuration, local databases and build artifacts out of Git. Installers belong on the [releases page](https://github.com/vamshir21/CineTrack/releases).
