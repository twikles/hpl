# HPL for Windows

The HPL application runs on Windows next to the League of Legends client. **Access is by invitation
only until Riot Games approves the project.**

## Install

1. Download [HPL-setup.exe](https://github.com/twikles/hpl/releases/latest/download/HPL-setup.exe).
2. The installer is not code-signed, so Windows SmartScreen may warn you. Choose "More info", then
   "Run anyway", only if you downloaded the file from the link above.
3. The installer is in French and installs for your Windows user only. The app language can be
   changed to English in Settings.
4. In Settings, paste the invitation link you were given, or enter your access key.

By default HPL starts with Windows and stays in the notification area. Both can be changed in
Settings. HPL checks for new versions; update packages are signed and verified by the app.

## Import during champion select

Runes, summoner spells and item set can be imported on request, or automatically if you turn
automatic import on (off by default). HPL names its rune page and item set `HPL · …` and only
rewrites those. It never replaces or deletes a rune page of yours: with no free slot, it leaves your
pages as they are and tells you.

## Your data

Notes, followed friends and settings stay on your PC, in `%APPDATA%\fr.hpl.app`; daily logs are in
`%LOCALAPPDATA%\fr.hpl.app\logs`. What the app sends to the server is described in the
[privacy policy](https://twikles.github.io/hpl/privacy.html).

## Uninstall

Uninstall HPL from Windows settings. To remove the remaining data, also delete the two folders above,
and `Videos\HPL` if you used recording.

## Build from source

```sh
npm ci --prefix app/ui
cargo check -p hpl-app          # on Linux: webkit2gtk-4.1, gtk3, ayatana-appindicator, rsvg
cd app/src-tauri && npx @tauri-apps/cli@2.13.1 build   # on Windows: builds the installer
```

HPL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone
officially involved in producing or managing Riot Games properties. Riot Games, and all associated
properties are trademarks or registered trademarks of Riot Games, Inc.
