//! Tier list: pure computation from per-patch figures, plus a small TTL cache.
//!
//! HPL formula (own to this project):
//!
//! * `score = wilson_lower(wins, games) + PICK_WEIGHT * min(pick_rate, PICK_CAP)`
//!   where `wilson_lower` is the lower bound of the 95 % Wilson interval of
//!   the win rate. A champion with few games gets a lower bound far under its
//!   raw win rate, so a lucky 8-for-10 never tops a proven 53 % on 5 000
//!   games. The pick rate (capped, so one pick-fest does not dominate) breaks
//!   ties in favour of what is actually played.
//! * Grades come from the position inside the same role: the best 10 % are S,
//!   the next 20 % A, the next 40 % B, the next 20 % C, the last 10 % D
//!   (at least one S for a non-empty role).
//! * Champions under `min_games` are left out.
//! * Deltas compare with the previous patch (same champion, role and rank
//!   range) and are `None` when it is missing or itself under `min_games`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hpl_shared::{BanSuggestion, Role, TierEntry, TierGrade, ROLES};

use crate::db::PatchFigures;
use crate::flights::Flights;

/// z of the 95 % confidence interval.
const WILSON_Z: f64 = 1.96;
/// Weight of the pick rate in the score.
const PICK_WEIGHT: f64 = 0.1;
/// Pick rate above which more picks no longer raise the score.
const PICK_CAP: f64 = 0.3;

/// How long a computed answer is reused.
pub const CACHE_TTL: Duration = Duration::from_secs(10 * 60);

/// Lower bound of the Wilson score interval of `wins` out of `games`.
pub fn wilson_lower(wins: u64, games: u64) -> f64 {
    if games == 0 {
        return 0.0;
    }
    let n = games as f64;
    let p = (wins as f64 / n).clamp(0.0, 1.0);
    let z2 = WILSON_Z * WILSON_Z;
    let centre = p + z2 / (2.0 * n);
    let margin = WILSON_Z * ((p * (1.0 - p) + z2 / (4.0 * n)) / n).sqrt();
    ((centre - margin) / (1.0 + z2 / n)).max(0.0)
}

/// HPL score of a champion in a role.
pub fn score(wins: u64, games: u64, pick_rate: f64) -> f64 {
    wilson_lower(wins, games) + PICK_WEIGHT * pick_rate.min(PICK_CAP)
}

/// A champion with less than this share of its games on a lane is off-meta
/// there: it would be ranked on a way of playing it that few choose.
pub const MIN_LANE_SHARE: f64 = 0.15;
/// `S+`: the first 3 % of a lane's ranked list...
const S_PLUS_SHARE: f64 = 0.03;
/// ...with at least this many games, so that a lucky streak never gets it.
const PROVEN_GAMES: u32 = 200;

/// Raises to `S+` the head of each lane of a list already ordered best first,
/// as [`compute`] returns it. Off-meta entries are never raised.
pub fn promote_s_plus(entries: &mut [TierEntry]) {
    for role in ROLES {
        let ranked = |e: &&mut TierEntry| e.role == role && !e.off_meta;
        let len = entries.iter_mut().filter(ranked).count();
        for (i, e) in entries.iter_mut().filter(ranked).enumerate() {
            let head = (i as f64 / len as f64) < S_PLUS_SHARE;
            if head && e.grade == TierGrade::S && e.games >= PROVEN_GAMES {
                e.grade = TierGrade::SPlus;
            }
        }
    }
}

fn grade_at(index: usize, len: usize) -> TierGrade {
    // Share of the list already passed, in 0..1.
    let share = index as f64 / len as f64;
    match share {
        s if s < 0.10 => TierGrade::S,
        s if s < 0.30 => TierGrade::A,
        s if s < 0.70 => TierGrade::B,
        s if s < 0.90 => TierGrade::C,
        _ => TierGrade::D,
    }
}

fn ratio(n: u64, d: u64) -> f64 {
    if d == 0 {
        0.0
    } else {
        n as f64 / d as f64
    }
}

/// Longest ban list returned.
const BANS_MAX: usize = 16;

