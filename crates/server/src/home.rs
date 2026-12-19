//! Home page figures derived from the tier list: top 3 per role, biggest
//! win-rate movers against the previous patch, most banned champions.

use hpl_shared::{BannedChampion, RoleTop, TierEntry, ROLES};

use crate::db::PatchFigures;
use crate::tierlist::compute;

/// Champions shown per role.
pub const TOP_PER_ROLE: usize = 3;
/// Champions in each of the rising / falling / most banned lists.
pub const LIST_LEN: usize = 5;

/// The part of the home answer that depends only on the stored games.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct HomeMeta {
    pub top_by_role: Vec<RoleTop>,
    pub rising: Vec<TierEntry>,
    pub falling: Vec<TierEntry>,
    pub most_banned: Vec<BannedChampion>,
}

/// Movers need `min_games` in both patches (the tier list only gives a delta
/// then) and a real move: rising > 0, falling < 0.
pub fn build(current: &PatchFigures, previous: Option<&PatchFigures>, min_games: u32) -> HomeMeta {
    let entries = compute(current, previous, min_games);
    let top_by_role = ROLES
        .iter()
        .filter_map(|role| {
            let top: Vec<TierEntry> = entries
                .iter()
                .filter(|e| e.role == *role)
                .take(TOP_PER_ROLE)
                .cloned()
                .collect();
            (!top.is_empty()).then_some(RoleTop {
                role: *role,
                entries: top,
            })
        })
        .collect();

    let mut movers: Vec<&TierEntry> = entries
        .iter()
        .filter(|e| e.win_rate_delta.is_some())
        .collect();
    let delta = |e: &TierEntry| e.win_rate_delta.unwrap_or(0.0);
    movers.sort_by(|a, b| {
        delta(b)
            .total_cmp(&delta(a))
            .then(a.champion_id.cmp(&b.champion_id))
    });
    let rising = movers
        .iter()
        .filter(|e| delta(e) > 0.0)
        .take(LIST_LEN)
        .map(|e| (*e).clone())
        .collect();
    let falling = movers
        .iter()
        .rev()
        .filter(|e| delta(e) < 0.0)
        .take(LIST_LEN)
        .map(|e| (*e).clone())
        .collect();

    let mut bans: Vec<(u32, u64)> = current.bans.iter().map(|(c, n)| (*c, *n)).collect();
    bans.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let most_banned = bans
        .into_iter()
        .filter(|(_, n)| *n > 0 && current.matches > 0)
        .take(LIST_LEN)
        .map(|(champion_id, n)| BannedChampion {
            champion_id,
            ban_rate: n as f64 / current.matches as f64,
            bans: n,
        })
        .collect();
    HomeMeta {
        top_by_role,
        rising,
        falling,
        most_banned,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::RoleCount;
    use hpl_shared::Role;
    use std::collections::HashMap;

    fn pick(champion_id: u32, role: Role, games: u64, wins: u64) -> RoleCount {
        RoleCount {
            champion_id,
            role,
            games,
            wins,
        }
    }

    #[test]
    fn top_three_per_role_movers_and_bans() {
        let cur = PatchFigures {
            matches: 1000,
            picks: vec![
                pick(1, Role::Mid, 200, 120), // 60 %, was 50 %
                pick(2, Role::Mid, 200, 80),  // 40 %, was 50 %
                pick(3, Role::Mid, 200, 100), // 50 %, was 50 %
                pick(4, Role::Mid, 200, 90),
                pick(5, Role::Top, 200, 110), // new: no delta
            ],
            bans: HashMap::from([(9, 300), (8, 100), (7, 0)]),
        };
        let prev = PatchFigures {
            matches: 1000,
            picks: vec![
                pick(1, Role::Mid, 200, 100),
                pick(2, Role::Mid, 200, 100),
                pick(3, Role::Mid, 200, 100),
                pick(4, Role::Mid, 20, 10), // too few games before: no delta
            ],
            bans: HashMap::new(),
        };
        let h = build(&cur, Some(&prev), 100);
        let mid = h.top_by_role.iter().find(|r| r.role == Role::Mid).unwrap();
        assert_eq!(mid.entries.len(), 3);
        assert_eq!(mid.entries[0].champion_id, 1);
        assert_eq!(h.top_by_role.len(), 2);
        assert_eq!(
            h.rising.iter().map(|e| e.champion_id).collect::<Vec<_>>(),
            [1]
        );
        assert_eq!(
            h.falling.iter().map(|e| e.champion_id).collect::<Vec<_>>(),
            [2]
        );
        assert_eq!(
            h.most_banned
                .iter()
                .map(|b| b.champion_id)
                .collect::<Vec<_>>(),
            [9, 8]
        );
        assert!((h.most_banned[0].ban_rate - 0.3).abs() < 1e-9);
    }

    #[test]
    fn without_a_previous_patch_there_are_no_movers() {
        let cur = PatchFigures {
            matches: 10,
            picks: vec![pick(1, Role::Top, 200, 100)],
            bans: HashMap::new(),
        };
        let h = build(&cur, None, 100);
        assert!(h.rising.is_empty() && h.falling.is_empty() && h.most_banned.is_empty());
        assert_eq!(h.top_by_role.len(), 1);
    }
}
