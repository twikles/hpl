# Riot production key application

Portal: https://developer.riotgames.com, "Register Product", then "Production Key". The owner of the
product submits it. The sections below are ready to copy.

## Before submitting

- Website: https://twikles.github.io/hpl (GitHub Pages, deployed from `site/`). Buy a domain only if the portal refuses it.
- The server refuses requests without an access key: prepare a test key for Riot's reviewers and give it in the portal only, never here.
- Put the `riot.txt` verification file requested by the portal on the site.
- Attach screenshots of the application.

## Product name

HPL

## Product description

HPL is a free League of Legends companion for Windows: a desktop app and the server it talks to. It is
meant to be a public product, available to any player; until Riot Games approves it, access is by
invitation only (the server refuses requests without an access key). It shows data for the EUW and KR
regions.

## Features

- Player profiles: rank, LP history (recorded from the moment a profile is viewed), match history,
  match detail and timeline, champion statistics, champion mastery, season statistics, and
  "players you already met" in a finished game.
- Scoreboard of a finished game: the current rank of its participants, and a per-game performance
  score (0 to 100) computed from that game's figures only, with an MVP mark for the best score of the
  winning team and an ACE mark for the best of the losing team. No placement from 1 to 10 is shown.
  It is not a rating of the player.
- Post-game review of your own game: timeline moments, comparison with your lane opponent and with
  your own average, and one goal for the next game.
- Champion data computed from matches collected through the API: tier lists, builds, runes,
  counters, matchups, synergies, duos, patch changes,
  free champion rotation, apex leaderboards and the Master-and-above players of a champion.
- Pro builds: recent ranked games of professional players listed by Leaguepedia.
- Current game (Spectator-V5): champions, visible Riot IDs, summoner spells, runes, bans and
  probable lanes, with builds for your own champion. For each visible player of a running game: current solo
  (or flex) rank, win rate and games of that queue, and champion mastery on the champion played.
  A dedicated screen adds both teams' average rank and ranked win rate, and tags from those figures
  and from mastery (main champion, first time, high or low win rate). On a click on one player, their
  last 10 games are loaded (champion, result, KDA), with a tag for a winning or losing streak or a
  role they rarely play. No win probability and no score of our own. Nothing on players whose name
  is hidden.
