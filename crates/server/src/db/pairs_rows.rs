//! Allies of a champion, pairs of two roles, and day by day figures, from the
//! stored games. Allies are the players of the same match with the same result
//! (no team column needed: rows stored before v4 have none of their own).

use hpl_shared::{Role, TierRange};
use rusqlite::params;

use super::{parse_role, rank_bounds, role_str, Repo, Result};

/// Games of two allied champions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PairCount {
    pub first: u32,
    pub second: u32,
    pub second_role: Role,
    pub games: u64,
    pub wins: u64,
}

/// One day of a champion in one role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayCount {
    /// Days since the Unix epoch.
    pub day: u64,
    pub patch: String,
    pub matches: u64,
    pub games: u64,
    pub wins: u64,
    pub bans: u64,
}

impl Repo {
    fn pairs(&self, sql: &str, args: impl rusqlite::Params) -> Result<Vec<PairCount>> {
        let conn = self.lock();
        let mut st = conn.prepare_cached(sql)?;
        let raw = st
            .query_map(args, |r| {
                Ok((
                    r.get::<_, u32>(0)?,
                    r.get::<_, u32>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, u64>(3)?,
                    r.get::<_, u64>(4)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        raw.into_iter()
            .map(|(first, second, role, games, wins)| {
                Ok(PairCount {
                    first,
                    second,
                    second_role: parse_role(&role)?,
                    games,
                    wins,
                })
            })
            .collect()
    }

    /// Allies of `champion_id` in `role` on `patch`, per ally champion and role.
    pub fn ally_counts(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<PairCount>> {
        let (lo, hi) = rank_bounds(range);
        self.pairs(
            "SELECT a.champion_id, b.champion_id, b.role, COUNT(*), SUM(a.win)
             FROM builds a JOIN builds b
               ON b.match_id = a.match_id AND b.win = a.win AND b.champion_id <> a.champion_id
             WHERE a.patch = ?1 AND a.champion_id = ?2 AND a.role = ?3
               AND a.tier_rank BETWEEN ?4 AND ?5 AND b.role <> a.role
             GROUP BY b.champion_id, b.role",
            params![patch, champion_id, role_str(role), lo, hi],
        )
    }

    /// Every pair of champions playing `first` and `second` in the same team.
    pub fn duo_counts(
        &self,
        patch: &str,
        first: Role,
        second: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<PairCount>> {
        let (lo, hi) = rank_bounds(range);
        self.pairs(
            "SELECT a.champion_id, b.champion_id, b.role, COUNT(*), SUM(a.win)
             FROM builds a JOIN builds b
               ON b.match_id = a.match_id AND b.win = a.win AND b.role = ?3
             WHERE a.patch = ?1 AND a.role = ?2 AND a.tier_rank BETWEEN ?4 AND ?5
             GROUP BY a.champion_id, b.champion_id",
            params![patch, role_str(first), role_str(second), lo, hi],
        )
    }

    /// Figures of the last `days` days with games of the champion, oldest first.
    pub fn day_counts(
        &self,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
        days: u32,
    ) -> Result<Vec<DayCount>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.lock();
        let mut st = conn.prepare_cached(
            "SELECT m.game_creation / 86400000 AS day, MAX(m.patch), COUNT(*), SUM(b.win)
             FROM builds b JOIN matches m ON m.match_id = b.match_id
             WHERE b.champion_id = ?1 AND b.role = ?2 AND b.tier_rank BETWEEN ?3 AND ?4
               AND m.game_creation IS NOT NULL
             GROUP BY day ORDER BY day DESC LIMIT ?5",
        )?;
        let mut out = st
            .query_map(params![champion_id, role_str(role), lo, hi, days], |r| {
                Ok(DayCount {
                    day: r.get(0)?,
                    patch: r.get(1)?,
                    matches: 0,
                    games: r.get(2)?,
                    wins: r.get(3)?,
                    bans: 0,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut matches = conn.prepare_cached(
            "SELECT COUNT(*) FROM matches WHERE game_creation BETWEEN ?1 AND ?2
               AND tier_rank BETWEEN ?3 AND ?4",
        )?;
        let mut bans = conn.prepare_cached(
            "SELECT COUNT(*) FROM matches m JOIN bans x ON x.match_id = m.match_id
             WHERE m.game_creation BETWEEN ?1 AND ?2 AND m.tier_rank BETWEEN ?3 AND ?4
               AND x.champion_id = ?5",
        )?;
        for d in &mut out {
            let from = i64::try_from(d.day).unwrap_or(0) * 86_400_000;
            let to = from + 86_399_999;
            d.matches = matches.query_row(params![from, to, lo, hi], |r| r.get(0))?;
            d.bans = bans.query_row(params![from, to, lo, hi, champion_id], |r| r.get(0))?;
        }
        out.reverse();
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::BuildRow;
    use hpl_shared::{Bracket, Skill, Tier};

    const DAY: i64 = 86_400_000;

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
            skill_max_order: [Skill::Q, Skill::W, Skill::E],
            extra: Default::default(),
        }
    }

    /// Champion 1 (mid) with jungler 2 twice (one win), jungler 3 is the enemy.
    fn repo() -> Repo {
        let r = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        for (m, day, win) in [("a", 10, true), ("b", 11, false)] {
            let rows = vec![
                row(m, 1, Role::Mid, win),
                row(m, 2, Role::Jungle, win),
                row(m, 3, Role::Jungle, !win),
                row(m, 4, Role::Mid, !win),
            ];
            r.insert_match(m, "26.10", Tier::Gold, day * DAY, &rows, &[4])
                .unwrap();
        }
        r
    }

    #[test]
    fn allies_share_the_result_and_enemies_are_left_out() {
        let got = repo()
            .ally_counts("26.10", 1, Role::Mid, Bracket::Gold)
            .unwrap();
        assert_eq!(
            got,
            [PairCount {
                first: 1,
                second: 2,
                second_role: Role::Jungle,
                games: 2,
                wins: 1
            }]
        );
    }

    #[test]
    fn duo_pairs_both_teams() {
        let mut got = repo()
            .duo_counts("26.10", Role::Mid, Role::Jungle, Bracket::Gold)
            .unwrap();
        got.sort_by_key(|p| p.first);
        let short: Vec<(u32, u32, u64, u64)> = got
            .iter()
            .map(|p| (p.first, p.second, p.games, p.wins))
            .collect();
        assert_eq!(short, [(1, 2, 2, 1), (4, 3, 2, 1)]);
    }

    #[test]
    fn days_carry_matches_picks_wins_and_bans() {
        let got = repo().day_counts(1, Role::Mid, Bracket::Gold, 30).unwrap();
        let short: Vec<(u64, u64, u64, u64, u64)> = got
            .iter()
            .map(|d| (d.day, d.matches, d.games, d.wins, d.bans))
            .collect();
        assert_eq!(short, [(10, 1, 1, 1, 0), (11, 1, 1, 0, 0)]);
        assert_eq!(got[0].patch, "26.10");
        let banned = repo().day_counts(4, Role::Mid, Bracket::Gold, 1).unwrap();
        assert_eq!(banned.len(), 1);
        assert_eq!((banned[0].day, banned[0].bans), (11, 1));
    }
}
