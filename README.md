<div align="center">

<a href="https://twikles.github.io/hpl"><img src="docs/img/banner.png" alt="HPL: ready before zero. A free League of Legends companion for Windows." width="100%"></a>

# HPL

[![Latest release](https://img.shields.io/github/v/release/twikles/hpl?style=for-the-badge&label=version&color=8b6ad6)](https://github.com/twikles/hpl/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/twikles/hpl/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/twikles/hpl/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/Windows-4a3490?style=for-the-badge)
![Rust](https://img.shields.io/badge/Rust-15111f?style=for-the-badge&logo=rust&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-15111f?style=for-the-badge&logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React-15111f?style=for-the-badge&logo=react&logoColor=white)

### [⬇ Download for Windows](https://twikles.github.io/hpl/HPL-setup.exe)

[Website](https://twikles.github.io/hpl) · [Site en français](https://twikles.github.io/hpl/fr/) · [Features](#features) · [Install](#install) · [Architecture](#architecture) · [Contributing](CONTRIBUTING.md)

</div>

> [!NOTE]
> Access is by invitation only until Riot Games approves the project.

## Features

| Champion select | After the game | Statistics |
|---|---|---|
| Builds, runes and skill order | Recap and match history | Tier list and champion pages |
| Counter-picks and draft help | Profile and LP history | Matchups and synergies |
| One-click import into the client | Per-game performance score | Leaderboards and pro builds |

The performance score is computed from that game alone, against the usual figures of the role: it is neither a ranking nor an estimate of a player's skill. HPL does not play for you, does not read game memory, injects nothing into the game and does not reveal hidden players.

<table>
<tr>
<td width="50%" valign="top"><img src="site/assets/shots/build-en.webp" alt="Build, runes and skill order"><p align="center"><sub>Build and runes</sub></p></td>
<td width="50%" valign="top"><img src="site/assets/shots/champion-en.webp" alt="Champion page"><p align="center"><sub>Champion page</sub></p></td>
</tr>
</table>

<p align="center"><sub>Screenshots use demonstration data.</sub></p>

## Install

1. Download [the installer](https://twikles.github.io/hpl/HPL-setup.exe) and run it. It is not signed yet: Windows may ask for confirmation (*More info*, then *Run anyway*).
2. Paste your invitation link in the settings.

Details: [installation and first launch](app/README.md).

## Architecture

```mermaid
flowchart LR
  app["HPL app<br/>Tauri + React"] <-->|local API| client["League client"]
  app <-->|HTTPS + access key| server["HPL server<br/>Rust + SQLite"]
  server <-->|Riot API key| riot["Riot Games API"]
  app -->|static data| dragon["Data Dragon"]
```

| Folder | Content |
|---|---|
| `app/src-tauri`, `app/ui` | Windows application (Tauri, React, TypeScript) |
| `crates/lcu` | Link with the League client, import, calls to the server |
| `crates/server` | Server (axum, SQLite): holds the Riot API key, collects matches, computes the statistics |
| `crates/shared` | Data contract between the two |
| `site` | Website |

The Riot API key stays on the server and is never shipped with the application.
Running a server: [`crates/server/README.md`](crates/server/README.md). Security reports: [`SECURITY.md`](SECURITY.md).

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
