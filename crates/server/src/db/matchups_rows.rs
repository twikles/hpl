//! Lane duels from the stored games: the opponent of a player is the player
//! of the same match and the same role who lost when he won (and conversely).
//! No team column is needed (it is arbitrary on rows stored before v4).

use hpl_shared::{Bracket, Role, TierRange};
use rusqlite::params;

use super::{rank_bounds, role_str, Repo, Result};

/// A match where a team has two players of that role (bad data) is left out:
/// the duel would be counted twice.
const SOUND_DUEL: &str = "
    NOT EXISTS (SELECT 1 FROM builds c WHERE c.match_id = a.match_id
                  AND c.role = a.role AND c.win = a.win
                  AND c.champion_id <> a.champion_id)
    AND (SELECT COUNT(*) FROM builds d WHERE d.match_id = a.match_id
           AND d.role = a.role AND d.win <> a.win) = 1";

/// One champion against the looked up one, on the three widening steps of the
/// counters: `(games, wins)` of that champion.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CounterCount {
    pub champion_id: u32,
    /// Current patch, chosen rank range.
    pub tier: (u64, u64),
    /// Current patch, every rank.
    pub all_ranks: (u64, u64),
    /// Current and previous patch, every rank.
    pub two_patches: (u64, u64),
}

/// Games of the champion against one opponent champion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuelCount {
    pub opponent_id: u32,
    pub games: u64,
    pub wins: u64,
}

