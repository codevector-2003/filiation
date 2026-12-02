# The desktop app

A native window showing the interface in [`internal/ui`](../internal/ui), in the same process and with no port open. It opens the same library `fil` uses. D24 and D25 in [`docs/DECISIONS.md`](../docs/DECISIONS.md) say why it is built this way.

This is its own Go module, and the one place cgo is allowed.

## Build and run

| System | Needs | Command |
| --- | --- | --- |
| Windows | WebView2, present on Windows 10 and 11 | `go build -tags desktop,production -ldflags "-H windowsgui" -o Filiation.exe .` |
| macOS | Xcode command line tools | `CGO_LDFLAGS="-framework UniformTypeIdentifiers" go build -tags desktop,production -o Filiation .` |
| Linux | `libgtk-3-dev`, `libwebkit2gtk-4.1-dev` | `go build -tags desktop,production,webkit2_41 -o Filiation .` |

Put `fil` beside the app: assistants connected from the AI assistants screen are given its full path.

The screens need no separate build step: they are plain files in `internal/ui/assets`, embedded in the binary.

## The Windows installer

`installer/build.ps1 -Version <version>` builds `fil.exe` and `Filiation.exe` for 64-bit Windows
and compiles `installer/filiation.iss` with Inno Setup 6 into
`installer/Output/Filiation-Setup-<version>-windows-amd64.exe`. It installs Inno Setup with
Chocolatey when missing. The release workflow attaches the installer to each release, and every
pull request's desktop build keeps one as a download. D37 in [`docs/DECISIONS.md`](../docs/DECISIONS.md)
says what it does and why.

## The macOS installer

`installer/build-macos.sh <version>` builds `fil` and the app for Apple silicon and Intel, joins
each pair with `lipo`, and puts them in one `Filiation.app`, with `fil` in `Contents/MacOS` beside
the app's own executable. It signs the bundle ad hoc and puts it on a disk image,
`installer/Output/Filiation-<version>-macos-universal.dmg`, beside a link to Applications. It needs
a Mac with the Xcode command line tools, and takes about a minute. The oldest macOS it runs on is
the oldest the Go toolchain supports (12 with Go 1.26), read from the built `fil`. The release
workflow attaches it to each release, and every desktop build keeps one as a download. D39 in
[`docs/DECISIONS.md`](../docs/DECISIONS.md) says what it does and why.

The icon is `installer/icon-macos.svg`, the Windows tile shrunk to Apple's grid. After changing
it, pack it again:

```sh
qlmanage -t -s 1024 -o . installer/icon-macos.svg
mkdir icon.iconset
for s in 16 32 128 256 512; do
  sips -z $s $s icon-macos.svg.png --out icon.iconset/icon_${s}x${s}.png
  sips -z $((s*2)) $((s*2)) icon-macos.svg.png --out icon.iconset/icon_${s}x${s}@2x.png
done
iconutil -c icns icon.iconset -o installer/filiation.icns
rm -r icon.iconset icon-macos.svg.png
```
