//! Sums of the end-of-game figures of one champion, for the rank averages.

use hpl_shared::{Role, TierRange};
use rusqlite::{params, OptionalExtension};

use super::{parse_role, rank_bounds, role_str, Repo, Result};
use crate::averages::MIN_DURATION_S;

/// Totals over the counted games.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AverageSums {
    pub games: u64,
    pub duration_s: u64,
    pub kills: u64,
    pub deaths: u64,
    pub assists: u64,
    pub cs: u64,
    pub gold: u64,
    pub damage: u64,
    pub damage_taken: u64,
    pub vision_score: u64,
}

/// A game that counts: ranked solo (420), not a remake (`?5` = shortest
/// duration), every figure present.
macro_rules! usable {
    () => {
        "queue_id = 420 AND duration_s >= ?5
         AND kills IS NOT NULL AND deaths IS NOT NULL AND assists IS NOT NULL
         AND cs IS NOT NULL AND gold IS NOT NULL AND damage IS NOT NULL
         AND damage_taken IS NOT NULL AND vision_score IS NOT NULL"
    };
}

impl Repo {
    /// Role of `champion_id` with the most counted games on `patch` in
    /// `range`, with that number; `None` without any.
    pub fn average_role(
        &self,
        patch: &str,
        champion_id: u32,
        range: impl Into<TierRange>,
    ) -> Result<Option<(Role, u64)>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.read();
        let mut st = conn.prepare_cached(concat!(
            "SELECT role, COUNT(*) FROM builds
             WHERE patch = ?1 AND champion_id = ?2 AND tier_rank BETWEEN ?3 AND ?4 AND ",
            usable!(),
            " GROUP BY role ORDER BY COUNT(*) DESC, role ASC LIMIT 1"
        ))?;
        let top: Option<(String, u64)> = st
            .query_row(params![patch, champion_id, lo, hi, MIN_DURATION_S], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        top.map(|(role, games)| Ok((parse_role(&role)?, games)))
            .transpose()
    }

    /// Solo queue games of `champion_id` in `role` on `patch` in `range` that
    /// carry every figure and are not remakes (all averages share one sample).
    /// Served by `idx_builds_tier`.
    pub fn average_sums(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<AverageSums> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.read();
        let mut st = conn.prepare_cached(concat!(
            "SELECT COUNT(*), TOTAL(duration_s), TOTAL(kills), TOTAL(deaths), TOTAL(assists),
               TOTAL(cs), TOTAL(gold), TOTAL(damage), TOTAL(damage_taken), TOTAL(vision_score)
             FROM builds
             WHERE patch = ?1 AND champion_id = ?2 AND tier_rank BETWEEN ?3 AND ?4
               AND role = ?6 AND ",
            usable!()
        ))?;
        let sums = st.query_row(
            params![patch, champion_id, lo, hi, MIN_DURATION_S, role_str(role)],
            |r| {
                // TOTAL() is a float, 0.0 without rows; the sums are whole.
                let n = |i: usize| r.get::<_, f64>(i).map(|v| v as u64);
                Ok(AverageSums {
                    games: r.get(0)?,
                    duration_s: n(1)?,
                    kills: n(2)?,
                    deaths: n(3)?,
                    assists: n(4)?,
                    cs: n(5)?,
                    gold: n(6)?,
                    damage: n(7)?,
                    damage_taken: n(8)?,
                    vision_score: n(9)?,
                })
            },
        )?;
        Ok(sums)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{BuildExtra, BuildRow};
    use hpl_shared::{Bracket, Skill, Tier};

    fn row(m: &str, kills: u32, extra: impl FnOnce(&mut BuildExtra)) -> BuildRow {
        let mut e = BuildExtra {
            duration_s: Some(1200),
            queue_id: Some(420),
            kills: Some(kills),
            deaths: Some(2),
            assists: Some(3),
            cs: Some(100),
            gold: Some(8000),
            damage: Some(9000),
            vision_score: Some(20),
            damage_taken: Some(10_000),
            ..Default::default()
        };
        extra(&mut e);
        BuildRow {
            match_id: m.into(),
            patch: "26.10".into(),
            champion_id: 1,
            role: Role::Mid,
            win: true,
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
            extra: e,
        }
    }

    #[test]
    fn remakes_other_queues_and_rows_without_figures_are_left_out() {
        let r = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        let games = [
            row("a", 4, |_| {}),
            row("b", 6, |e| e.duration_s = Some(1800)),
            row("remake", 50, |e| e.duration_s = Some(MIN_DURATION_S - 1)),
            row("flex", 50, |e| e.queue_id = Some(440)),
            row("old", 50, |e| *e = BuildExtra::default()),
            row("partial", 50, |e| e.cs = None),
        ];
        for g in games {
            let id = g.match_id.clone();
            r.insert_match(&id, "26.10", Tier::Gold, 1, &[g], &[])
                .unwrap();
        }
        let s = r
            .average_sums("26.10", 1, Role::Mid, Bracket::Gold)
            .unwrap();
        assert_eq!((s.games, s.kills, s.duration_s, s.cs), (2, 10, 3000, 200));
        assert_eq!((s.gold, s.vision_score), (16_000, 40));
        // Other tier, role, champion or patch: nothing.
        for s in [
            r.average_sums("26.10", 1, Role::Mid, Bracket::Master),
            r.average_sums("26.10", 1, Role::Top, Bracket::Gold),
            r.average_sums("26.10", 2, Role::Mid, Bracket::Gold),
            r.average_sums("26.9", 1, Role::Mid, Bracket::Gold),
        ] {
            assert_eq!(s.unwrap(), AverageSums::default());
        }
    }
}
