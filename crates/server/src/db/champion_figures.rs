//! Figures of a champion's page that the averages do not give, from what the
//! crawl already stored (no Riot call).

use hpl_shared::{ChampionFigures, Role, TierRange};

use super::{rank_bounds, role_str, Repo, Result};
use rusqlite::params;

/// Players of a side: a team share is only told from a game that has them all.
const TEAM: u32 = 5;

impl Repo {
    /// Every figure is `None` without a game that carries it.
    pub fn champion_figures(
        &self,
        patch: &str,
        champion_id: u32,
        role: Role,
        range: impl Into<TierRange>,
    ) -> Result<ChampionFigures> {
        let (lo, hi) = rank_bounds(range.into());
        let conn = self.read();
        let mut out = ChampionFigures::default();
        // Primary key prefix (metric, patch, role, rank): a few rows per rank.
        let mut sums = conn.prepare_cached(
            "SELECT total, games FROM (
               SELECT SUM(total) AS total, SUM(games) AS games FROM studio_sums
               WHERE metric = ?1 AND patch = ?2 AND role = ?3
                 AND tier_rank BETWEEN ?4 AND ?5 AND champion_id = ?6
             ) WHERE games > 0",
        )?;
        for (metric, into) in [
            ("cs_15", &mut out.cs15),
            ("gold_15", &mut out.gold15),
            ("xp_15", &mut out.xp15),
        ] {
            let mut rows =
                sums.query(params![metric, patch, role_str(role), lo, hi, champion_id])?;
            if let Some(row) = rows.next()? {
                *into = Some(row.get::<_, i64>(0)? as f64 / row.get::<_, i64>(1)? as f64);
            }
        }
        // Each of the champion's games, its side added up through the match id.
        let (kills, team_kills, damage, team_damage): (i64, i64, i64, i64) = conn.query_row(
            "SELECT COALESCE(SUM(ka), 0), COALESCE(SUM(k), 0),
                    COALESCE(SUM(d), 0), COALESCE(SUM(td), 0)
             FROM (
               SELECT b.kills + b.assists AS ka, SUM(t.kills) AS k,
                      b.damage AS d, SUM(t.damage) AS td
               FROM builds b JOIN builds t
                 ON t.match_id = b.match_id AND t.team_id = b.team_id
               WHERE b.patch = ?1 AND b.champion_id = ?2 AND b.role = ?3
                 AND b.tier_rank BETWEEN ?4 AND ?5
               GROUP BY b.match_id
               HAVING COUNT(t.kills) = ?6 AND COUNT(t.damage) = ?6
                 AND b.kills + b.assists IS NOT NULL AND b.damage IS NOT NULL
             )",
            params![patch, champion_id, role_str(role), lo, hi, TEAM],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        out.kill_participation = (team_kills > 0).then(|| kills as f64 / team_kills as f64);
        out.damage_share = (team_damage > 0).then(|| damage as f64 / team_damage as f64);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{Bracket, Skill, StudioMetric, Tier};

    use super::*;
    use crate::studio::{GameFigures, PlayerFigures};
    use crate::types::{BuildExtra, BuildRow};

    fn build(champion_id: u32, team: u32, kills: u32, assists: u32, damage: u32) -> BuildRow {
        BuildRow {
            match_id: "m".into(),
            patch: "26.9".into(),
            champion_id,
            role: Role::Mid,
            win: team == 100,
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
                team_id: Some(team),
                kills: Some(kills),
                assists: Some(assists),
                damage: Some(damage),
                ..Default::default()
            },
        }
    }

    fn played(values: &[(StudioMetric, u64)]) -> GameFigures {
        GameFigures {
            duration_s: 1800,
            players: vec![PlayerFigures {
                champion_id: 1,
                role: Role::Mid,
                blue: Some(true),
                values: values.to_vec(),
                damage: None,
            }],
        }
    }

    #[test]
    fn figures_are_averaged_and_shares_need_a_whole_team() {
        let r = Repo::open(":memory:").unwrap();
        // Game "a": a full team of five; 10 kills, 100 000 damage.
        let team: Vec<BuildRow> = [(1, 4, 2), (2, 3, 0), (3, 2, 0), (4, 1, 0), (5, 0, 0)]
            .iter()
            .map(|&(c, k, a)| {
                let mut row = build(c, 100, k, a, 20_000);
                row.match_id = "a".into();
                row
            })
            .collect();
        r.insert_match_with_studio(
            "a",
            "26.9",
            Tier::Diamond,
            1,
            &team,
            &[],
            &played(&[(StudioMetric::Cs15, 100), (StudioMetric::Gold15, 5000)]),
        )
        .unwrap();
        // Game "b": the champion alone, so no share can be told from it.
        let mut lone = build(1, 100, 9, 9, 90_000);
        lone.match_id = "b".into();
        r.insert_match_with_studio(
            "b",
            "26.9",
            Tier::Diamond,
            2,
            &[lone],
            &[],
            &played(&[(StudioMetric::Cs15, 131), (StudioMetric::Gold15, 4000)]),
        )
        .unwrap();
        let f = r
            .champion_figures("26.9", 1, Role::Mid, Bracket::Diamond)
            .unwrap();
        assert_eq!(f.cs15, Some(115.5));
        assert_eq!(f.gold15, Some(4500.0));
        assert_eq!(f.xp15, None);
        assert_eq!(f.kill_participation, Some(0.6));
        assert_eq!(f.damage_share, Some(0.2));
        let none = r
            .champion_figures("26.9", 99, Role::Mid, Bracket::Diamond)
            .unwrap();
        assert_eq!(none, ChampionFigures::default());
    }
}
