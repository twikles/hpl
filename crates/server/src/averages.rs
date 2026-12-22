//! Averages of one champion in a role and a rank range, computed from the
//! end-of-game figures stored on `builds` (no Riot call).

use hpl_shared::{RankAverages, Role, TierRange};

use crate::db::AverageSums;

/// Games shorter than this are remakes: they would drag every average down.
pub const MIN_DURATION_S: u32 = 300;

/// What identifies an answer, apart from its figures.
pub struct Scope {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    pub from_previous_patch: bool,
    pub range: TierRange,
}

/// `None` without a single counted game. `low_data` under `min_games`.
pub fn build(sums: &AverageSums, scope: Scope, min_games: u32) -> Option<RankAverages> {
    if sums.games == 0 || sums.duration_s == 0 {
        return None;
    }
    let games = u32::try_from(sums.games).unwrap_or(u32::MAX);
    let per_game = |total: u64| total as f64 / sums.games as f64;
    // Ratio of the sums, like the profile's CS per minute.
    let per_min = |total: u64| total as f64 * 60.0 / sums.duration_s as f64;
    Some(RankAverages {
        champion_id: scope.champion_id,
        role: scope.role,
        patch: scope.patch,
        from_previous_patch: scope.from_previous_patch,
        bracket: scope.range.min,
        bracket_max: scope.range.max,
        games,
        low_data: games < min_games,
        duration_s: per_game(sums.duration_s),
        kills: per_game(sums.kills),
        deaths: per_game(sums.deaths),
        assists: per_game(sums.assists),
        cs_per_min: per_min(sums.cs),
        gold_per_min: per_min(sums.gold),
        damage_per_min: per_min(sums.damage),
        damage_taken_per_min: per_min(sums.damage_taken),
        vision_per_min: per_min(sums.vision_score),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, Tier};

    fn scope() -> Scope {
        Scope {
            champion_id: 103,
            role: Role::Mid,
            patch: "26.10".into(),
            from_previous_patch: false,
            range: TierRange {
                min: Bracket::Gold,
                max: Some(Tier::Platinum),
            },
        }
    }

    fn sums(games: u64) -> AverageSums {
        AverageSums {
            games,
            duration_s: games * 1800,
            kills: games * 6,
            deaths: games * 4,
            assists: games * 9,
            cs: games * 210,
            gold: games * 12_000,
            damage: games * 21_000,
            damage_taken: games * 18_000,
            vision_score: games * 30,
        }
    }

    #[test]
    fn figures_are_per_game_and_per_minute() {
        let a = build(&sums(4), scope(), 3).unwrap();
        assert_eq!((a.games, a.low_data), (4, false));
        assert_eq!((a.kills, a.deaths, a.assists), (6.0, 4.0, 9.0));
        assert_eq!((a.cs_per_min, a.gold_per_min), (7.0, 400.0));
        assert_eq!((a.damage_per_min, a.damage_taken_per_min), (700.0, 600.0));
        assert_eq!((a.vision_per_min, a.duration_s), (1.0, 1800.0));
        assert_eq!(
            (a.bracket, a.bracket_max),
            (Bracket::Gold, Some(Tier::Platinum))
        );
    }

    #[test]
    fn small_samples_are_flagged_and_empty_ones_absent() {
        assert!(build(&sums(2), scope(), 3).unwrap().low_data);
        assert!(!build(&sums(3), scope(), 3).unwrap().low_data);
        assert!(build(&sums(0), scope(), 3).is_none());
    }
}
