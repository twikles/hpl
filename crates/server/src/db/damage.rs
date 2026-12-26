//! Damage to champions by type (physical, magic, true), summed per patch and
//! champion as games are stored. No player in it, and nothing recomputed.

use hpl_shared::DamageMix;
use rusqlite::{params, Connection};

use super::{Repo, Result};
use crate::studio::GameFigures;

/// Fewest games for a champion to be told.
pub const MIN_GAMES: u32 = 20;

/// Adds a game, in the transaction that stores it.
pub(super) fn add_damage(conn: &Connection, patch: &str, game: &GameFigures) -> Result<()> {
    let mut sum = conn.prepare_cached(
        "INSERT INTO damage_sums(patch, champion_id, games, physical, magic, raw)
         VALUES(?1, ?2, 1, ?3, ?4, ?5)
         ON CONFLICT(patch, champion_id) DO UPDATE SET
           games = games + 1, physical = physical + excluded.physical,
           magic = magic + excluded.magic, raw = raw + excluded.raw",
    )?;
    for p in &game.players {
        if let Some([physical, magic, raw]) = p.damage {
            sum.execute(params![patch, p.champion_id, physical, magic, raw])?;
        }
    }
    Ok(())
}

impl Repo {
    /// Average damage by type of every champion with at least [`MIN_GAMES`]
    /// games over the stored patches (the current one and the one before): a
    /// new patch never empties the answer. A few hundred rows.
    pub fn damage_mixes(&self) -> Result<Vec<DamageMix>> {
        let conn = self.read();
        let mut st = conn.prepare_cached(
            "SELECT champion_id, CAST(ROUND(TOTAL(physical) / SUM(games)) AS INTEGER),
                    CAST(ROUND(TOTAL(magic) / SUM(games)) AS INTEGER),
                    CAST(ROUND(TOTAL(raw) / SUM(games)) AS INTEGER)
             FROM damage_sums GROUP BY champion_id HAVING SUM(games) >= ?1
             ORDER BY champion_id",
        )?;
        let rows = st.query_map([MIN_GAMES], |r| {
            Ok(DamageMix {
                champion_id: r.get(0)?,
                physical: r.get(1)?,
                magic: r.get(2)?,
                raw: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{Role, Tier};

    use super::*;
    use crate::studio::PlayerFigures;

    fn game(champion_id: u32, damage: Option<[u32; 3]>) -> GameFigures {
        GameFigures {
            duration_s: 1800,
            players: vec![PlayerFigures {
                champion_id,
                role: Role::Mid,
                blue: None,
                values: vec![],
                damage,
            }],
        }
    }

    fn store(r: &Repo, id: &str, patch: &str, g: &GameFigures) {
        r.insert_match_with_studio(id, patch, Tier::Gold, 1, &[], &[], g)
            .unwrap();
    }

    #[test]
    fn averages_over_both_patches_once_there_are_enough_games() {
        let r = Repo::open(":memory:").unwrap();
        for i in 0..MIN_GAMES {
            // The last one is still missing a game.
            assert!(r.damage_mixes().unwrap().is_empty());
            let (patch, magic) = if i % 2 == 0 {
                ("26.9", 10_000)
            } else {
                ("26.10", 20_000)
            };
            store(
                &r,
                &format!("A{i}"),
                patch,
                &game(103, Some([1000, magic, 500])),
            );
        }
        store(&r, "rare", "26.10", &game(64, Some([9000, 0, 0])));
        for i in 0..MIN_GAMES {
            store(&r, &format!("B{i}"), "26.10", &game(99, None));
        }
        // Stored again, a game adds nothing.
        store(&r, "A0", "26.9", &game(103, Some([90_000, 0, 0])));
        let mix = DamageMix {
            champion_id: 103,
            physical: 1000,
            magic: 15_000,
            raw: 500,
        };
        assert_eq!(r.damage_mixes().unwrap(), [mix]);
        // A purged patch takes its sums away.
        r.delete_patches_except(&["26.10".into()]).unwrap();
        assert!(r.damage_mixes().unwrap().is_empty());
    }
}
