# TShocker

**Self-hosted Terraria dedicated server manager for Windows (TShock & tModLoader).**

TShocker v7.0.0 wraps a complete headless Terraria dedicated server runtime, live console, player & ban moderation, world manager, configuration studio, online Steam Workshop modpack browser, and GitHub auto-updater into a single Windows desktop app that lives quietly in the system tray.

## What's Included

- **Self-hosted dedicated servers (zero popup terminals)** — Manage both **TShock** (`Pryaxis/TShock`) and **tModLoader** (`tModLoader/tModLoader`) dedicated servers directly inside the app. Every server process, archive extraction, and helper command runs headless with `windowsHide: true`, piping live output directly into the built-in **Console** tab.
- **Dedicated Modpacks tab** — Browse live **Steam Workshop modpack collections** (`appid=1281930`) with cover art, favorites, views, tags, last-updated timestamps, and full per-mod metadata inspection. Built-in **Install modpack** and **Update to latest modpack** buttons sync `.tmod` files from local Steam libraries and/or portable silent **SteamCMD**, plus direct local `.tmod` file import and optional in-memory SteamCMD login.
- **One-click Terraria dedicated server updater** — Checks official GitHub Releases for both **TShock** (matched Terraria version) and **tModLoader**, installs portable **.NET 9** if missing, stops running servers gracefully to save worlds, updates binaries while preserving worlds/configs/mods, and restarts automatically.
- **Built-in GitHub auto-updater** — Checks `youngtoaster/TShocker` Releases for new Windows `.exe` installers, displays release notes, streams download progress inside the app, and launches the installer to update and relaunch cleanly.
- **Live in-app progress dock** — Every download, extraction, server update, modpack sync, and app update reports live percentage, MB transferred, speed, ETA, and current file inside the collapsible bottom progress dock (with cancel support).
- **Windows system tray** — Closing the window hides TShocker to the notification tray so servers stay running in the background. Right-click the tray icon to restore, check updates, toggle Start with Windows, open data folder, or cleanly stop servers and quit.
- **Full TShock management suite** — World & visual map, regions, warps, backups, players & bans, accounts & groups, permissions, config/SSC editors, plugins & `packages.json` generator, REST API explorer, and live remote TShock proxy mode.

## Download & Install (Windows)

Download **`TShocker-Setup-<version>.exe`** from the [Releases](https://github.com/youngtoaster/TShocker/releases) page and run the installer.

All user data, worlds, configs, installed servers, and modpacks are stored safely in `%APPDATA%\TShocker` so updating the app never overwrites your realms.

## Development & Building

```bash
npm install
npm run dev          # Run web dev server
npm run desktop      # Build and launch Electron desktop app
npm run build:win    # Generate icon, build UI + server bundle, package NSIS EXE installer
npm run release      # Publish release/TShocker-Setup-<version>.exe to GitHub Releases
```

## License

See [COPYING](COPYING).
