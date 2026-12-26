//! Lane matchups of one champion from its duel counts.

use hpl_shared::{CounterDuel, CounterStep, Matchup, COUNTER_MIN_GAMES};

use crate::db::{CounterCount, DuelCount};
use crate::tierlist::wilson_lower;

/// Fewest games against an opponent for the duel to be shown.
pub const MIN_PAIR_GAMES: u64 = 50;
/// Between these rates a duel is even: the champion page (`verdict` in
/// `Matchups.tsx`) shows it as neither good nor bad.
const GOOD_FROM: f64 = 0.52;
const BAD_TO: f64 = 0.48;
/// Length of the best and worst lists.
pub const TOP: usize = 5;

/// `(matchups, best, worst)`: duels with at least [`MIN_PAIR_GAMES`] games
/// sorted by win rate (best first, ties by games then opponent id). `best`
/// holds [`TOP`] duels from 52 %, ranked by the lower bound of their win rate,
/// `worst` [`TOP`] up to 48 %, ranked by the lower bound of their loss rate.
pub fn build(duels: &[DuelCount]) -> (Vec<Matchup>, Vec<Matchup>, Vec<Matchup>) {
    ranked(
        duels
            .iter()
            .filter(|d| d.games >= MIN_PAIR_GAMES)
            .map(|d| matchup(d.opponent_id, d.games, d.wins, None))
            .collect(),
    )
}

fn matchup(opponent_id: u32, games: u64, wins: u64, step: Option<CounterStep>) -> Matchup {
    Matchup {
        opponent_id,
        games: u32::try_from(games).unwrap_or(u32::MAX),
        win_rate: wins as f64 / games.max(1) as f64,
        step,
    }
}

fn ranked(mut all: Vec<Matchup>) -> (Vec<Matchup>, Vec<Matchup>, Vec<Matchup>) {
    all.sort_by(|a, b| {
        b.win_rate
            .total_cmp(&a.win_rate)
            .then(b.games.cmp(&a.games))
            .then(a.opponent_id.cmp(&b.opponent_id))
    });
    // Les deux listes pèsent le nombre de parties : un duel est d'autant plus
    // net que la borne prudente de son taux reste loin de 50 %.
    let wins = |m: &Matchup| (m.win_rate * f64::from(m.games)).round() as u64;
    let shortlist = |keep: fn(f64) -> bool, bound: &dyn Fn(&Matchup) -> f64| {
        let mut list: Vec<Matchup> = all.iter().filter(|m| keep(m.win_rate)).copied().collect();
        list.sort_by(|a, b| {
            bound(b)
                .total_cmp(&bound(a))
                .then(b.games.cmp(&a.games))
                .then(a.opponent_id.cmp(&b.opponent_id))
        });
        list.truncate(TOP);
        list
    };
    let best = shortlist(|rate| rate >= GOOD_FROM, &|m| {
        wilson_lower(wins(m), u64::from(m.games))
    });
    // Borne basse des défaites : la plus haute est la pire borne haute du taux.
    let worst = shortlist(|rate| rate <= BAD_TO, &|m| {
        let games = u64::from(m.games);
        wilson_lower(games - wins(m), games)
    });
    (all, best, worst)
}

/// The first widening step at which a duel has enough games, with its
/// `(games, wins)`.
fn first_step(c: &CounterCount, tier_is_all: bool) -> Option<((u64, u64), CounterStep)> {
    let (count, step) = [
        (c.tier, CounterStep::Tier),
        (c.all_ranks, CounterStep::AllRanks),
        (c.two_patches, CounterStep::TwoPatches),
    ]
    .into_iter()
    .find(|((games, _), _)| *games >= u64::from(COUNTER_MIN_GAMES))?;
    // With every rank chosen, the first step is not "your rank".
    let step = match step {
        CounterStep::Tier if tier_is_all => CounterStep::AllRanks,
        other => other,
    };
    Some((count, step))
}

/// Every duel reaching the counters' threshold, each at the first step where
/// it does, ranked by corrected rate (the screen picks among them).
pub fn counters(counts: &[CounterCount], tier_is_all: bool) -> Vec<CounterDuel> {
    let short = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
    let mut all: Vec<CounterDuel> = counts
        .iter()
        .filter_map(|c| {
            let ((games, wins), step) = first_step(c, tier_is_all)?;
            Some(CounterDuel::new(
                c.champion_id,
                short(games),
                short(wins),
                step,
            ))
        })
        .collect();
    let corrected = |d: &CounterDuel| (f64::from(d.wins) + 25.0) / (f64::from(d.games) + 50.0);
    all.sort_by(|a, b| {
        corrected(b)
            .total_cmp(&corrected(a))
            .then(a.champion_id.cmp(&b.champion_id))
    });
    all
}

/// Like [`build`] with each duel widened step by step. `counts` are those of
/// the opponents: the champion won the games they did not.
pub fn build_widened(
    counts: &[CounterCount],
    tier_is_all: bool,
) -> (Vec<Matchup>, Vec<Matchup>, Vec<Matchup>) {
    ranked(
        counts
            .iter()
            .filter_map(|c| {
                let ((games, lost), step) = first_step(c, tier_is_all)?;
                Some(matchup(c.champion_id, games, games - lost, Some(step)))
            })
            .collect(),
    )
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
    fn best_and_worst_weigh_the_number_of_games() {
        let (all, best, worst) = build(&[
            d(1, 50, 28),     // 56 % sur 50
            d(2, 2000, 1040), // 52 % sur 2 000
            d(3, 50, 22),     // 44 % sur 50
            d(4, 2000, 960),  // 48 % sur 2 000
        ]);
        let ids = |l: &[Matchup]| l.iter().map(|m| m.opponent_id).collect::<Vec<_>>();
        assert_eq!(ids(&best), [2, 1]);
        assert_eq!(ids(&worst), [4, 3]);
        // La liste complète garde l'ordre du taux affiché.
        assert_eq!(ids(&all), [1, 2, 4, 3]);
        assert!((best[1].win_rate - 0.56).abs() < 1e-9);
    }

    #[test]
    fn even_duels_leave_their_place_to_clear_ones() {
        let mut duels: Vec<DuelCount> = (1..=5).map(|i| d(i, 5000, 2590)).collect(); // 51.8 %
        duels.extend((11..=15).map(|i| d(i, 5000, 2410))); // 48.2 %
        duels.extend([d(6, 62, 34), d(7, 52, 28), d(16, 62, 28)]);
        let (all, best, worst) = build(&duels);
        let ids = |l: &[Matchup]| l.iter().map(|m| m.opponent_id).collect::<Vec<_>>();
        assert_eq!(
            (all.len(), ids(&best), ids(&worst)),
            (13, vec![6, 7], vec![16])
        );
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
