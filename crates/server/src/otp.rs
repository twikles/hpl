//! Meilleurs joueurs d'un champion (J6-01) : les joueurs d'apex des parties
//! collectées, triés par leur place au classement officiel. Aucun score ni
//! classement propre à HPL.

use std::collections::HashMap;

use hpl_shared::{ChampionPlayer, ChampionPlayers, LadderQueue, Role};
use serde_json::Value;

use crate::crawler::extract::duration_s;
use crate::db::{DbError, LadderName, LadderRow, Repo};
use crate::ladder::rank_rows;

/// Parties stockées sur un champion pour y figurer.
pub const MIN_GAMES: u32 = 10;
/// Shorter games are remakes: they count for nothing.
const MIN_DURATION_S: u32 = 300;
pub const LIMIT_DEFAULT: usize = 50;
pub const LIMIT_MAX: usize = 100;

/// `limit=` : de 1 à [`LIMIT_MAX`], [`LIMIT_DEFAULT`] sans lui.
pub fn parse_limit(limit: Option<&str>) -> Option<usize> {
    match limit {
        None => Some(LIMIT_DEFAULT),
        Some(l) => l.parse().ok().filter(|n| (1..=LIMIT_MAX).contains(n)),
    }
}

/// Un participant d'une partie, tel que gardé si c'est un joueur d'apex.
#[derive(Clone, Debug, PartialEq)]
pub struct ApexPlayer {
    pub puuid: String,
    pub champion_id: u32,
    pub role: Option<Role>,
    pub win: bool,
    pub kills: Option<u32>,
    pub deaths: Option<u32>,
    pub assists: Option<u32>,
    /// Riot ID porté par la partie.
    pub name: Option<(String, String)>,
}

/// Les participants d'une partie ; aucun pour un remake.
pub fn apex_players(m: &Value) -> Vec<ApexPlayer> {
    let info = &m["info"];
    if duration_s(&info["gameDuration"]).is_none_or(|d| d < MIN_DURATION_S) {
        return Vec::new();
    }
    info["participants"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let n = |key: &str| p[key].as_u64().and_then(|v| u32::try_from(v).ok());
            let text = |key: &str| p[key].as_str().filter(|s| !s.is_empty());
            Some(ApexPlayer {
                puuid: text("puuid")?.to_string(),
                champion_id: n("championId")?,
                role: p["teamPosition"]
                    .as_str()
                    .and_then(Role::from_team_position),
                win: p["win"].as_bool()?,
                kills: n("kills"),
                deaths: n("deaths"),
                assists: n("assists"),
                name: text("riotIdGameName")
                    .zip(text("riotIdTagline"))
                    .map(|(name, tag)| (name.to_string(), tag.to_string())),
            })
        })
        .collect()
}