- Followed friends (list kept on the player's PC) and whether they are in a game; personal notes,
  also kept on the PC.
- Champion select: statistics for your own pick, and counter-picks.
- Champion select, champion familiarity: "First time" or "Rarely played" under your own pick and,
  outside Ranked Solo/Duo only, under your allies' picks, from champion mastery read on the player's
  own League client. No name is shown, hidden players are skipped, nothing about opponents.
- Champion select, draft estimate: for each team, the average win rate of the champions already
  picked, and the split of their damage between physical, magic and true. It
  compares champions only (the estimate uses no player data) and is labelled as an estimate, not a chance of winning.
- Optional in-game overlay (off by default): the build and skill order known before the game. It is
  a separate window; it shows nothing computed from the running game.
- Optional recording of your own games (off by default), stored on your PC only.
- End-of-game recap of your own game, and notifications (match found, import done).

## Import into the League client

On request, or automatically if the player turns auto-import on (off by default), for the champion
picked: rune page, summoner spells and item set. Each of the three can be switched off.

- Runes: HPL writes to its own page (its name starts with `HPL · `), or creates one in a free slot.
  With no free slot and no HPL page, it replaces the player's selected page.
- Item set: HPL adds or replaces its own `HPL · ` set and keeps the player's sets.
- Summoner spells: the two spells of the champion select are set, Flash on the key the player chose.

## Images

The app ships Riot's ranked tier emblems and position icons, to show a rank or a lane. Champion, item,
rune and spell images come from Data Dragon; skin and ward images are read from the player's own
League client. The product does not use Riot or League of Legends logos as its own.

## App note: static list of professional players

> The pro builds screen relies on a static list of professional players shipped with the server: player
> name, team, role, region and Riot ID, taken from Leaguepedia (lol.fandom.com) on 2026-12-23, licensed
> CC BY-SA 3.0 and credited in the app. Only this list comes from Leaguepedia: every match, build and
> statistic shown comes from the Riot Games API. If Riot Games does not accept this list, we will remove
> it and the feature that depends on it.

## Riot APIs used (server side)

| API | Use |
|---|---|
| account-v1 | Riot ID to PUUID and back |
| summoner-v4 | Level and profile icon |
| league-v4 | Ranked entries of a player; Challenger, Grandmaster and Master lists |
| league-exp-v4 | Players of the ranked tiers, to pick the matches to collect |
| match-v5 | Match lists, matches and timelines |
| champion-mastery-v4 | Champion mastery of a player |
| champion-v3 | Free champion rotation |
| spectator-v5 | Current game |

Also: Data Dragon (names and images).

## Live Client Data API (on the player's PC)

Only `gamestats` (game mode and clock), `activeplayername` and `playerlist`. From the player list
are kept the champions, teams and lanes and, for the "Live game" screen of the player's own game,
the in-game scoreboard: level, kills, deaths, assists, creep score and items of the ten players. No
name is kept, no gold of others, nothing is computed from it.

## League Client API (on the player's PC)

Read:

- `GET /lol-summoner/v1/current-summoner`
- `GET /lol-champ-select/v1/session` and its event `OnJsonApiEvent_lol-champ-select_v1_session`
- `GET /lol-champ-select/v1/pickable-champion-ids`
- `GET /lol-gameflow/v1/gameflow-phase` and its event
  `OnJsonApiEvent_lol-gameflow_v1_gameflow-phase`
- `GET /lol-gameflow/v1/session`
- `GET /lol-end-of-game/v1/eog-stats-block`
- `GET /lol-ranked/v1/current-ranked-stats`
- `GET /lol-champion-mastery/v1/local-player/champion-mastery`
- `GET /lol-champions/v1/inventories/{summonerId}/champions-minimal`
- `GET /lol-champions/v1/inventories/{summonerId}/skins-minimal`
- `GET /lol-collections/v1/inventories/{summonerId}/ward-skins`
- `GET /lol-catalog/v1/items/CHAMPION_SKIN`
- `GET /lol-game-data/assets/...` (skin data, skin lines and their images)
- `GET /lol-game-settings/v1/game-settings` (to warn that exclusive full screen hides the overlay)
- `GET /lol-item-sets/v1/item-sets/{summonerId}/sets`
- `GET /lol-perks/v1/inventory`
- `GET /lol-perks/v1/pages`

Write (import of runes, spells and item sets only):

- `POST /lol-perks/v1/pages`
- `PUT /lol-perks/v1/pages/{id}`
- `DELETE /lol-perks/v1/pages/{id}` (only a page created by HPL)
- `PUT /lol-perks/v1/currentpage`
- `PATCH /lol-champ-select/v1/session/my-selection` (summoner spells)
- `PUT /lol-item-sets/v1/item-sets/{summonerId}/sets`

HPL never accepts a ready check, picks, bans or plays for the player.

## Policy statement

- HPL never reveals hidden players, at any time: it does not show, guess or look up the identity of
  a player whose name is hidden, in champion select or in game. From champion select it keeps only
  champion ids and positions of the other players. Finished games are shown as Match-V5 returns them.
- It never reads game memory, injects into the game or automates gameplay.
- It computes no MMR or ELO and no alternative ranking of players.
- Custom games of the match history are neither stored nor served.
- The API key stays on the server and is never shipped to the app. Riot rate limits are enforced on
  the server, including `Retry-After`.
- A player can have their data erased. It is then never stored again.

## Data sources and attribution

- Riot Games API and Data Dragon.
- League Client API and Live Client Data API, on the player's own PC.
- Leaguepedia (lol.fandom.com), CC BY-SA 3.0: professional players' names, teams, roles, regions and
  Riot IDs. The app credits it on the pro builds screen. Accounts whose Riot ID is only guessed are
  disabled by default.

## Data retention

Server defaults.

| Data | Kept |
|---|---|
| Match summaries and timelines | 365 days from the date of the game |
| Builds and match figures (with match ids) | Current and previous patch; totals without a player id longer |
| Games of Master-and-above players (with PUUID) | Current and previous patch |
| LP history and recently viewed players | 365 days after the last view |
| Season statistics | 180 days without a request (1 day if never read), 7 days after the follow is dropped if nobody asks again, or until a new season |
| Crawl queue (PUUID, rank tier) | 14 days after the player is no longer listed |
| Leaderboard entries and names | Replaced at each refresh; names removed about 7 days after leaving the lists |
| Professional players' games | 30 days |
| Devices (only if device approval is enabled) | 365 days without being seen |
| Error and problem reports | 30 days (cleaned every hour) |
| Database backups | 7 daily copies; all deleted when a player is erased |
| Erasure list (PUUID, date) | No limit |
| Memory caches | From 20 seconds (current game) to 30 minutes (champion mastery); champion rotation 24 hours |

The 365-day purges first run about 30 minutes after the server starts, then daily. Purges of
collected game data and leaderboard names run only while collection is enabled.

## Privacy policy, terms of use and contact

- Privacy policy: https://twikles.github.io/hpl/privacy.html
- Terms of use: https://twikles.github.io/hpl/terms.html
- Contact, including erasure requests: twikles.rdg@gmail.com

HPL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone
officially involved in producing or managing Riot Games properties. Riot Games, and all associated
properties are trademarks or registered trademarks of Riot Games, Inc.
