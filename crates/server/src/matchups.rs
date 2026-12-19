//! Lane matchups of one champion from its duel counts.

use hpl_shared::Matchup;

use crate::db::DuelCount;

/// Fewest games against an opponent for the duel to be shown.
pub const MIN_PAIR_GAMES: u64 = 50;
/// Length of the best and worst lists.
pub const TOP: usize = 5;

/// `(matchups, best, worst)`: duels with at least [`MIN_PAIR_GAMES`] games
/// sorted by win rate (best first, ties by games then opponent id); `best`
/// holds the first [`TOP`] above 50 %, `worst` the last [`TOP`] below 50 %.
pub fn build(duels: &[DuelCount]) -> (Vec<Matchup>, Vec<Matchup>, Vec<Matchup>) {
    let mut all: Vec<Matchup> = duels
        .iter()
        .filter(|d| d.games >= MIN_PAIR_GAMES)
        .map(|d| Matchup {
            opponent_id: d.opponent_id,
            games: u32::try_from(d.games).unwrap_or(u32::MAX),
            win_rate: d.wins as f64 / d.games as f64,
        })
        .collect();
    all.sort_by(|a, b| {
        b.win_rate
            .total_cmp(&a.win_rate)
            .then(b.games.cmp(&a.games))
            .then(a.opponent_id.cmp(&b.opponent_id))
    });
    let best = all
        .iter()
        .filter(|m| m.win_rate > 0.5)
        .take(TOP)
        .copied()
        .collect();
    let worst = all
        .iter()
        .rev()
        .filter(|m| m.win_rate < 0.5)
        .take(TOP)
        .copied()
        .collect();
    (all, best, worst)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(opponent_id: u32, games: u64, wins: u64) -> DuelCount {
        DuelCount {
            opponent_id,
            games,
            wins,
        }
    }

    #[test]
    fn pairs_under_fifty_games_are_absent_and_the_rest_is_ordered() {
        let (all, best, worst) = build(&[
            d(1, 49, 49), // too few games
            d(2, 100, 60),
            d(3, 50, 20),
            d(4, 200, 100),
            d(5, 80, 60),
        ]);
        let ids: Vec<u32> = all.iter().map(|m| m.opponent_id).collect();
        assert_eq!(ids, [5, 2, 4, 3]);
        assert!((all[0].win_rate - 0.75).abs() < 1e-9);
        assert_eq!(
            best.iter().map(|m| m.opponent_id).collect::<Vec<_>>(),
            [5, 2]
        );
        // 50 % exactly is neither best nor worst.
        assert_eq!(worst.iter().map(|m| m.opponent_id).collect::<Vec<_>>(), [3]);
    }

    #[test]
    fn lists_are_capped() {
        let duels: Vec<DuelCount> = (1..=20).map(|i| d(i, 100, 40 + u64::from(i))).collect();
        let (all, best, worst) = build(&duels);
        assert_eq!(all.len(), 20);
        assert_eq!(best.len(), TOP);
        assert_eq!(worst.len(), TOP);
        assert_eq!(worst[0].opponent_id, 1); // the worst of all
        assert_eq!(best[0].opponent_id, 20);
    }
}
