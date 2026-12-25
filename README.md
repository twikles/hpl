# HPL

A free League of Legends companion for Windows: builds, statistics and match history, and import of
your runes, summoner spells and items during champion select. EUW and Korea servers.

**Access is by invitation only until Riot Games approves the project.**

- Website (English and French): https://twikles.github.io/hpl
- [Installation and first launch](app/README.md)
- [Terms of use](https://twikles.github.io/hpl/terms.html) and
  [privacy policy](https://twikles.github.io/hpl/privacy.html)
- Contact: twikles.rdg@gmail.com

## What it does

- Before and during champion select: builds, runes, skill order, counter-picks and ban suggestions;
  import into the League client, on request or automatically if you turn it on.
- After the game: recap, history, profile, a per-game performance score computed from that game
  alone. It is neither a ranking nor an estimate of a player's skill.
- Statistics: tier list, champion pages, matchups, leaderboards, pro builds.

HPL does not play for you, does not read game memory and injects nothing into the game. It does not
reveal hidden players.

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

## Legal

HPL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone
officially involved in producing or managing Riot Games properties. Riot Games, and all associated
properties are trademarks or registered trademarks of Riot Games, Inc.