/// Les joueurs d'un champion, ou, sans champion, ceux qui en jouent un la
/// moitié du temps au moins.
pub fn players(
    repo: &Repo,
    champion_id: Option<u32>,
    limit: usize,
) -> Result<ChampionPlayers, DbError> {
    let counts = repo.apex_counts(champion_id, MIN_GAMES)?;
    // The official place; a player who left the ladder has none.
    let places: HashMap<String, (u32, LadderRow)> = rank_rows(repo.ladder_rows(LadderQueue::Solo)?)
        .into_iter()
        .zip(1u32..)
        .map(|(row, place)| (row.puuid.clone(), (place, row)))
        .collect();
    let names: HashMap<String, LadderName> = repo.ladder_names(LadderQueue::Solo)?;
    let mut found: Vec<(&str, ChampionPlayer)> = counts
        .iter()
        .filter_map(|c| {
            let (rank, row) = places.get(&c.puuid)?;
            let name = names.get(&c.puuid).filter(|n| !n.game_name.is_empty());
            let mostly = u64::from(c.games) * 2 >= u64::from(c.player_games);
            let player = ChampionPlayer {
                rank: *rank,
                tier: row.tier,
                lp: row.lp,
                game_name: name.map(|n| n.game_name.clone()),
                tag_line: name.map(|n| n.tag_line.clone()),
                champion_id: c.champion_id,
                games: c.games,
                wins: c.wins,
                player_games: c.player_games,
                share: f64::from(c.games) / f64::from(c.player_games.max(1)),
                kda: (c.kda_games > 0)
                    .then(|| (c.kills + c.assists) as f32 / c.deaths.max(1) as f32),
                since_ms: None,
                mostly,
            };
            Some((c.puuid.as_str(), player))
        })
        .filter(|(_, p)| champion_id.is_some() || p.mostly)
        .collect();
    found.sort_by_key(|(_, p)| (p.rank, std::cmp::Reverse(p.games), p.champion_id));
    // Two champions at exactly half each: one line per player.
    found.dedup_by_key(|(_, p)| p.rank);
    let total = u32::try_from(found.len()).unwrap_or(u32::MAX);
    found.truncate(limit);
    let shown: Vec<&str> = found.iter().map(|(puuid, _)| *puuid).collect();
    let since = repo.apex_since(&shown)?;
    Ok(ChampionPlayers {
        champion_id,
        min_games: MIN_GAMES,
        total,
        players: found
            .into_iter()
            .map(|(puuid, mut p)| {
                p.since_ms = since.get(puuid).copied();
                p
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use hpl_shared::Tier;
    use serde_json::json;

    use super::*;

    #[test]
    fn the_limit_is_bounded() {
        assert_eq!(parse_limit(None), Some(LIMIT_DEFAULT));
        assert_eq!(parse_limit(Some("5")), Some(5));
        assert_eq!(parse_limit(Some("100")), Some(LIMIT_MAX));
        for bad in ["0", "101", "-1", "beaucoup", ""] {
            assert_eq!(parse_limit(Some(bad)), None, "{bad}");
        }
    }

    #[test]
    fn a_game_gives_its_players_with_the_name_it_carries() {
        let m = json!({"info": {"gameDuration": 1800, "participants": [
            {"puuid": "a", "championId": 1, "teamPosition": "MIDDLE", "win": true,
             "kills": 4, "deaths": 1, "assists": 2,
             "riotIdGameName": "Nom", "riotIdTagline": "EUW"},
            {"puuid": "b", "championId": 2, "teamPosition": "", "win": false,
             "riotIdGameName": "", "riotIdTagline": "EUW"},
            {"championId": 3, "win": true}]}});
        let got = apex_players(&m);
        assert_eq!(got.len(), 2, "no puuid, no row");
        assert_eq!(got[0].name, Some(("Nom".into(), "EUW".into())));
        assert_eq!(got[0].role, Some(Role::Mid));
        assert_eq!((got[0].kills, got[0].deaths), (Some(4), Some(1)));
        assert_eq!(
            (got[1].name.clone(), got[1].role, got[1].kills),
            (None, None, None)
        );
        let mut remake = m.clone();
        remake["info"]["gameDuration"] = json!(200);
        assert!(apex_players(&remake).is_empty());
    }

    fn ladder(r: &Repo, tier: Tier, players: &[(&str, u32)]) {
        let rows: Vec<LadderRow> = players
            .iter()
            .map(|&(puuid, lp)| LadderRow {
                puuid: puuid.into(),
                tier,
                lp,
                wins: 1,
                losses: 1,
            })
            .collect();
        r.replace_ladder_tier(LadderQueue::Solo, tier, &rows, 1, 0)
            .unwrap();
    }

    /// `games` games of `puuid` on `champion`, the first `wins` of them won.
    fn play(r: &Repo, puuid: &str, champion: u32, games: u32, wins: u32) {
        for i in 0..games {
            let player = ApexPlayer {
                puuid: puuid.into(),
                champion_id: champion,
                role: Some(Role::Mid),
                win: i < wins,
                kills: Some(3),
                deaths: Some(1),
                assists: Some(1),
                name: None,
            };
            r.insert_crawled_match(
                &format!("{puuid}-{champion}-{i}"),
                "26.10",
                Tier::Master,
                1000 + i64::from(i),
                &[],
                &[],
                &Default::default(),
                &[player],
            )
            .unwrap();
        }
    }

    #[test]
    fn official_rank_orders_the_players_whatever_they_win() {
        let r = Repo::open(":memory:").unwrap();
        ladder(&r, Tier::Challenger, &[("low", 900), ("high", 1200)]);
        ladder(&r, Tier::Master, &[("master", 2000), ("few", 100)]);
        play(&r, "low", 1, 12, 12);
        play(&r, "high", 1, 10, 1);
        play(&r, "high", 2, 30, 0);
        play(&r, "master", 1, 10, 9);
        play(&r, "few", 1, 9, 9);
        let got = players(&r, Some(1), 50).unwrap();
        assert_eq!(got.total, 3, "nine games are not enough");
        let order: Vec<(u32, Tier, u32)> = got
            .players
            .iter()
            .map(|p| (p.rank, p.tier, p.games))
            .collect();
        assert_eq!(
            order,
            [
                (1, Tier::Challenger, 10),
                (2, Tier::Challenger, 12),
                (3, Tier::Master, 10)
            ]
        );
        let first = &got.players[0];
        assert_eq!((first.wins, first.player_games, first.share), (1, 40, 0.25));
        assert!(!first.mostly);
        assert_eq!(first.kda, Some(4.0));
        assert_eq!(first.since_ms, Some(1000));
        assert!(got.players[1].mostly);
        assert_eq!(players(&r, Some(1), 1).unwrap().players.len(), 1);
    }

    #[test]
    fn otps_are_the_players_mostly_on_one_champion() {
        let r = Repo::open(":memory:").unwrap();
        ladder(&r, Tier::Challenger, &[("otp", 900), ("flex", 1200)]);
        play(&r, "otp", 7, 10, 5);
        play(&r, "otp", 8, 4, 1);
        play(&r, "flex", 7, 10, 5);
        play(&r, "flex", 8, 11, 5);
        play(&r, "flex", 9, 11, 5);
        let got = players(&r, None, 50).unwrap();
        assert_eq!(got.champion_id, None);
        let rows: Vec<(u32, u32)> = got
            .players
            .iter()
            .map(|p| (p.rank, p.champion_id))
            .collect();
        assert_eq!(rows, [(2, 7)]);
    }

    #[test]
    fn a_player_who_left_the_ladder_is_not_shown() {
        let r = Repo::open(":memory:").unwrap();
        ladder(&r, Tier::Challenger, &[("gone", 900)]);
        play(&r, "gone", 1, 10, 5);
        assert_eq!(players(&r, Some(1), 50).unwrap().total, 1);
        ladder(&r, Tier::Challenger, &[("other", 900)]);
        assert_eq!(players(&r, Some(1), 50).unwrap().total, 0);
    }
}
