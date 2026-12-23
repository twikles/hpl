//! Parties des joueurs d'apex (`apex_games`) : une ligne par participant
//! présent au classement solo quand la partie est stockée, personne d'autre.
//! Deux déclencheurs (migration 15) effacent les lignes quand une partie est
//! supprimée ou un joueur oublié, même par un binaire qui ignore la table.

use std::collections::HashMap;

use hpl_shared::LadderQueue;
use rusqlite::{params, Connection};

use super::{json, role_str, Repo, Result};
use crate::otp::ApexPlayer;

/// Un joueur sur un champion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApexCount {
    pub puuid: String,
    pub champion_id: u32,
    pub games: u32,
    pub wins: u32,
    /// Sommes des parties qui portent les trois chiffres.
    pub kills: u64,
    pub deaths: u64,
    pub assists: u64,
    pub kda_games: u32,
    /// Toutes les parties stockées du joueur.
    pub player_games: u32,
}

/// Ajoute les joueurs d'apex d'une partie, dans la transaction qui
/// l'enregistre. Le Riot ID porté par la partie comble un nom inconnu (aucun
/// appel Riot), daté de la partie, sans rien remplacer.
pub(super) fn add_apex(
    conn: &Connection,
    match_id: &str,
    patch: &str,
    created: i64,
    players: &[ApexPlayer],
) -> Result<()> {
    let mut game = conn.prepare_cached(
        "INSERT OR IGNORE INTO apex_games(match_id, puuid, patch, champion_id, role, win,
           kills, deaths, assists)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
         WHERE EXISTS (SELECT 1 FROM ladder_entries WHERE queue = ?10 AND puuid = ?2)
           AND NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?2)",
    )?;
    let mut name = conn.prepare_cached(
        "INSERT INTO ladder_names(puuid, game_name, tag_line, resolved_at) VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(puuid) DO UPDATE SET
           game_name = excluded.game_name, tag_line = excluded.tag_line,
           resolved_at = excluded.resolved_at
         WHERE ladder_names.game_name = ''",
    )?;
    for p in players {
        let written = game.execute(params![
            match_id,
            p.puuid,
            patch,
            p.champion_id,
            p.role.map(role_str),
            p.win,
            p.kills,
            p.deaths,
            p.assists,
            LadderQueue::Solo.riot_name(),
        ])?;
        if let (1, Some((game_name, tag_line))) = (written, &p.name) {
            name.execute(params![p.puuid, game_name, tag_line, created.max(0)])?;
        }
    }
    Ok(())
}

