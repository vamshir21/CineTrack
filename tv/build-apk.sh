#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -f signing.properties ]]; then
    echo "Missing tv/signing.properties. See docs/ANDROID_TV.md for signing or debug builds." >&2
    exit 1
fi
"${GRADLE_BIN:-gradle}" assembleRelease --no-daemon
cp app/build/outputs/apk/release/app-release.apk CineTrack-TV.apk
echo "Ready: tv/CineTrack-TV.apk"
