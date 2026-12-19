//! Read-only figures about the crawl, for `/v1/meta`.

use hpl_shared::{Role, Tier, TierRange};
use rusqlite::params;

use super::{parse_role, rank_bounds, Repo, Result};

impl Repo {
    /// Stored matches (with a patch, i.e. not only seen) whose game started
    /// at or after `since_ms`.
    pub fn matches_stored_since(&self, since_ms: i64) -> Result<u64> {
        Ok(self.lock().query_row(
            "SELECT COUNT(*) FROM matches WHERE patch IS NOT NULL AND game_creation >= ?1",
            params![since_ms],
            |r| r.get(0),
        )?)
    }

    /// Games of `champion_id` per role on `patch` in `range`, most played
    /// first (ties by role name).
    pub fn role_counts(
        &self,
        patch: &str,
        champion_id: u32,
        range: impl Into<TierRange>,
    ) -> Result<Vec<(Role, u32)>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.lock();
        let mut st = conn.prepare_cached(
            "SELECT role, COUNT(*) FROM builds
             WHERE patch = ?1 AND champion_id = ?2 AND tier_rank BETWEEN ?3 AND ?4
             GROUP BY role ORDER BY COUNT(*) DESC, role ASC",
        )?;
        let raw = st
            .query_map(params![patch, champion_id, lo, hi], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        raw.into_iter()
            .map(|(role, n)| Ok((parse_role(&role)?, n)))
            .collect()
    }

    /// Players never crawled yet, per tier (tiers without any are absent).
    pub fn pending_players_by_tier(&self) -> Result<Vec<(Tier, u64)>> {
        let conn = self.lock();
        let mut st = conn.prepare(
            "SELECT tier, COUNT(*) FROM players WHERE last_crawled_at IS NULL GROUP BY tier",
        )?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut out: Vec<(Tier, u64)> = rows
            .into_iter()
            .filter_map(|(t, n)| Tier::from_riot(&t).map(|t| (t, n)))
            .collect();
        out.sort_by_key(|(t, _)| t.rank());
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_pending_players_and_recent_matches() {
        let repo = Repo::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        repo.upsert_players(&[
            ("a".into(), "GOLD".into()),
            ("b".into(), "GOLD".into()),
            ("c".into(), "DIAMOND".into()),
        ])
        .unwrap();
        repo.mark_player_crawled("b", 1).unwrap();
        assert_eq!(
            repo.pending_players_by_tier().unwrap(),
            vec![(Tier::Gold, 1), (Tier::Diamond, 1)]
        );
        assert_eq!(repo.matches_stored_since(0).unwrap(), 0);
        repo.insert_match("EUW1_1", "14.1", Tier::Gold, 5_000, &[], &[])
            .unwrap();
        repo.insert_match("EUW1_2", "14.1", Tier::Gold, 9_000, &[], &[])
            .unwrap();
        repo.mark_match_seen("EUW1_3").unwrap();
        assert_eq!(repo.matches_stored_since(0).unwrap(), 2);
        assert_eq!(repo.matches_stored_since(6_000).unwrap(), 1);
        // The bound is inclusive.
        assert_eq!(repo.matches_stored_since(9_000).unwrap(), 1);
        assert_eq!(repo.matches_stored_since(9_001).unwrap(), 0);
    }
}

#[cfg(test)]
mod duel_tests {
    use super::*;
    use crate::types::BuildRow;
    use hpl_shared::Skill;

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
}
