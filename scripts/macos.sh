#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -d node_modules ]]; then npm ci --ignore-scripts --no-fund; fi
npm run check
npm run build
app=dist/Countdown.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp macos/Info.plist "$app/Contents/"
plutil -lint "$app/Contents/Info.plist"
cp -R build/web "$app/Contents/Resources/"
iconutil -c icns build/Countdown.iconset -o "$app/Contents/Resources/Countdown.icns"
for arch in arm64 amd64; do
  CGO_ENABLED=0 GOOS=darwin GOARCH="$arch" go -C lan build -trimpath -buildvcs=false -ldflags '-s -w' -o "../build/Local-$arch" .
done
lipo -create build/Local-arm64 build/Local-amd64 -output "$app/Contents/MacOS/CountdownLocal"
lipo "$app/Contents/MacOS/CountdownLocal" -verify_arch arm64 x86_64
codesign --force --sign "${COUNTDOWN_SIGN_IDENTITY:--}" --options runtime "$app/Contents/MacOS/CountdownLocal"
for arch in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -target "$arch-apple-macosx13.0" -O -whole-module-optimization \
    -framework AppKit -framework WebKit -framework Security macos/*.swift -o "build/Countdown-$arch"
done
lipo -create build/Countdown-arm64 build/Countdown-x86_64 -output "$app/Contents/MacOS/Countdown"
lipo "$app/Contents/MacOS/Countdown" -verify_arch arm64 x86_64
lipo -info "$app/Contents/MacOS/Countdown"
codesign --force --sign "${COUNTDOWN_SIGN_IDENTITY:--}" --options runtime "$app"
codesign --verify --strict --verbose=2 "$app"
ditto -c -k --keepParent --sequesterRsrc "$app" dist/Countdown-macOS-universal.zip
