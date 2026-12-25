<div align="center">

<img src="site/assets/logo.svg" alt="HPL" width="180">

### A free League of Legends companion for Windows

Ready before champion select ends: runes, summoner spells and items, then your recap after the game.

[![Latest release](https://img.shields.io/github/v/release/twikles/hpl?label=version&color=8b6ad6)](https://github.com/twikles/hpl/releases/latest)
[![CI](https://github.com/twikles/hpl/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/twikles/hpl/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows-4a3490)
![Servers](https://img.shields.io/badge/servers-EUW%20%7C%20KR-4a3490)

**[Download for Windows](https://twikles.github.io/hpl/HPL-setup.exe)** · [Website](https://twikles.github.io/hpl) · [Site en français](https://twikles.github.io/hpl/fr/)

</div>

> **Access is by invitation only until Riot Games approves the project.**

<img src="site/assets/shots/draft-en.webp" alt="Champion select: both teams and the draft estimate">

<table>
<tr>
<td width="50%" valign="top"><img src="site/assets/shots/build-en.webp" alt="Build, runes and skill order"></td>
<td width="50%" valign="top"><img src="site/assets/shots/champion-en.webp" alt="Champion page"></td>
</tr>
<tr>
<td colspan="2"><img src="site/assets/shots/history-en.webp" alt="Match history"></td>
</tr>
</table>

<sub>Screenshots use demonstration data.</sub>

## What it does

- Before and during champion select: builds, runes, skill order, counter-picks and ban suggestions;
  import into the League client, on request or automatically if you turn it on.
- After the game: recap, history, profile, a per-game performance score computed from that game
  alone. It is neither a ranking nor an estimate of a player's skill.
- Statistics: tier list, champion pages, matchups, leaderboards, pro builds.

HPL does not play for you, does not read game memory and injects nothing into the game. It does not
reveal hidden players.

## Install

1. Download [the installer](https://twikles.github.io/hpl/HPL-setup.exe) and run it. The installer is not signed yet: Windows may ask for confirmation (More info, then Run anyway).
2. Paste your invitation link in the settings.

Details: [installation and first launch](app/README.md).

## How it is built

| Folder | Content |
|---|---|
| `app/src-tauri`, `app/ui` | Windows application (Tauri, React, TypeScript) |
| `crates/lcu` | Link with the League client, import, calls to the server |
| `crates/server` | Server (Rust, axum, SQLite) that holds the Riot API key, collects matches and computes the statistics |
| `crates/shared` | Data contract between the two |
| `site` | Website |

The Riot API key stays on the server and is never shipped with the application.

Running a server: [`crates/server/README.md`](crates/server/README.md). Contributing:
[`CONTRIBUTING.md`](CONTRIBUTING.md). Security reports: [`SECURITY.md`](SECURITY.md).

## Sources

Riot Games API and Data Dragon. The list of professional players comes from
[Leaguepedia](https://lol.fandom.com), licensed under
[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

## Privacy and contact

[Terms of use](https://twikles.github.io/hpl/terms.html) · [Privacy policy](https://twikles.github.io/hpl/privacy.html) · twikles.rdg@gmail.com

## Legal

HPL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone
officially involved in producing or managing Riot Games properties. Riot Games, and all associated
properties are trademarks or registered trademarks of Riot Games, Inc.