impl Repo {
    /// Duels of `champion_id` in `role` on `patch` in `range`, per opponent.
    /// Index use: `idx_builds_tier` for the champion's rows, the primary key
    /// `(match_id, champion_id)` for the opponents.
    pub fn duel_counts(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<DuelCount>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.read();
        let mut st = conn.prepare_cached(&format!(
            "SELECT b.champion_id, COUNT(*), SUM(a.win)
             FROM builds a JOIN builds b
               ON b.match_id = a.match_id AND b.role = a.role AND b.win <> a.win
             WHERE a.patch = ?1 AND a.champion_id = ?2 AND a.role = ?3
               AND a.tier_rank BETWEEN ?4 AND ?5
               AND {SOUND_DUEL}
             GROUP BY b.champion_id"
        ))?;
        let rows = st
            .query_map(params![patch, champion_id, role_str(role), lo, hi], |r| {
                Ok(DuelCount {
                    opponent_id: r.get(0)?,
                    games: r.get(1)?,
                    wins: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Who played against `champion_id` in `role`, and how they did: one read
    /// of its rows on `patch` and `previous`, split by step.
    pub fn counter_counts(
        &self,
        patch: &str,
        previous: Option<&str>,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<CounterCount>> {
        let (lo, hi) = rank_bounds(range);
        let (all_lo, all_hi) = rank_bounds(Bracket::All);
        let conn = self.read();
        let mut st = conn.prepare_cached(&format!(
            "SELECT b.champion_id, a.patch = ?1, a.tier_rank BETWEEN ?5 AND ?6,
                    COUNT(*), SUM(1 - a.win)
             FROM builds a JOIN builds b
               ON b.match_id = a.match_id AND b.role = a.role AND b.win <> a.win
             WHERE a.patch IN (?1, ?2) AND a.champion_id = ?3 AND a.role = ?4
               AND a.tier_rank BETWEEN ?7 AND ?8
               AND {SOUND_DUEL}
             GROUP BY 1, 2, 3
             ORDER BY 1"
        ))?;
        let mut out: Vec<CounterCount> = Vec::new();
        let mut rows = st.query(params![
            patch,
            previous.unwrap_or(patch),
            champion_id,
            role_str(role),
            lo,
            hi,
            all_lo,
            all_hi
        ])?;
        let add = |to: &mut (u64, u64), games: u64, wins: u64| {
            to.0 += games;
            to.1 += wins;
        };
        while let Some(r) = rows.next()? {
            let id: u32 = r.get(0)?;
            let (current, in_range): (bool, bool) = (r.get(1)?, r.get(2)?);
            let (games, wins): (u64, u64) = (r.get(3)?, r.get(4)?);
            if out.last().is_none_or(|c| c.champion_id != id) {
                out.push(CounterCount {
                    champion_id: id,
                    ..Default::default()
                });
            }
            let Some(c) = out.last_mut() else { continue };
            add(&mut c.two_patches, games, wins);
            if current {
                add(&mut c.all_ranks, games, wins);
                if in_range {
                    add(&mut c.tier, games, wins);
                }
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::BuildRow;
    use hpl_shared::{Skill, Tier};

    fn row(m: &str, champ: u32, role: Role, win: bool) -> BuildRow {
        BuildRow {
            match_id: m.into(),
            patch: "26.10".into(),
            champion_id: champ,
            role,
            win,
            primary_style_id: 1,
            sub_style_id: 2,
            perk_ids: vec![],
            shard_ids: vec![],
            spells: [4, 14],
            start_items: vec![],
            core_items: vec![],
            core_times_min: vec![],
            boots: None,
            skill_path: vec![],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: Default::default(),
        }
    }

    /// Three games of champion 1 (mid) against champion 2 (won 2 of 3) and
    /// one against champion 3; junglers of other champions never count.
    #[test]
    fn duels_use_the_same_role_and_the_opposite_side() {
        let r = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        let games = [
            ("a", 2, true),
            ("b", 2, true),
            ("c", 2, false),
            ("d", 3, true),
        ];
        for (m, opp, win) in games {
            let rows = vec![
                row(m, 1, Role::Mid, win),
                row(m, opp, Role::Mid, !win),
                row(m, 9, Role::Jungle, win),
                row(m, 8, Role::Jungle, !win),
            ];
            r.insert_match(m, "26.10", Tier::Gold, 1, &rows, &[])
                .unwrap();
        }
        let mut d = r
            .duel_counts("26.10", 1, Role::Mid, hpl_shared::Bracket::Gold)
            .unwrap();
        d.sort_by_key(|x| x.opponent_id);
        assert_eq!(
            d,
            vec![
                crate::db::DuelCount {
                    opponent_id: 2,
                    games: 3,
                    wins: 2
                },
                crate::db::DuelCount {
                    opponent_id: 3,
                    games: 1,
                    wins: 1
                },
            ]
        );
        // Another tier range sees nothing.
        assert!(r
            .duel_counts("26.10", 1, Role::Mid, hpl_shared::Bracket::Master)
            .unwrap()
            .is_empty());
        assert!(r
            .duel_counts("26.10", 1, Role::Top, hpl_shared::Bracket::Gold)
            .unwrap()
            .is_empty());
    }

    /// Two mids in one team (bad role data) would count the duel twice, or
    /// pair a champion with the wrong lane: such matches are left out.
    #[test]
    fn a_team_with_two_players_of_the_role_is_left_out() {
        let r = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        let ok = vec![
            row("ok", 1, Role::Mid, true),
            row("ok", 2, Role::Mid, false),
        ];
        // Own team has two mids.
        let own = vec![
            row("own", 1, Role::Mid, true),
            row("own", 7, Role::Mid, true),
            row("own", 2, Role::Mid, false),
        ];
        // The other team has two mids.
        let other = vec![
            row("other", 1, Role::Mid, true),
            row("other", 2, Role::Mid, false),
            row("other", 3, Role::Mid, false),
        ];
        for (id, rows) in [("ok", ok), ("own", own), ("other", other)] {
            r.insert_match(id, "26.10", Tier::Gold, 1, &rows, &[])
                .unwrap();
        }
        let d = r
            .duel_counts("26.10", 1, Role::Mid, hpl_shared::Bracket::Gold)
            .unwrap();
        assert_eq!(
            d,
            vec![DuelCount {
                opponent_id: 2,
                games: 1,
                wins: 1
            }]
        );
    }
}
