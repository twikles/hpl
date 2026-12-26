//! Tables of a champion's build page, computed from its stored builds.

use std::collections::BTreeMap;

use hpl_shared::{AfterCore, ChampionDetails, DurationPoint, RankItems, Rated, MIN_AFTER_CORE};

use crate::aggregate::{order_votes, without_trinkets};
use crate::types::BuildRow;

/// Longest list returned.
pub const TOP: usize = 8;
/// Items listed for each place of the build.
const SLOT_TOP: usize = 9;
/// Places counted, from the first legendary item to the sixth.
const SLOTS: usize = 6;
/// Items of a core, and the longest list of cores followed further.
const CORE: usize = 3;
const CORES: usize = 12;
/// Items listed for each place after a core.
const AFTER_TOP: usize = 5;
/// Games showing their skill order for those alone to make the table (the
/// default `MIN_GAMES`).
const ORDERS_MIN_GAMES: usize = 100;
/// Runes of the primary tree, first in `perk_ids`.
const PRIMARY_PERKS: usize = 4;

/// `(games, wins)` per distinct value, most played first (ties: smallest value).
fn count<T: Ord + Clone>(values: impl Iterator<Item = (T, bool)>) -> Vec<Rated<T>> {
    let mut groups: BTreeMap<T, (u32, u32)> = BTreeMap::new();
    for (value, win) in values {
        let g = groups.entry(value).or_default();
        g.0 += 1;
        g.1 += u32::from(win);
    }
    let mut out: Vec<Rated<T>> = groups
        .into_iter()
        .map(|(value, (games, wins))| Rated {
            value,
            games,
            win_rate: f64::from(wins) / f64::from(games),
        })
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(r.games)); // stable: ties keep value order
    out
}

fn top<T: Ord + Clone>(values: impl Iterator<Item = (T, bool)>) -> Vec<Rated<T>> {
    let mut all = count(values);
    all.truncate(TOP);
    all
}

/// What is bought at one place, among the games that got there.
fn at_place(rows: &[&BuildRow], place: usize, longest: usize) -> RankItems {
    let mut items = count(
        rows.iter()
            .filter_map(|r| Some((*r.core_items.get(place)?, r.win))),
    );
    let games = items.iter().map(|r| r.games).sum();
    items.truncate(longest);
    RankItems { games, items }
}

/// Fourth, fifth and sixth items after each core (whatever its order), for the
/// cores enough games go past.
fn after_core(rows: &[&BuildRow]) -> Vec<AfterCore> {
    let mut groups: BTreeMap<Vec<u32>, Vec<&BuildRow>> = BTreeMap::new();
    for r in rows.iter().filter(|r| r.core_items.len() > CORE) {
        let mut core = r.core_items[..CORE].to_vec();
        core.sort_unstable();
        groups.entry(core).or_default().push(r);
    }
    let mut groups: Vec<_> = groups
        .into_iter()
        .filter(|(_, rows)| rows.len() >= MIN_AFTER_CORE as usize)
        .collect();
    groups.sort_by_key(|(_, rows)| std::cmp::Reverse(rows.len()));
    groups.truncate(CORES);
    groups
        .into_iter()
        .map(|(core, rows)| AfterCore {
            core,
            ranks: (CORE..SLOTS)
                .map(|place| at_place(&rows, place, AFTER_TOP))
                .collect(),
        })
        .collect()
}

/// Lower bound of the duration bucket, in minutes.
fn bucket(seconds: u32) -> u32 {
    (seconds / 60 / 5 * 5).clamp(15, 40)
}