/// Champions worth banning for a player of `roles` (distinct, not empty): gain
/// is `(win rate - 50 %) * pick rate` on those lanes, the pick rate averaged
/// over them. Empty when fewer than two have `min_games` games.
pub fn ban_suggestions(
    figures: &PatchFigures,
    roles: &[Role],
    min_games: u32,
) -> Vec<BanSuggestion> {
    let mut sums: HashMap<u32, (u64, u64)> = HashMap::new();
    for c in figures.picks.iter().filter(|c| roles.contains(&c.role)) {
        let sum = sums.entry(c.champion_id).or_default();
        sum.0 += c.games;
        sum.1 += c.wins;
    }
    let lanes = figures.matches.saturating_mul(roles.len() as u64);
    let mut out: Vec<BanSuggestion> = sums
        .into_iter()
        .filter(|(_, (games, _))| *games >= u64::from(min_games.max(1)))
        .map(|(champion_id, (games, wins))| {
            let win_rate = ratio(wins, games);
            let pick_rate = ratio(games, lanes);
            BanSuggestion {
                champion_id,
                games: u32::try_from(games).unwrap_or(u32::MAX),
                win_rate,
                pick_rate,
                gain: (win_rate - 0.5) * pick_rate,
            }
        })
        .collect();
    if out.len() < 2 {
        return Vec::new();
    }
    out.sort_by(|a, b| {
        b.gain
            .total_cmp(&a.gain)
            .then(a.champion_id.cmp(&b.champion_id))
    });
    out.truncate(BANS_MAX);
    out
}

/// Entries of the tier list, best first (ties by champion id for a stable
/// order). Needs the figures of every lane, to measure each lane's share.
pub fn compute(
    current: &PatchFigures,
    previous: Option<&PatchFigures>,
    min_games: u32,
) -> Vec<TierEntry> {
    graded(current, previous, min_games, MIN_LANE_SHARE)
}

