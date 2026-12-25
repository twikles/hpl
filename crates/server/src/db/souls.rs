//! Dragon soul of each crawled match (`matches.soul`: NULL unknown, '' none
//! taken, else the element; `soul_team`: who took it).

use hpl_shared::{Role, TierRange};

use rusqlite::params;

use super::{rank_bounds, role_str, Repo, Result};

/// A champion's games by soul and by side.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SoulRow {
    /// Empty: no soul was taken.
    pub element: String,
    /// The champion's team took it.
    pub taken: bool,
    pub games: u32,
    pub wins: u32,
    /// Start of the oldest of these games.
    pub first_ms: Option<i64>,
}

impl Repo {
    pub fn set_match_soul(&self, match_id: &str, element: &str, team: u32) -> Result<()> {
        self.lock().execute(
            "UPDATE matches SET soul = ?2, soul_team = ?3 WHERE match_id = ?1",
            params![match_id, element, team],
        )?;
        Ok(())
    }

    /// Games whose soul is unknown (stored before it was read) and remakes are
    /// left out; a game of unknown duration is kept.
    pub fn champion_souls(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<Vec<SoulRow>> {
        let (lo, hi) = rank_bounds(range);
        let conn = self.read();
        let mut st = conn.prepare_cached(
            "SELECT m.soul, m.soul <> '' AND b.team_id = m.soul_team,
                    COUNT(*), SUM(b.win), MIN(m.game_creation)
             FROM builds b JOIN matches m ON m.match_id = b.match_id
             WHERE b.patch = ?1 AND b.champion_id = ?2 AND b.role = ?3
               AND b.tier_rank BETWEEN ?4 AND ?5 AND m.soul IS NOT NULL
               AND (m.soul = '' OR b.team_id IS NOT NULL)
               AND (b.duration_s IS NULL OR b.duration_s >= 300)
             GROUP BY 1, 2 ORDER BY 1, 2",
        )?;
        let rows = st
            .query_map(params![patch, champion_id, role_str(role), lo, hi], |r| {
                Ok(SoulRow {
                    element: r.get(0)?,
                    taken: r.get(1)?,
                    games: r.get(2)?,
                    wins: r.get(3)?,
                    first_ms: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{Bracket, Skill, Tier};

    use super::*;
    use crate::types::{BuildExtra, BuildRow};

    fn build(match_id: &str, win: bool, team_id: u32) -> BuildRow {
        BuildRow {
            match_id: match_id.into(),
            patch: "26.9".into(),
            champion_id: 1,
            role: Role::Mid,
            win,
            primary_style_id: 8100,
            sub_style_id: 8300,
            perk_ids: vec![],
            shard_ids: vec![],
            spells: [4, 14],
            start_items: vec![],
            core_items: vec![],
            core_times_min: vec![],
            boots: None,
            skill_path: vec![],
            skill_max_order: Some([Skill::Q, Skill::W, Skill::E]),
            extra: BuildExtra {
                team_id: Some(team_id),
                ..Default::default()
            },
        }
    }

    #[test]
    fn souls_are_counted_by_side_and_unknown_games_left_out() {
        let r = Repo::open(":memory:").unwrap();
        let game = |id: &str, at, win, team, soul: Option<(&str, u32)>| {
            r.insert_match(id, "26.9", Tier::Diamond, at, &[build(id, win, team)], &[])
                .unwrap();
            if let Some((element, taker)) = soul {
                r.set_match_soul(id, element, taker).unwrap();
            }
        };
        game("A", 30, true, 100, Some(("FIRE", 100)));
        game("B", 20, false, 200, Some(("FIRE", 200)));
        game("C", 40, false, 100, Some(("FIRE", 200)));
        game("D", 50, true, 100, Some(("", 0)));
        game("OLD", 1, true, 100, None);
        // A build without its team cannot be put on a side.
        let mut unknown = build("E", true, 100);
        unknown.extra.team_id = None;
        r.insert_match("E", "26.9", Tier::Diamond, 60, &[unknown], &[])
            .unwrap();
        r.set_match_soul("E", "FIRE", 100).unwrap();
        let rows = r
            .champion_souls("26.9", 1, Role::Mid, Bracket::Diamond)
            .unwrap();
        let row = |element: &str, taken, games, wins, first| SoulRow {
            element: element.into(),
            taken,
            games,
            wins,
            first_ms: Some(first),
        };
        assert_eq!(
            rows,
            [
                row("", false, 1, 1, 50),
                row("FIRE", false, 1, 0, 40),
                row("FIRE", true, 2, 1, 20),
            ]
        );
        r.purge_all().unwrap();
        assert!(r
            .champion_souls("26.9", 1, Role::Mid, Bracket::Diamond)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn remakes_are_left_out_and_unknown_durations_kept() {
        let r = Repo::open(":memory:").unwrap();
        for (id, at, duration_s) in [
            ("remake", 1, Some(299)),
            ("short", 20, Some(300)),
            ("unknown", 30, None),
        ] {
            let mut b = build(id, true, 100);
            b.extra.duration_s = duration_s;
            r.insert_match(id, "26.9", Tier::Diamond, at, &[b], &[])
                .unwrap();
            r.set_match_soul(id, "", 0).unwrap();
        }
        let rows = r
            .champion_souls("26.9", 1, Role::Mid, Bracket::Diamond)
            .unwrap();
        assert_eq!((rows[0].games, rows[0].first_ms), (2, Some(20)));
    }
}
