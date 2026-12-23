//! Compact timelines of the games a player opened (same retention as the
//! match summaries). `body` is NULL when Riot has no timeline for the game.

use hpl_shared::MatchTimeline;
use rusqlite::{params, OptionalExtension};

use super::{from_json, json, Repo, Result};

impl Repo {
    /// Stores the timeline of a game whose summary is stored (nothing
    /// otherwise: it could have been erased in the meantime).
    pub fn put_match_timeline(&self, id: &str, timeline: Option<&MatchTimeline>) -> Result<()> {
        let body = timeline.map(json).transpose()?;
        self.lock().execute(
            "INSERT OR REPLACE INTO match_timelines(match_id, game_creation, body)
             SELECT match_id, game_creation, ?2 FROM match_summaries WHERE match_id = ?1",
            params![id, body],
        )?;
        Ok(())
    }

    /// `None`: never asked; `Some(None)`: unavailable.
    pub fn match_timeline(&self, id: &str) -> Result<Option<Option<MatchTimeline>>> {
        let body: Option<Option<String>> = self
            .read()
            .query_row(
                "SELECT body FROM match_timelines WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        body.map(|b| b.map(|b| from_json(&b)).transpose())
            .transpose()
    }

    /// Stores the counts of a game whose summary is stored (nothing otherwise);
    /// `None`: Riot has no timeline for it.
    pub fn put_early_deaths(&self, id: &str, deaths: Option<&[u32]>) -> Result<()> {
        let body = deaths.map(|d| json(&d)).transpose()?;
        self.lock().execute(
            "INSERT OR REPLACE INTO early_deaths(match_id, game_creation, deaths)
             SELECT match_id, game_creation, ?2 FROM match_summaries WHERE match_id = ?1",
            params![id, body],
        )?;
        Ok(())
    }

    /// `None`: never read; `Some(None)`: unavailable.
    pub fn early_deaths(&self, id: &str) -> Result<Option<Option<Vec<u32>>>> {
        let body: Option<Option<String>> = self
            .read()
            .query_row(
                "SELECT deaths FROM early_deaths WHERE match_id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        body.map(|b| b.map(|b| from_json(&b)).transpose())
            .transpose()
    }

    /// Same contract as `prune_match_summaries`.
    pub fn prune_match_timelines(&self, before_ms: i64, limit: usize) -> Result<usize> {
        let counts = self.lock().execute(
            "DELETE FROM early_deaths WHERE match_id IN (
               SELECT match_id FROM early_deaths
               WHERE game_creation < ?1 ORDER BY game_creation LIMIT ?2)",
            params![before_ms, limit as i64],
        )?;
        let timelines = self.lock().execute(
            "DELETE FROM match_timelines WHERE match_id IN (
               SELECT match_id FROM match_timelines
               WHERE game_creation < ?1 ORDER BY game_creation LIMIT ?2)",
            params![before_ms, limit as i64],
        )?;
        Ok(timelines.max(counts))
    }
}

#[cfg(test)]
mod tests {
    use hpl_shared::{ItemEvent, MatchSummary, MatchTimeline};

    use super::*;
    use crate::player::parse::parse_match;

    fn summary(id: &str, creation: i64, puuid: &str) -> MatchSummary {
        let body = include_str!("../../tests/fixtures/match_full.json");
        let mut m = parse_match(&serde_json::from_str(body).unwrap()).unwrap();
        m.match_id = id.to_string();
        m.game_creation = creation;
        for (i, p) in m.participants.iter_mut().enumerate() {
            p.puuid = format!("{puuid}{i}");
        }
        m
    }

    fn timeline() -> MatchTimeline {
        MatchTimeline {
            gold: vec![vec![500]; 10],
            cs: vec![vec![12]; 10],
            damage: vec![vec![300]; 10],
            events: None,
            xp: Vec::new(),
            skills: vec![vec![1, 2]; 10],
            kills: vec![vec![1; 10]; 10],
            executions: vec![2; 10],
            items: vec![vec![ItemEvent {
                at_ms: 5,
                item_id: 1001,
                sold: true,
            }]],
        }
    }

    #[test]
    fn a_timeline_is_stored_only_for_a_stored_game() {
        let r = Repo::open(":memory:").unwrap();
        r.put_match_timeline("M1", Some(&timeline())).unwrap();
        assert_eq!(r.match_timeline("M1").unwrap(), None);
        r.put_match_summary(&summary("M1", 5, "p")).unwrap();
        assert_eq!(r.match_timeline("M1").unwrap(), None);
        r.put_match_timeline("M1", Some(&timeline())).unwrap();
        assert_eq!(r.match_timeline("M1").unwrap(), Some(Some(timeline())));
        r.put_match_timeline("M1", None).unwrap();
        assert_eq!(r.match_timeline("M1").unwrap(), Some(None));
    }

    #[test]
    fn pruning_erasing_and_purging_remove_timelines() {
        let r = Repo::open(":memory:").unwrap();
        for (id, creation, puuid) in [("OLD", 1, "a"), ("GONE", 50, "b"), ("KEPT", 50, "c")] {
            r.put_match_summary(&summary(id, creation, puuid)).unwrap();
            r.put_match_timeline(id, Some(&timeline())).unwrap();
        }
        let has = |id| r.match_timeline(id).unwrap().is_some();
        assert_eq!(r.prune_match_timelines(10, 100).unwrap(), 1);
        assert!(!has("OLD"));
        r.forget_puuid("b3").unwrap();
        assert!(!has("GONE") && has("KEPT"));
        r.purge_all().unwrap();
        assert!(!has("KEPT"));
    }
}
