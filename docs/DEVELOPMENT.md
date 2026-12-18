# Development and packaging

## Ubuntu desktop and server

The packaged release targets Ubuntu 26.04. For a source checkout, install Python 3 with venv, VLC, FFmpeg, Avahi and a current Node.js 22 release (22.12 or later) with npm.

```bash
sudo apt install git python3 python3-venv vlc ffmpeg avahi-daemon avahi-utils
git clone https://github.com/vamshir21/CineTrack.git
cd CineTrack
./install.sh
./launch-cinetrack.sh
```

The installer creates `venv/`, installs dependencies, runs `npm ci` from the frontend lockfile, builds the browser interface and registers a user launcher. Keep the checkout in place after installation.

For live development, close the desktop process and run these commands in separate terminals from the repository root:

```bash
./venv/bin/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8088 --reload
```

```bash
npm --prefix frontend run dev
```

Vite proxies `/api` to port 8088. Use the backend address for the TV. See `/docs` on the running server for its OpenAPI interface.

**Checks:** use `./venv/bin/python -m unittest discover tests` for the Python suite and `npm --prefix frontend run build` for the production web build.

After building the frontend, run the Ubuntu GUI checks in a desktop session. The restart check saves preferences, exits the application and opens it on another loopback port. The playback check includes returning from fullscreen with Escape, Back and the end of an episode. Both use disposable libraries.

```bash
./venv/bin/python tests/desktop_restart.py
./venv/bin/python tests/desktop_smoke.py
```

### Build a Debian package

```bash
npm --prefix frontend ci
./packaging/build-deb.sh
```

The script builds the frontend and stages only the launcher, icons, Python sources and compiled web assets. It takes the version from `backend/__init__.py` and writes the package to `release/`. APT handles runtime dependencies. No virtual environment or personal database is bundled.

## Android TV client

Open `tv/` in Android Studio or use Gradle on PATH. The release toolchain uses Gradle 9.6, Android SDK platform 37 and Java 17 bytecode. Configure `ANDROID_HOME` or an untracked `tv/local.properties`. For a debug APK:

```bash
gradle -p tv assembleDebug
adb install -r tv/app/build/outputs/apk/debug/app-debug.apk
```

After building, run the episode credit timing checks from the repository root. These exercise the compiled Kotlin logic for labelled credits, estimated credits, post-credit scenes, manual dismissal and the fallback window.

```bash
classes=tv/app/build/intermediates/built_in_kotlinc/debug/compileDebugKotlin/classes
stdlib=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib" -name 'kotlin-stdlib-2*.jar' -print -quit)
java -ea -cp "$classes:$stdlib" tests/UpNextTest.java
```

Use a separate emulator for debug builds when a production APK with a different signature is installed. To reach a server running on the emulator host, enter `10.0.2.2:8088`.

For a signed build, create a private `tv/signing.properties` with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Resolve relative keystore paths from `tv/`. Keep the keystore and signing properties outside Git. Set `GRADLE_BIN` if Gradle is not on PATH, then run `./tv/build-apk.sh`. The output is `tv/CineTrack-TV.apk`. Android updates require the original signing key.

### Remote navigation check

Start the app on an authorized emulator, choose a profile with Continue Watching and at least one other row, and leave focus on the primary Home action. Find the device serial with `adb devices`, then run:

```bash
python3 tv/tools/check_home_remote.py emulator-5574
```

Replace the example serial as needed. The script checks the foreground activity and process, compares single presses with rapid bursts, and verifies sidebar restoration and row boundaries. It ends at the last row. For an empty Continue Watching list, check manually that the next nonempty row receives focus.

## Release checklist

1. Update the server version, changelog, download URLs and any changed TV version labels. Increment the TV version code when distributing a new APK.
2. Build both artifacts, inspect the Debian control fields and verify the APK signature with Android build tools.
3. Exercise the release APK on Android TV. Include a row of episodes missing optional metadata.
4. Generate `SHA256SUMS` for both published filenames. Tag the release commit and attach the two downloads and checksums to the same GitHub release.
