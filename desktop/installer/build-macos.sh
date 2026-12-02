#!/usr/bin/env bash
# Builds the macOS installer: Filiation.app, with fil inside it, for Apple
# silicon and Intel in one universal bundle, on a disk image to drag to
# Applications (D39). Used by CI for pull requests and releases, and by hand:
#
#   desktop/installer/build-macos.sh 0.4.5
#
# Needs a Mac with the Xcode command line tools. Prints the disk image's path.
set -euo pipefail

version=${1:?usage: build-macos.sh <version>}
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
build="$here/build/macos"
out="$here/Output"
app="$build/Filiation.app"
dmg="$out/Filiation-$version-macos-universal.dmg"

rm -rf "$build"
mkdir -p "$build" "$out"

# Hard rule 4: fil is one static binary, no cgo.
for arch in arm64 amd64; do
  (cd "$root" && CGO_ENABLED=0 GOOS=darwin GOARCH=$arch \
    go build -trimpath -ldflags "-s -w -X main.Version=$version" -o "$build/fil-$arch" ./cmd/fil)
done

# The oldest macOS the app runs on is the oldest the Go toolchain supports;
# the desktop shell is built for the same, and Info.plist says so. Never
# below Big Sur, the first with the UniformTypeIdentifiers framework.
minos=$(otool -l "$build/fil-arm64" | awk '/LC_BUILD_VERSION/ {f=1} f && $1 == "minos" {print $2; exit}')
case "$minos" in ""|10.*) minos=11.0 ;; esac
export MACOSX_DEPLOYMENT_TARGET=$minos

# The desktop shell is the one place cgo is allowed (D24). Go passes the right
# -arch to clang, so both build on either kind of Mac. Wails v2 does not link
# UniformTypeIdentifiers, which the Xcode 26 SDK needs.
for arch in arm64 amd64; do
  (cd "$root/desktop" && CGO_ENABLED=1 GOOS=darwin GOARCH=$arch \
    CGO_LDFLAGS="-framework UniformTypeIdentifiers" \
    go build -trimpath -tags desktop,production -ldflags "-s -w -X main.version=$version" -o "$build/Filiation-$arch" .)
done

mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
lipo -create -output "$app/Contents/MacOS/Filiation" "$build/Filiation-arm64" "$build/Filiation-amd64"
# fil sits beside the app's own executable: assistants connected from the AI
# assistants screen are given its full path (filCommand in desktop/main.go).
lipo -create -output "$app/Contents/MacOS/fil" "$build/fil-arm64" "$build/fil-amd64"
cp "$here/filiation.icns" "$app/Contents/Resources/filiation.icns"
printf 'APPL????' > "$app/Contents/PkgInfo"

# Never change CFBundleIdentifier: macOS keys the app's permissions and
# preferences to it.
cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Filiation</string>
  <key>CFBundleDisplayName</key><string>Filiation</string>
  <key>CFBundleIdentifier</key><string>io.github.codevector-2003.filiation</string>
  <key>CFBundleExecutable</key><string>Filiation</string>
  <key>CFBundleIconFile</key><string>filiation</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>$minos</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.reference</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSHumanReadableCopyright</key><string>Apache License 2.0</string>
</dict>
</plist>
EOF
plutil -lint "$app/Contents/Info.plist" >/dev/null

# Signed ad hoc, not with a Developer ID, and not notarised (D39): Apple
# silicon runs nothing unsigned, and lipo's output must be signed again.
# Inside out: fil first, then the bundle that seals it. No hardened runtime,
# which would forbid the WebAssembly compilers (SQLite, PDFium) their
# executable memory without an entitlement.
codesign --force --sign - --timestamp=none "$app/Contents/MacOS/fil"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"

# The disk image: the app and a link to Applications to drag it onto.
stage="$build/dmg"
mkdir -p "$stage"
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
rm -f "$dmg"
# hdiutil now and then fails with "Resource busy" on CI runners; try again.
for try in 1 2 3; do
  if hdiutil create -quiet -volname "Filiation $version" -srcfolder "$stage" \
    -fs HFS+ -format UDZO -ov "$dmg"; then
    break
  fi
  [ "$try" = 3 ] && { echo "hdiutil failed" >&2; exit 1; }
  sleep 5
done

echo "$dmg"