impl Repo {
    /// Les couples joueur-champion d'au moins `min_games` parties, pour
    /// `champion_id` ou pour tous.
    pub fn apex_counts(&self, champion_id: Option<u32>, min_games: u32) -> Result<Vec<ApexCount>> {
        // Written apart so that one champion is read through its index.
        let wanted = match champion_id {
            Some(_) => "champion_id = ?2",
            None => "?2 IS NULL",
        };
        let all = "kills IS NOT NULL AND deaths IS NOT NULL AND assists IS NOT NULL";
        let conn = self.read();
        let mut st = conn.prepare_cached(&format!(
            "WITH pairs AS (
               SELECT puuid, champion_id, COUNT(*) AS games, SUM(win) AS wins,
                      TOTAL(kills) FILTER (WHERE {all}) AS kills,
                      TOTAL(deaths) FILTER (WHERE {all}) AS deaths,
                      TOTAL(assists) FILTER (WHERE {all}) AS assists,
                      COUNT(*) FILTER (WHERE {all}) AS kda_games
               FROM apex_games WHERE {wanted}
               GROUP BY puuid, champion_id HAVING COUNT(*) >= ?1
             ), totals AS (
               SELECT puuid, COUNT(*) AS games FROM apex_games
               WHERE puuid IN (SELECT puuid FROM pairs)
               GROUP BY puuid
             )
             SELECT p.puuid, p.champion_id, p.games, p.wins, p.kills, p.deaths, p.assists,
                    p.kda_games, t.games
             FROM pairs p JOIN totals t ON t.puuid = p.puuid"
        ))?;
        let rows = st
            .query_map(params![min_games, champion_id], |r| {
                Ok(ApexCount {
                    puuid: r.get(0)?,
                    champion_id: r.get(1)?,
                    games: r.get(2)?,
                    wins: r.get(3)?,
                    // `TOTAL` answers a float, never NULL.
                    kills: r.get::<_, f64>(4)? as u64,
                    deaths: r.get::<_, f64>(5)? as u64,
                    assists: r.get::<_, f64>(6)? as u64,
                    kda_games: r.get(7)?,
                    player_games: r.get(8)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Début de la plus ancienne partie stockée de chacun de ces joueurs.
    /// Demandé pour ceux qu'on montre seulement : une jointure par partie.
    pub fn apex_since(&self, puuids: &[&str]) -> Result<HashMap<String, i64>> {
        let conn = self.read();
        let mut st = conn.prepare_cached(
            "SELECT a.puuid, MIN(m.game_creation)
             FROM apex_games a JOIN matches m ON m.match_id = a.match_id
             WHERE a.puuid IN (SELECT value FROM json_each(?1)) AND m.game_creation > 0
             GROUP BY a.puuid",
        )?;
        let rows = st
            .query_map([json(puuids)?], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{LadderQueue, Role, Tier};

    use super::*;
    use crate::db::LadderRow;

    fn player(puuid: &str, name: Option<&str>) -> ApexPlayer {
        ApexPlayer {
            puuid: puuid.into(),
            champion_id: 1,
            role: Some(Role::Mid),
            win: true,
            kills: Some(1),
            deaths: Some(0),
            assists: Some(2),
            name: name.map(|n| (n.to_string(), "EUW".to_string())),
        }
    }

    fn base(on_ladder: &[&str]) -> Repo {
        let r = Repo::open(":memory:").unwrap();
        let rows: Vec<LadderRow> = on_ladder
            .iter()
            .map(|p| LadderRow {
                puuid: p.to_string(),
                tier: Tier::Challenger,
                lp: 900,
                wins: 1,
                losses: 1,
            })
            .collect();
        r.replace_ladder_tier(LadderQueue::Solo, Tier::Challenger, &rows, 1, 0)
            .unwrap();
        r
    }

    fn store(r: &Repo, id: &str, patch: &str, at: i64, players: &[ApexPlayer]) {
        r.insert_crawled_match(
            id,
            patch,
            Tier::Master,
            at,
            &[],
            &[],
            &Default::default(),
            players,
        )
        .unwrap();
    }

    fn rows(r: &Repo) -> Vec<(String, String)> {
        let conn = r.lock();
        let mut st = conn
            .prepare("SELECT match_id, puuid FROM apex_games ORDER BY 1, 2")
            .unwrap();
        let out = st
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        out
    }

    fn pair(m: &str, p: &str) -> (String, String) {
        (m.into(), p.into())
    }

    #[test]
    fn only_ladder_players_are_written_once() {
        let r = base(&["apex"]);
        let both = [player("apex", None), player("nobody", None)];
        store(&r, "A", "26.10", 5, &both);
        store(&r, "A", "26.10", 5, &both);
        assert_eq!(rows(&r), [pair("A", "apex")]);
    }

    #[test]
    fn a_forgotten_player_is_erased_and_never_written_again() {
        let r = base(&["apex", "other"]);
        store(
            &r,
            "A",
            "26.10",
            5,
            &[player("apex", None), player("other", None)],
        );
        r.forget_puuid("apex").unwrap();
        assert_eq!(rows(&r), [pair("A", "other")]);
        // Back on the public list: still never written.
        r.lock()
            .execute(
                "INSERT INTO ladder_entries(queue, puuid, tier, lp, wins, losses)
                 VALUES('RANKED_SOLO_5x5', 'apex', 'CHALLENGER', 1, 1, 1)",
                [],
            )
            .unwrap();
        store(&r, "B", "26.10", 6, &[player("apex", None)]);
        assert_eq!(rows(&r), [pair("A", "other")]);
    }

    #[test]
    fn purges_of_matches_erase_the_apex_rows_too() {
        let r = base(&["apex"]);
        store(&r, "A", "26.9", 1, &[player("apex", None)]);
        store(&r, "B", "26.10", 2, &[player("apex", None)]);
        r.delete_patches_except(&["26.10".to_string()]).unwrap();
        assert_eq!(rows(&r), [pair("B", "apex")]);
        r.purge_all().unwrap();
        assert!(rows(&r).is_empty());
    }

    #[test]
    fn the_name_of_the_game_fills_a_gap_and_replaces_nothing() {
        let r = base(&["new", "named", "failed"]);
        r.save_ladder_name("named", "Gardé", "EUW", 1).unwrap();
        r.save_ladder_icon("named", 7, 2).unwrap();
        r.save_ladder_name("failed", "", "", 3).unwrap();
        store(
            &r,
            "A",
            "26.10",
            50,
            &[
                player("new", Some("Neuf")),
                player("named", Some("Ancien")),
                player("failed", Some("Retrouvé")),
                player("outsider", Some("Inconnu")),
            ],
        );
        let names = r.ladder_names(LadderQueue::Solo).unwrap();
        let name = |p: &str| (names[p].game_name.as_str(), names[p].resolved_at);
        assert_eq!(name("new"), ("Neuf", 50));
        assert_eq!(name("named"), ("Gardé", 1));
        assert_eq!(names["named"].profile_icon_id, Some(7));
        assert_eq!(name("failed"), ("Retrouvé", 50));
        let total: i64 = r
            .lock()
            .query_row("SELECT COUNT(*) FROM ladder_names", [], |row| row.get(0))
            .unwrap();
        assert_eq!(total, 3, "no name for a player off the ladder");
    }
}