fn graded(
    current: &PatchFigures,
    previous: Option<&PatchFigures>,
    min_games: u32,
    min_share: f64,
) -> Vec<TierEntry> {
    let min = u64::from(min_games);
    let mut played: HashMap<u32, u64> = HashMap::new();
    for c in &current.picks {
        *played.entry(c.champion_id).or_default() += c.games;
    }
    let prev: HashMap<(u32, Role), (f64, f64)> = previous
        .map(|p| {
            p.picks
                .iter()
                .filter(|c| c.games >= min && c.games > 0)
                .map(|c| {
                    (
                        (c.champion_id, c.role),
                        (ratio(c.wins, c.games), ratio(c.games, p.matches)),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    let mut out = Vec::new();
    for role in ROLES {
        let mut list: Vec<TierEntry> = current
            .picks
            .iter()
            .filter(|c| c.role == role && c.games >= min && c.games > 0)
            .filter(|c| ratio(c.games, played[&c.champion_id]) >= min_share)
            .map(|c| {
                let win_rate = ratio(c.wins, c.games);
                let pick_rate = ratio(c.games, current.matches);
                let before = prev.get(&(c.champion_id, c.role));
                TierEntry {
                    champion_id: c.champion_id,
                    role,
                    games: u32::try_from(c.games).unwrap_or(u32::MAX),
                    win_rate,
                    pick_rate,
                    ban_rate: ratio(
                        current.bans.get(&c.champion_id).copied().unwrap_or(0),
                        current.matches,
                    ),
                    grade: TierGrade::D,
                    score: score(c.wins, c.games, pick_rate),
                    win_rate_delta: before.map(|(w, _)| win_rate - w),
                    pick_rate_delta: before.map(|(_, p)| pick_rate - p),
                    off_meta: false,
                    lane_share: Some(ratio(c.games, played[&c.champion_id])),
                }
            })
            .collect();
        list.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then(a.champion_id.cmp(&b.champion_id))
        });
        let len = list.len();
        for (i, e) in list.iter_mut().enumerate() {
            e.grade = grade_at(i, len);
        }
        out.extend(list);
    }
    out
}

/// Same list, plus the pairs played at least `off_min` times but left out of
/// it (under `min_games`, or a small share of the champion's games), marked
/// `off_meta`; they never move the grades of the others.
pub fn compute_with_off_meta(
    current: &PatchFigures,
    previous: Option<&PatchFigures>,
    min_games: u32,
    off_min: u32,
) -> Vec<TierEntry> {
    let mut out = compute(current, previous, min_games);
    let ranked: std::collections::HashSet<(u32, Role)> =
        out.iter().map(|e| (e.champion_id, e.role)).collect();
    for role in ROLES {
        let scores: Vec<(f64, TierGrade)> = out
            .iter()
            .filter(|e| e.role == role && !e.off_meta)
            .map(|e| (e.score, e.grade))
            .collect();
        let mut extra: Vec<TierEntry> = graded(current, previous, off_min, 0.0)
            .into_iter()
            .filter(|e| e.role == role && !ranked.contains(&(e.champion_id, e.role)))
            .map(|mut e| {
                // Few games: those missing count as won one time in two, so
                // that a lucky streak does not pass proven champions.
                if e.games < PROVEN_GAMES {
                    let wins =
                        e.win_rate * f64::from(e.games) + 0.5 * f64::from(PROVEN_GAMES - e.games);
                    e.score = score(wins.round() as u64, u64::from(PROVEN_GAMES), e.pick_rate);
                }
                // The grade of the first ranked pair it would not beat, `D` below all.
                e.grade = scores
                    .iter()
                    .find(|(score, _)| *score <= e.score)
                    .map_or(TierGrade::D, |(_, grade)| *grade);
                e.off_meta = true;
                e
            })
            .collect();
        extra.sort_by(|a, b| b.score.total_cmp(&a.score));
        out.extend(extra);
    }
    out
}

/// Answers kept for [`CACHE_TTL`], keyed by the request.
pub struct TtlCache<V> {
    entries: Entries<V>,
    flights: Arc<Flights>,
    ttl: Duration,
    max_entries: usize,
}

type Entries<V> = Arc<Mutex<HashMap<String, (Instant, Arc<V>)>>>;

/// Clones share the entries and the computations in progress.
impl<V> Clone for TtlCache<V> {
    fn clone(&self) -> Self {
        Self {
            entries: self.entries.clone(),
            flights: self.flights.clone(),
            ttl: self.ttl,
            max_entries: self.max_entries,
        }
    }
}

/// Entries kept at most (the oldest go first); keys come from request
/// parameters, so the map must not grow without bound.
pub const CACHE_MAX_ENTRIES: usize = 512;

impl<V> Default for TtlCache<V> {
    fn default() -> Self {
        Self::with_ttl(CACHE_TTL)
    }
}

impl<V> TtlCache<V> {
    pub fn with_ttl(ttl: Duration) -> Self {
        Self {
            entries: Default::default(),
            flights: Default::default(),
            ttl,
            max_entries: CACHE_MAX_ENTRIES,
        }
    }

    /// Same, with a custom bound on the number of entries (tests).
    pub fn with_ttl_and_cap(ttl: Duration, max_entries: usize) -> Self {
        Self {
            max_entries: max_entries.max(1),
            ..Self::with_ttl(ttl)
        }
    }

    pub(crate) fn flights(&self) -> &Flights {
        &self.flights
    }

    /// A hit never extends the entry's life: only [`TtlCache::put`] does.
    pub fn get(&self, key: &str) -> Option<Arc<V>> {
        let map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.get(key)
            .filter(|(at, _)| at.elapsed() < self.ttl)
            .map(|(_, v)| v.clone())
    }

    /// Stores `value`, dropping expired entries so the map stays small.
    pub fn put(&self, key: String, value: Arc<V>) {
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, (at, _)| at.elapsed() < self.ttl);
        while map.len() >= self.max_entries && !map.contains_key(&key) {
            let oldest = map
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(k, _)| k.clone());
            match oldest {
                Some(k) => map.remove(&k),
                None => break,
            };
        }
        map.insert(key, (Instant::now(), value));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::RoleCount;

    fn pick(champion_id: u32, role: Role, games: u64, wins: u64) -> RoleCount {
        RoleCount {
            champion_id,
            role,
            games,
            wins,
        }
    }

    fn figures(matches: u64, picks: Vec<RoleCount>) -> PatchFigures {
        PatchFigures {
            matches,
            picks,
            bans: HashMap::from([(1, 50)]),
        }
    }

    #[test]
    fn lane_share_counts_every_lane_of_the_champion() {
        let cur = figures(
            1000,
            vec![
                pick(1, Role::Mid, 300, 150),
                // Under the minimum, not listed, but still part of the champion's games.
                pick(1, Role::Top, 20, 10),
            ],
        );
        let out = compute(&cur, None, 50);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].lane_share, Some(300.0 / 320.0));
        let off = compute_with_off_meta(&cur, None, 50, 10);
        let top = off.iter().find(|e| e.role == Role::Top).unwrap();
        assert_eq!(top.lane_share, Some(20.0 / 320.0));
    }

    #[test]
    fn wilson_punishes_small_samples() {
        assert_eq!(wilson_lower(0, 0), 0.0);
        let small = wilson_lower(8, 10);
        let big = wilson_lower(2650, 5000);
        assert!(small < 0.5, "{small}");
        assert!(big > 0.51 && big < 0.53, "{big}");
        assert!(big > small);
        assert!((0.0..=1.0).contains(&wilson_lower(10, 10)));
    }

    #[test]
    fn orders_by_score_and_excludes_small_samples() {
        let cur = figures(
            1000,
            vec![
                pick(1, Role::Mid, 300, 165), // 55 %
                pick(2, Role::Mid, 300, 150), // 50 %
                pick(3, Role::Mid, 20, 19),   // lucky but under the minimum
                pick(4, Role::Mid, 120, 70),  // 58 % on fewer games
                pick(5, Role::Top, 200, 100),
            ],
        );
        let list = compute(&cur, None, 100);
        let mids: Vec<u32> = list
            .iter()
            .filter(|e| e.role == Role::Mid)
            .map(|e| e.champion_id)
            .collect();
        assert_eq!(mids, vec![1, 4, 2]);
        assert!(!list.iter().any(|e| e.champion_id == 3));
        // The best of a role is S, the worst of a long enough list is D.
        let e1 = list.iter().find(|e| e.champion_id == 1).unwrap();
        assert_eq!(e1.grade, TierGrade::S);
        assert!((e1.pick_rate - 0.3).abs() < 1e-9);
        assert!((e1.ban_rate - 0.05).abs() < 1e-9);
        assert!((e1.win_rate - 0.55).abs() < 1e-9);
    }

    #[test]
    fn grades_follow_the_position_in_the_role() {
        let picks: Vec<RoleCount> = (1..=10)
            .map(|i| pick(i, Role::Adc, 200, 120 - u64::from(i)))
            .collect();
        let list = compute(&figures(2000, picks), None, 100);
        let grades: Vec<TierGrade> = list.iter().map(|e| e.grade).collect();
        use TierGrade::*;
        assert_eq!(grades, vec![S, A, A, B, B, B, B, C, C, D]);
    }

    #[test]
    fn delta_is_none_without_a_usable_previous_patch_and_exact_with_one() {
        let cur = figures(1000, vec![pick(1, Role::Mid, 200, 110)]);
        assert_eq!(compute(&cur, None, 100)[0].win_rate_delta, None);
        // Previous patch with too few games for that champion: no delta either.
        let thin = figures(1000, vec![pick(1, Role::Mid, 10, 5)]);
        assert_eq!(compute(&cur, Some(&thin), 100)[0].pick_rate_delta, None);
        let prev = figures(500, vec![pick(1, Role::Mid, 100, 50)]);
        let e = &compute(&cur, Some(&prev), 100)[0];
        assert!((e.win_rate_delta.unwrap() - 0.05).abs() < 1e-9);
        assert!((e.pick_rate_delta.unwrap() - 0.0).abs() < 1e-9);
    }

    #[test]
    fn cache_is_bounded_and_evicts_the_oldest() {
        let c: TtlCache<u32> = TtlCache::with_ttl_and_cap(Duration::from_secs(60), 3);
        for i in 0..5u32 {
            c.put(format!("k{i}"), Arc::new(i));
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(c.entries.lock().unwrap().len(), 3);
        assert!(c.get("k0").is_none() && c.get("k1").is_none());
        assert_eq!(*c.get("k4").unwrap(), 4);
        // Replacing an existing key evicts nothing.
        c.put("k4".into(), Arc::new(40));
        assert_eq!(c.entries.lock().unwrap().len(), 3);
        assert_eq!(*c.get("k2").unwrap(), 2);
    }

    #[test]
    fn cache_hits_do_not_extend_life_and_expired_entries_are_gone() {
        let c: TtlCache<u32> = TtlCache::with_ttl(Duration::from_millis(200));
        assert!(c.get("a").is_none());
        c.put("a".into(), Arc::new(1));
        assert_eq!(*c.get("a").unwrap(), 1);
        std::thread::sleep(Duration::from_millis(120));
        // A hit in the middle of the life does not renew it.
        assert_eq!(*c.get("a").unwrap(), 1);
        std::thread::sleep(Duration::from_millis(120));
        assert!(c.get("a").is_none());
        // Putting again (the recompute) starts a new life and drops stale keys.
        c.put("b".into(), Arc::new(2));
        assert_eq!(*c.get("b").unwrap(), 2);
        assert_eq!(c.entries.lock().unwrap().len(), 1);
    }

    #[test]
    fn off_meta_adds_thin_pairs_without_moving_the_grades() {
        let pick = |champion_id, games, wins| crate::db::RoleCount {
            champion_id,
            role: Role::Mid,
            games,
            wins,
        };
        let cur = figures(
            1000,
            vec![
                pick(1, 500, 260),
                pick(2, 300, 150),
                pick(3, 20, 18),
                pick(4, 3, 3),
            ],
        );
        let base = compute(&cur, None, 100);
        let all = compute_with_off_meta(&cur, None, 100, 10);
        let flags: Vec<(u32, bool)> = all.iter().map(|e| (e.champion_id, e.off_meta)).collect();
        assert_eq!(flags, [(1, false), (2, false), (3, true)]);
        assert_eq!(all[0].grade, base[0].grade);
        assert_eq!(all[1].grade, base[1].grade);
    }

    #[test]
    fn a_lucky_streak_off_meta_never_beats_proven_champions() {
        let mut picks: Vec<RoleCount> = (1..=20)
            .map(|i| pick(i, Role::Top, 1000, 530 - 3 * u64::from(i)))
            .collect();
        picks.push(pick(90, Role::Top, 12, 11));
        picks.push(pick(91, Role::Top, 60, 40));
        let all = compute_with_off_meta(&figures(10_000, picks), None, 100, 10);
        let best = all[0].score;
        for e in all.iter().filter(|e| e.off_meta) {
            assert!(e.score < best, "{e:?}");
            assert!(e.grade > TierGrade::A, "{e:?}");
        }
    }

    #[test]
    fn a_lane_under_the_share_of_the_champion_games_is_off_meta() {
        // Champion 9: 900 games mid, 100 top (10 %). Champion 8: 20 % top.
        let cur = figures(
            4000,
            vec![
                pick(9, Role::Mid, 900, 450),
                pick(9, Role::Top, 100, 90),
                pick(8, Role::Mid, 800, 400),
                pick(8, Role::Top, 200, 100),
                pick(7, Role::Top, 500, 260),
            ],
        );
        let tops = |list: &[TierEntry]| -> Vec<(u32, bool)> {
            list.iter()
                .filter(|e| e.role == Role::Top)
                .map(|e| (e.champion_id, e.off_meta))
                .collect()
        };
        assert_eq!(tops(&compute(&cur, None, 50)), [(7, false), (8, false)]);
        let all = compute_with_off_meta(&cur, None, 50, 10);
        assert_eq!(tops(&all), [(7, false), (8, false), (9, true)]);
    }

    #[test]
    fn s_plus_is_a_small_part_of_each_lane_with_enough_games() {
        let picks: Vec<RoleCount> = (1..=100)
            .map(|i| {
                pick(
                    i,
                    Role::Adc,
                    if i == 2 { 150 } else { 1000 },
                    700 - u64::from(i),
                )
            })
            .collect();
        let mut list = compute(&figures(200_000, picks), None, 100);
        assert!(list.iter().all(|e| e.grade != TierGrade::SPlus));
        list.sort_by(|a, b| b.score.total_cmp(&a.score));
        promote_s_plus(&mut list);
        let top: Vec<u32> = list
            .iter()
            .filter(|e| e.grade == TierGrade::SPlus)
            .map(|e| e.champion_id)
            .collect();
        // Three places in a hundred; the one short of games stays S.
        assert!(top.len() <= 3 && !top.is_empty(), "{top:?}");
        assert!(!top.contains(&2));
        assert!(TierGrade::SPlus < TierGrade::S);
        assert_eq!(serde_json::to_value(TierGrade::SPlus).unwrap(), "S+");
    }
}
