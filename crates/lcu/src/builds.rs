//! Which games the builds of champ select, of the running game and of the
//! overlay count: Emerald and above, every rank for what those are too few to
//! tell. The « Rang » setting is for the tier list and the pages.

use hpl_shared::{Bracket, ChampionStats, Role, StatsErrorKind, TierRange};

use crate::stats_client::{StatsError, StatsSource};

/// Emerald and above.
pub const BUILDS: TierRange = TierRange {
    min: Bracket::Emerald,
    max: None,
};
/// Where a build is looked for when [`BUILDS`] has too few games of it.
pub const EVERY_RANK: TierRange = TierRange {
    min: Bracket::All,
    max: None,
};

/// The usual build of a champion.
pub async fn usual<S: StatsSource>(
    source: &S,
    champion: u32,
    role: Option<Role>,
) -> Result<ChampionStats, StatsError> {
    let found = source.stats(champion, role, BUILDS).await;
    let few = match &found {
        Ok(stats) => stats.low_data,
        Err(StatsError(kind)) => *kind == StatsErrorKind::NoData,
    };
    if !few {
        return found;
    }
    match (found, source.stats(champion, role, EVERY_RANK).await) {
        (Ok(few), Ok(wide)) if wide.games <= few.games => Ok(few),
        (_, Ok(wide)) => Ok(wide),
        (found, Err(_)) => found,
    }
}

/// The build against the lane opponent among `enemies`.
pub async fn duel<S: StatsSource>(
    source: &S,
    champion: u32,
    role: Role,
    enemies: Vec<u32>,
    chosen: bool,
) -> Result<ChampionStats, StatsError> {
    let ask = |range| source.versus(champion, role, range, enemies.clone(), chosen);
    let found = ask(BUILDS).await?;
    if found.versus.is_some() {
        return Ok(found);
    }
    let Ok(mut wide) = ask(EVERY_RANK).await else {
        return Ok(found);
    };
    let Some(versus) = &mut wide.versus else {
        return Ok(found);
    };
    versus.all_ranks = Some(true);
    if !found.low_data {
        // The champion's own figures stay those of the usual build.
        wide.games = found.games;
        wide.win_rate = found.win_rate;
        wide.pick_rate = found.pick_rate;
        wide.ban_rate = found.ban_rate;
        wide.low_data = found.low_data;
        wide.role_share = found.role_share;
        wide.bracket = found.bracket;
        wide.bracket_max = found.bracket_max;
    }
    Ok(wide)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `(games in Emerald+, at every rank)` of the usual build and of the duel.
    struct Source {
        usual: (u32, u32),
        duel: (u32, u32),
    }

    fn stats(games: u32, range: TierRange) -> Result<ChampionStats, StatsError> {
        if games == 0 {
            return Err(StatsError(StatsErrorKind::NoData));
        }
        Ok(serde_json::from_value(serde_json::json!({
            "championId": 59, "role": "jungle", "patch": "16.24",
            "fromPreviousPatch": false, "lowData": games < 100, "games": games,
            "winRate": 0.5, "pickRate": 0.1, "banRate": 0.0,
            "runes": {"value": {"primaryStyleId": 1, "subStyleId": 2, "perkIds": [], "shardIds": []}, "games": 1, "winRate": 0.5},
            "spells": {"value": [4, 11], "games": 1, "winRate": 0.5},
            "startItems": {"value": [], "games": 1, "winRate": 0.5},
            "coreItems": {"value": [], "games": 1, "winRate": 0.5},
            "coreTimingsMin": [], "boots": null,
            "skillPath": {"value": [], "games": 1, "winRate": 0.5},
            "skillMaxOrder": ["Q", "E", "W"], "bracket": range.min
        }))
        .unwrap())
    }

    fn pick(games: (u32, u32), range: TierRange) -> u32 {
        if range == BUILDS {
            games.0
        } else {
            games.1
        }
    }

    impl StatsSource for Source {
        async fn stats(
            &self,
            _: u32,
            _: Option<Role>,
            range: TierRange,
        ) -> Result<ChampionStats, StatsError> {
            stats(pick(self.usual, range), range)
        }

        async fn versus(
            &self,
            _: u32,
            _: Role,
            range: TierRange,
            enemies: Vec<u32>,
            _: bool,
        ) -> Result<ChampionStats, StatsError> {
            let mut found = stats(pick(self.usual, range), range)?;
            let games = pick(self.duel, range);
            found.versus = (games > 0).then(|| hpl_shared::Versus {
                champion_id: enemies[0],
                games,
                all_ranks: None,
            });
            Ok(found)
        }
    }

    #[tokio::test]
    async fn the_usual_build_leaves_emerald_only_when_games_are_few() {
        for (games, range) in [
            ((7873, 10005), BUILDS),
            ((60, 400), EVERY_RANK),
            ((0, 40), EVERY_RANK),
            ((60, 60), BUILDS),
        ] {
            let source = Source {
                usual: games,
                duel: (0, 0),
            };
            let found = usual(&source, 59, None).await.unwrap();
            assert_eq!(found.bracket, range.min, "{games:?}");
        }
        let nothing = Source {
            usual: (0, 0),
            duel: (0, 0),
        };
        assert!(usual(&nothing, 59, None).await.is_err());
    }

    #[tokio::test]
    async fn a_rare_duel_is_taken_at_every_rank_and_says_so() {
        for (duels, games, wide) in [
            ((45, 60), Some(45), None),
            ((0, 60), Some(60), Some(true)),
            ((0, 0), None, None),
        ] {
            let source = Source {
                usual: (7873, 10005),
                duel: duels,
            };
            let found = duel(&source, 59, Role::Jungle, vec![64], true)
                .await
                .unwrap();
            assert_eq!(found.versus.map(|v| v.games), games);
            assert_eq!(found.versus.and_then(|v| v.all_ranks), wide);
            // The figures of the champion stay those of Emerald and above.
            assert_eq!((found.games, found.bracket), (7873, Bracket::Emerald));
        }
    }
}
