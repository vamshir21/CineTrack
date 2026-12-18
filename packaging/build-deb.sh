#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(python3 -c 'from backend import __version__; print(__version__)')+desktop5
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
app="$stage/usr/share/cinetrack"
out="release/cinetrack_${version}_all.deb"

npm --prefix frontend run build
mkdir -p release "$stage/DEBIAN" "$app/frontend" "$stage/usr/bin"
install -Dm644 LICENSE "$stage/usr/share/doc/cinetrack/copyright"
install -Dm644 app.py "$app/app.py"
install -Dm644 assets/icon.png "$app/assets/icon.png"
install -Dm644 assets/icon.svg "$stage/usr/share/icons/hicolor/scalable/apps/cinetrack.svg"
install -Dm644 cinetrack.desktop "$stage/usr/share/applications/cinetrack.desktop"
find backend desktop -type f -name '*.py' -exec cp --parents '{}' "$app/" \;
cp -R frontend/dist "$app/frontend/"
cat > "$stage/usr/bin/cinetrack" <<'LAUNCH'
#!/bin/sh
exec /usr/bin/python3 /usr/share/cinetrack/app.py "$@"
LAUNCH
chmod 755 "$stage/usr/bin/cinetrack"
cat > "$stage/DEBIAN/control" <<CONTROL
Package: cinetrack
Version: $version
Architecture: all
Section: video
Priority: optional
Maintainer: CineTrack contributors <vamshir21@users.noreply.github.com>
Homepage: https://github.com/vamshir21/CineTrack
Depends: python3 (>= 3.10), python3-fastapi (>= 0.100), python3-uvicorn, python3-pydantic (>= 2), python3-sqlalchemy (>= 2), python3-requests, python3-websockets, python3-zeroconf, python3-pyqt6, python3-pyqt6.qtwebengine, python3-vlc, vlc, ffmpeg
Recommends: avahi-daemon, avahi-utils
Description: Desktop media library and home streaming server
 Browse local movies and series, manage profiles and stream to
 web browsers and Android TV devices on your home network.
CONTROL
chmod -R go-w "$stage"
chmod 755 "$stage"
dpkg-deb --root-owner-group --build "$stage" "$out"