/// Fills every table that only needs the champion's own builds.
pub fn tables(rows: &[BuildRow]) -> ChampionDetails {
    let core = |n: usize| {
        top(rows
            .iter()
            .filter(move |r| r.core_items.len() >= n)
            .map(move |r| (r.core_items[..n].to_vec(), r.win)))
    };
    let skill = |o: [hpl_shared::Skill; 3]| o.map(|s| format!("{s:?}")).concat();
    let votes = order_votes(rows, ORDERS_MIN_GAMES);
    let orders: BTreeMap<String, [hpl_shared::Skill; 3]> =
        votes.iter().map(|(o, _)| (skill(*o), *o)).collect();
    let mut durations: BTreeMap<u32, (u32, u32)> = BTreeMap::new();
    for r in rows {
        if let Some(d) = r.extra.duration_s {
            let g = durations.entry(bucket(d)).or_default();
            g.0 += 1;
            g.1 += u32::from(r.win);
        }
    }
    let all: Vec<&BuildRow> = rows.iter().collect();
    let places: Vec<RankItems> = (0..SLOTS)
        .map(|place| at_place(&all, place, SLOT_TOP))
        .collect();
    let won_at = |place: usize| {
        let there = rows.iter().filter(|r| r.core_items.len() > place);
        let (games, wins) = there.fold((0u32, 0u32), |(g, w), r| (g + 1, w + u32::from(r.win)));
        f64::from(wins) / f64::from(games.max(1))
    };
    ChampionDetails {
        slot_win_rates: (0..SLOTS).map(won_at).collect(),
        slot_games: places.iter().map(|p| p.games).collect(),
        item_slots: places.into_iter().map(|p| p.items).collect(),
        after_core: after_core(&all),
        games: u32::try_from(rows.len()).unwrap_or(u32::MAX),
        perks: count(
            rows.iter()
                .flat_map(|r| r.perk_ids.iter().map(move |p| (*p, r.win))),
        ),
        shards: (0..3)
            .map(|i| {
                count(
                    rows.iter()
                        .filter_map(|r| Some((*r.shard_ids.get(i)?, r.win))),
                )
            })
            .collect(),
        spells: top(rows.iter().map(|r| (r.spells, r.win))),
        skill_orders: top(votes.iter().map(|(o, win)| (skill(*o), *win)))
            .into_iter()
            .map(|g| Rated {
                value: orders[&g.value],
                games: g.games,
                win_rate: g.win_rate,
            })
            .collect(),
        boots: top(rows.iter().filter_map(|r| Some((r.boots?, r.win)))),
        start_items: top(rows.iter().filter_map(|r| {
            let items = without_trinkets(&r.start_items);
            (!items.is_empty()).then_some((items, r.win))
        })),
        item_pairs: core(2),
        item_triples: core(3),
        item_quads: core(4),
        item_quints: core(5),
        primary_perks: count(rows.iter().flat_map(|r| {
            r.perk_ids
                .iter()
                .take(PRIMARY_PERKS)
                .map(move |p| (*p, r.win))
        })),
        secondary_perks: count(rows.iter().flat_map(|r| {
            r.perk_ids
                .iter()
                .skip(PRIMARY_PERKS)
                .map(move |p| (*p, r.win))
        })),
        completed_items: count(
            rows.iter()
                .flat_map(|r| r.core_items.iter().map(move |i| (*i, r.win))),
        ),
        by_duration: durations
            .into_iter()
            .map(|(from_min, (games, wins))| DurationPoint {
                from_min,
                games,
                win_rate: f64::from(wins) / f64::from(games),
            })
            .collect(),
        ..ChampionDetails::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Role, Skill::*};

    fn row(win: bool, core: &[u32], boots: u32, minutes: u32) -> BuildRow {
        BuildRow {
            match_id: "m".into(),
            patch: "26.10".into(),
            champion_id: 103,
            role: Role::Mid,
            win,
            primary_style_id: 8100,
            sub_style_id: 8200,
            perk_ids: vec![1, 2, 3, 4, 5, 6],
            shard_ids: vec![5008, 5008, 5011],
            spells: [4, 14],
            start_items: vec![1056, 2003],
            core_items: core.to_vec(),
            core_times_min: vec![],
            boots: Some(boots),
            skill_path: vec![Q, Q, Q, E, E, W],
            skill_max_order: Some([Q, E, W]),
            extra: crate::types::BuildExtra {
                duration_s: Some(minutes * 60),
                ..Default::default()
            },
        }
    }

    #[test]
    fn counts_the_fourth_and_fifth_legendary_apart_from_the_core() {
        let t = tables(&[row(true, &[10, 20, 30, 40, 50], 3020, 30)]);
        assert_eq!(t.item_slots[3][0].value, 40);
        assert_eq!(t.item_slots[4][0].value, 50);
        assert_eq!(t.item_triples[0].value, vec![10, 20, 30]);
    }

    #[test]
    fn follows_each_core_past_its_three_items() {
        let mut rows = vec![row(true, &[10, 20, 30, 40, 50, 60], 3020, 40); 20];
        // Same core in another order; others stop there or are too few.
        rows.extend(vec![row(false, &[30, 10, 20, 41], 3020, 30); 10]);
        rows.extend(vec![row(true, &[10, 20, 30], 3020, 20); 50]);
        rows.extend(vec![row(true, &[10, 20, 31, 30], 3020, 30); 29]);
        let t = tables(&rows);
        assert_eq!(t.slot_games, [109, 109, 109, 59, 20, 20]);
        let won: Vec<_> = t
            .slot_win_rates
            .iter()
            .map(|r| (r * 109.0).round())
            .collect();
        // 10 of the 109 are lost; all of the 59 that go on but those 10.
        assert_eq!((won[0], won[4]), (99.0, 109.0));
        assert!((t.slot_win_rates[3] - 49.0 / 59.0).abs() < 1e-9);
        assert_eq!(t.after_core.len(), 1);
        let after = &t.after_core[0];
        assert_eq!(after.core, [10, 20, 30]);
        let ranks: Vec<_> = after
            .ranks
            .iter()
            .map(|r| (r.games, r.items[0].value, r.items[0].games))
            .collect();
        assert_eq!(ranks, [(30, 40, 20), (20, 50, 20), (20, 60, 20)]);
        assert_eq!(after.ranks[0].items[1].value, 41);
    }

    #[test]
    fn counts_items_by_slot_and_by_set() {
        let rows = [
            row(true, &[10, 20, 30], 3020, 18),
            row(false, &[10, 20, 31], 3020, 27),
            row(true, &[11, 20], 3111, 52),
        ];
        let t = tables(&rows);
        assert_eq!(t.games, 3);
        assert_eq!(t.item_slots.len(), 6);
        assert_eq!(t.slot_games, [3, 3, 2, 0, 0, 0]);
        // Every completed item, whatever its place, counted once per game.
        assert!(t.completed_items.iter().all(|i| i.games <= t.games));
        // Item 20 is in all three, though never first.
        assert_eq!(
            (t.completed_items[0].value, t.completed_items[0].games),
            (20, 3)
        );
        assert_eq!(
            (t.item_slots[0][0].value, t.item_slots[0][0].games),
            (10, 2)
        );
        assert!((t.item_slots[0][0].win_rate - 0.5).abs() < 1e-9);
        // A set needs all its items: the third game has no triple.
        assert_eq!(t.item_pairs[0].value, vec![10, 20]);
        assert_eq!(t.item_triples.len(), 2);
        assert_eq!((t.boots[0].value, t.boots[0].games), (3020, 2));
        assert_eq!((t.spells[0].value, t.spells[0].games), ([4, 14], 3));
        assert_eq!(t.skill_orders[0].value, [Q, E, W]);
        assert_eq!(t.start_items[0].value, vec![1056, 2003]);
    }

    #[test]
    fn starting_purchases_are_counted_without_the_trinket() {
        let start = |items: &[u32]| {
            let mut r = row(true, &[], 3020, 30);
            r.start_items = items.to_vec();
            r
        };
        let t = tables(&[
            start(&[1056, 2003]),
            start(&[1056, 2003, 3340]),
            start(&[1056, 2003, 3363]),
            start(&[3364]),
        ]);
        assert_eq!(t.start_items.len(), 1);
        assert_eq!(t.start_items[0].value, vec![1056, 2003]);
        assert_eq!(t.start_items[0].games, 3);
    }

    #[test]
    fn counts_each_rune_and_each_shard_row() {
        let mut other = row(false, &[], 3020, 30);
        other.perk_ids[0] = 9;
        let t = tables(&[row(true, &[], 3020, 30), other]);
        let perk = |id| t.perks.iter().find(|p| p.value == id).map(|p| p.games);
        assert_eq!((perk(2), perk(1), perk(9)), (Some(2), Some(1), Some(1)));
        assert_eq!(t.shards.len(), 3);
        assert_eq!((t.shards[2][0].value, t.shards[2][0].games), (5011, 2));
    }

    #[test]
    fn groups_games_by_duration() {
        let t = tables(&[
            row(true, &[], 1, 14),
            row(false, &[], 1, 19),
            row(true, &[], 1, 26),
            row(true, &[], 1, 55),
        ]);
        let got: Vec<(u32, u32)> = t
            .by_duration
            .iter()
            .map(|p| (p.from_min, p.games))
            .collect();
        assert_eq!(got, [(15, 2), (25, 1), (40, 1)]);
        assert!((t.by_duration[0].win_rate - 0.5).abs() < 1e-9);
    }

    #[test]
    fn counts_the_sets_of_four_and_five_items() {
        let t = tables(&[
            row(true, &[10, 20, 30, 40, 50], 3020, 30),
            row(false, &[10, 20, 30], 3020, 30),
        ]);
        assert_eq!(t.item_quads[0].value, vec![10, 20, 30, 40]);
        assert_eq!(t.item_quints[0].value, vec![10, 20, 30, 40, 50]);
        assert_eq!((t.item_quads.len(), t.item_quints.len()), (1, 1));
    }

    #[test]
    fn splits_the_runes_of_each_tree() {
        let t = tables(&[row(true, &[], 3020, 30)]);
        let values = |v: &[Rated<u32>]| v.iter().map(|p| p.value).collect::<Vec<_>>();
        assert_eq!(values(&t.primary_perks), [1, 2, 3, 4]);
        assert_eq!(values(&t.secondary_perks), [5, 6]);
    }

    #[test]
    fn lists_nine_items_in_each_slot_and_eight_elsewhere() {
        let rows: Vec<BuildRow> = (1..=12).map(|i| row(true, &[i], 3000 + i, 30)).collect();
        let t = tables(&rows);
        assert_eq!(t.item_slots[0].len(), 9);
        assert_eq!(t.boots.len(), 8);
    }

    #[test]
    fn orders_come_from_the_points_until_enough_games_show_theirs() {
        let mut old = row(true, &[], 3020, 16);
        old.skill_max_order = None;
        old.skill_path = vec![Q, Q, W];
        let mut tied = row(true, &[], 3020, 30);
        tied.skill_path = vec![Q, W, E];
        let t = tables(&[old.clone(), tied]);
        // The row with tied points (one each) gives no vote.
        assert_eq!(t.skill_orders.len(), 1);
        assert_eq!(t.skill_orders[0].value, [Q, W, E]);
        let mut rows = vec![old; 5];
        rows.extend(vec![row(true, &[], 3020, 30); ORDERS_MIN_GAMES]);
        let t = tables(&rows);
        assert_eq!(t.skill_orders.len(), 1);
        assert_eq!(t.skill_orders[0].value, [Q, E, W]);
    }
}
