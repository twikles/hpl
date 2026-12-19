//! Per-patch curve of one champion, from per-patch figures (live or archived).

use hpl_shared::{PatchPoint, Role};

use crate::db::PatchFigures;

fn ratio(n: u64, d: u64) -> f64 {
    if d == 0 {
        0.0
    } else {
        n as f64 / d as f64
    }
}

/// The point of `champion_id` on one patch, `None` when it was never picked
/// nor banned there. `role` is a filter already applied to `figures.picks`
/// by the caller (so all roles add up when it is `None`).
pub fn point(
    patch: &str,
    champion_id: u32,
    role: Option<Role>,
    figures: &PatchFigures,
    min_games: u32,
) -> Option<PatchPoint> {
    let (games, wins) = figures
        .picks
        .iter()
        .filter(|c| c.champion_id == champion_id && role.is_none_or(|r| c.role == r))
        .fold((0u64, 0u64), |(g, w), c| (g + c.games, w + c.wins));
    let bans = figures.bans.get(&champion_id).copied().unwrap_or(0);
    if games == 0 && bans == 0 {
        return None;
    }
    Some(PatchPoint {
        patch: patch.to_string(),
        games: u32::try_from(games).unwrap_or(u32::MAX),
        win_rate: ratio(wins, games),
        pick_rate: ratio(games, figures.matches),
        ban_rate: ratio(bans, figures.matches),
        low_data: games < u64::from(min_games),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::RoleCount;
    use std::collections::HashMap;

    fn figs() -> PatchFigures {
        PatchFigures {
            matches: 100,
            picks: vec![
                RoleCount {
                    champion_id: 1,
                    role: Role::Mid,
                    games: 20,
                    wins: 12,
                },
                RoleCount {
                    champion_id: 1,
                    role: Role::Top,
                    games: 10,
                    wins: 3,
                },
                RoleCount {
                    champion_id: 2,
                    role: Role::Mid,
                    games: 50,
                    wins: 25,
                },
            ],
            bans: HashMap::from([(1, 5), (3, 9)]),
        }
    }

    #[test]
    fn all_roles_add_up_and_a_role_filters() {
        let p = point("26.9", 1, None, &figs(), 15).unwrap();
        assert_eq!(p.games, 30);
        assert!((p.win_rate - 0.5).abs() < 1e-9);
        assert!((p.pick_rate - 0.3).abs() < 1e-9);
        assert!((p.ban_rate - 0.05).abs() < 1e-9);
        assert!(!p.low_data);
        let m = point("26.9", 1, Some(Role::Mid), &figs(), 25).unwrap();
        assert_eq!(m.games, 20);
        assert!((m.win_rate - 0.6).abs() < 1e-9);
        assert!(m.low_data);
    }

    #[test]
    fn banned_only_is_a_point_and_unknown_is_none() {
        let b = point("26.9", 3, None, &figs(), 15).unwrap();
        assert_eq!((b.games, b.win_rate), (0, 0.0));
        assert!((b.ban_rate - 0.09).abs() < 1e-9);
        assert!(point("26.9", 99, None, &figs(), 15).is_none());
        // Bans carry no role: with a role filter the ban rate is the champion's overall one.
        assert!(point("26.9", 2, Some(Role::Top), &figs(), 15).is_none());
        let only_bans = point("26.9", 1, Some(Role::Support), &figs(), 15).unwrap();
        assert_eq!(only_bans.games, 0);
        assert!((only_bans.ban_rate - 0.05).abs() < 1e-9);
    }
}
