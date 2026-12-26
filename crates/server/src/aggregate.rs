use crate::types::BuildRow;
use hpl_shared::{BuildOption, ChampionStats, Rated, Role, RunePage, Skill, TierRange};
use std::collections::BTreeMap;

pub struct AggContext {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    pub from_previous_patch: bool,
    /// Rank bracket of `rows`; `match_count` and `ban_count` cover the same pool.
    pub bracket: TierRange,
    pub min_games: u32,
    pub match_count: u64,
    pub ban_count: u64,
}

struct Group<T> {
    key: String,
    value: T,
    games: u32,
    wins: u32,
}

impl<T> Group<T> {
    fn win_rate(&self) -> f64 {
        rate(self.wins, self.games)
    }
}

fn rate(wins: u32, games: u32) -> f64 {
    if games == 0 {
        0.0
    } else {
        f64::from(wins) / f64::from(games)
    }
}

fn rated<T>(g: Group<T>) -> Rated<T> {
    Rated {
        win_rate: g.win_rate(),
        games: g.games,
        value: g.value,
    }
}

/// Orders by games desc, then win rate desc, then key asc.
fn better<T>(a: &Group<T>, b: &Group<T>) -> std::cmp::Ordering {
    b.games
        .cmp(&a.games)
        .then(b.win_rate().total_cmp(&a.win_rate()))
        .then(a.key.cmp(&b.key))
}

/// La valeur la plus jouée (à égalité : winrate, puis clé) : le défaut de
/// l'écran et de l'import. `None` sans aucune ligne à clé.
pub fn pick_most<T: Clone>(
    rows: &[&BuildRow],
    key_of: impl Fn(&BuildRow) -> Option<String>,
    value_of: impl Fn(&BuildRow) -> T,
) -> Option<Rated<T>> {
    let mut groups: BTreeMap<String, Group<T>> = BTreeMap::new();
    for row in rows {
        let Some(key) = key_of(row) else { continue };
        let g = groups.entry(key.clone()).or_insert_with(|| Group {
            key,
            value: value_of(row),
            games: 0,
            wins: 0,
        });
        g.games += 1;
        g.wins += u32::from(row.win);
    }
    groups.into_values().min_by(better).map(rated)
}

/// Variants shown per list.
pub const VARIANTS: usize = 3;

/// The `VARIANTS` most played distinct values, most played first (ties: higher
/// win rate, then key). A value seen fewer than `max(5, 1 % of the rows that
/// have one)` times is noise and left out, so a thin pool gives fewer than
/// three variants.
pub fn top_variants<T: Clone>(
    rows: &[&BuildRow],
    key_of: impl Fn(&BuildRow) -> Option<String>,
    value_of: impl Fn(&BuildRow) -> T,
) -> Vec<Rated<T>> {
    let mut groups: BTreeMap<String, Group<T>> = BTreeMap::new();
    let mut keyed = 0u32;
    for row in rows {
        let Some(key) = key_of(row) else { continue };
        keyed += 1;
        let g = groups.entry(key.clone()).or_insert_with(|| Group {
            key,
            value: value_of(row),
            games: 0,
            wins: 0,
        });
        g.games += 1;
        g.wins += u32::from(row.win);
    }
    let threshold = f64::max(5.0, f64::from(keyed) * 0.01);
    let mut v: Vec<Group<T>> = groups
        .into_values()
        .filter(|g| f64::from(g.games) >= threshold)
        .collect();
    v.sort_by(better);
    v.into_iter().take(VARIANTS).map(rated).collect()
}

/// Lignes groupées par clé (ordre des clés), sans les lignes sans clé.
fn group_by<'a, K: Ord>(
    rows: impl IntoIterator<Item = &'a BuildRow>,
    key_of: impl Fn(&BuildRow) -> Option<K>,
) -> BTreeMap<K, Vec<&'a BuildRow>> {
    let mut groups: BTreeMap<K, Vec<&BuildRow>> = BTreeMap::new();
    for row in rows {
        if let Some(key) = key_of(row) {
            groups.entry(key).or_default().push(row);
        }
    }
    groups
}

/// Les groupes du plus joué au moins joué (à égalité : victoires, puis clé).
fn most_played<K: Ord>(groups: BTreeMap<K, Vec<&BuildRow>>) -> Vec<(K, Vec<&BuildRow>)> {
    let wins = |rows: &[&BuildRow]| rows.iter().filter(|r| r.win).count();
    let mut v: Vec<_> = groups.into_iter().collect();
    // Tri stable : l'ordre des clés départage le reste.
    v.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(wins(&b.1).cmp(&wins(&a.1))));
    v
}

fn page_of(r: &BuildRow) -> RunePage {
    RunePage {
        primary_style_id: r.primary_style_id,
        sub_style_id: r.sub_style_id,
        perk_ids: r.perk_ids.clone(),
        shard_ids: r.shard_ids.clone(),
    }
}

fn page_key(r: &BuildRow) -> String {
    format!(
        "{}|{}|{}|{}",
        r.primary_style_id,
        r.sub_style_id,
        join(&r.perk_ids),
        join(&r.shard_ids)
    )
}

/// La page la plus jouée de ces parties.
fn usual_page(rows: &[&BuildRow]) -> Option<RunePage> {
    let pages = group_by(rows.iter().copied(), |r| Some(page_key(r)));
    most_played(pages).first().map(|(_, rows)| page_of(rows[0]))
}

/// Builds complets montrés à l'écran.
const BUILDS: usize = 3;

/// Les builds (rune clé et premier objet du cœur) : d'abord le plus joué de la
/// rune clé la plus jouée, puis les autres par nombre de parties. Sous
/// `max(5, 5 %)` parties un build est du bruit, sauf s'il n'y a que lui ; mêmes
/// rune clé et mêmes objets dans un autre ordre ne font pas un second build.
fn builds_of(rows: &[&BuildRow]) -> Vec<BuildOption> {
    let keystone = |r: &BuildRow| r.perk_ids.first().copied();
    let favourites = most_played(group_by(rows.iter().copied(), keystone));
    let Some(&(favourite, _)) = favourites.first() else {
        return Vec::new();
    };
    let groups = group_by(rows.iter().copied(), |r| {
        Some((keystone(r)?, core_of(r)?[0]))
    });
    let keyed: usize = groups.values().map(Vec::len).sum();
    let threshold = f64::max(5.0, keyed as f64 * 0.05);
    let mut sorted = most_played(groups);
    // Le défaut en tête : la rune clé la plus jouée, même si ses parties se
    // répartissent sur plusieurs objets.
    if let Some(i) = sorted.iter().position(|((k, _), _)| *k == favourite) {
        let first = sorted.remove(i);
        sorted.insert(0, first);
    }
    let mut kept: Vec<(u32, Vec<u32>)> = Vec::new();
    let mut out = Vec::new();
    for (i, ((key, item), rows)) in sorted.into_iter().enumerate() {
        if out.len() == BUILDS || (i > 0 && (rows.len() as f64) < threshold) {
            continue;
        }
        let cores = group_by(rows.iter().copied(), |r| core_of(r).map(<[u32]>::to_vec));
        let core = most_played(cores)
            .into_iter()
            .next()
            .map_or_else(|| vec![item], |(core, _)| core);
        let mut items = core.clone();
        items.sort_unstable();
        if kept.contains(&(key, items.clone())) {
            continue;
        }
        let Some(runes) = usual_page(&rows) else {
            continue;
        };
        kept.push((key, items));
        out.push(BuildOption {
            runes,
            core,
            games: rows.len() as u32,
            win_rate: rate(
                rows.iter().filter(|r| r.win).count() as u32,
                rows.len() as u32,
            ),
        });
    }
    out
}

/// Les suites de trois objets : `first` (celle du build par défaut), puis les
/// plus jouées, `VARIANTS` au plus. Les mêmes objets dans un autre ordre sont la
/// même suite, écrite dans son ordre le plus joué. Sous `max(5, 1 %)` parties
/// une suite est du bruit : elle n'est pas montrée, `first` excepté.
fn suites_of(rows: &[&BuildRow], first: &[u32]) -> Vec<Rated<Vec<u32>>> {
    let sorted = |core: &[u32]| {
        let mut items = core.to_vec();
        items.sort_unstable();
        items
    };
    let groups = group_by(rows.iter().copied(), |r| core_of(r).map(sorted));
    let keyed: usize = groups.values().map(Vec::len).sum();
    let threshold = f64::max(5.0, keyed as f64 * 0.01);
    let first = sorted(first);
    let mut suites = most_played(groups);
    // Tri stable : seule la suite du défaut change de place.
    suites.sort_by_key(|(items, _)| *items != first);
    suites
        .into_iter()
        .filter(|(items, rows)| *items == first || rows.len() as f64 >= threshold)
        .take(VARIANTS)
        .filter_map(|(_, rows)| {
            let orders = group_by(rows.iter().copied(), |r| core_of(r).map(<[u32]>::to_vec));
            let (value, _) = most_played(orders).into_iter().next()?;
            let games = rows.len() as u32;
            let wins = rows.iter().filter(|r| r.win).count() as u32;
            Some(Rated {
                value,
                games,
                win_rate: rate(wins, games),
            })
        })
        .collect()
}

fn join<T: ToString>(items: &[T]) -> String {
    items.iter().map(T::to_string).collect::<Vec<_>>().join(",")
}

fn skills_key(skills: &[Skill]) -> String {
    skills.iter().map(|s| format!("{s:?}")).collect()
}

fn empty_rated<T: Default>() -> Rated<T> {
    Rated {
        value: T::default(),
        games: 0,
        win_rate: 0.0,
    }
}

/// Lower-middle element of the sorted values.
fn median(mut v: Vec<u32>) -> Option<u32> {
    if v.is_empty() {
        return None;
    }
    v.sort_unstable();
    Some(v[(v.len() - 1) / 2])
}

/// Least games showing their order for those alone to decide, whatever the
/// caller asks of a sample.
const ORDER_MIN_GAMES: usize = 10;

/// Q, W, E by points in `skills`, `None` when two have as many.
fn by_points<'a>(skills: impl Iterator<Item = &'a Skill> + Clone) -> Option<[Skill; 3]> {
    let points = |s: Skill| skills.clone().filter(|x| **x == s).count();
    let mut order = [Skill::Q, Skill::W, Skill::E];
    order.sort_by_key(|s| std::cmp::Reverse(points(*s)));
    order
        .windows(2)
        .all(|w| points(w[0]) != points(w[1]))
        .then_some(order)
}

/// The max order each game counts for, with its result. The games that show it
/// (two spells at 5) once there are `min_games` of them; until then every game,
/// ordered by the points of its first levels, ties left out.
pub(crate) fn order_votes(rows: &[BuildRow], min_games: usize) -> Vec<([Skill; 3], bool)> {
    let shown: Vec<_> = rows
        .iter()
        .filter_map(|r| Some((r.skill_max_order?, r.win)))
        .collect();
    if shown.len() >= min_games.max(ORDER_MIN_GAMES) {
        return shown;
    }
    rows.iter()
        .filter_map(|r| Some((by_points(r.skill_path.iter())?, r.win)))
        .collect()
}

fn most_common_max_order(rows: &[BuildRow], min_games: u32) -> [Skill; 3] {
    let mut counts: BTreeMap<String, (u32, [Skill; 3])> = BTreeMap::new();
    for (order, _) in order_votes(rows, min_games as usize) {
        counts.entry(skills_key(&order)).or_insert((0, order)).0 += 1;
    }
    // BTreeMap iterates keys ascending; max_by_key keeps the last max, so reverse.
    counts
        .into_values()
        .rev()
        .max_by_key(|(n, _)| *n)
        .map(|(_, order)| order)
        // Every game tied: the points of all of them together.
        .or_else(|| by_points(rows.iter().flat_map(|r| &r.skill_path)))
        .unwrap_or([Skill::Q, Skill::W, Skill::E])
}

/// Balises (dorée, bleue, rouge) : achetées avec le départ ou non, elles ne le
/// changent pas.
const TRINKETS: [u32; 3] = [3340, 3363, 3364];

/// L'achat de départ sans la balise.
pub(crate) fn without_trinkets(items: &[u32]) -> Vec<u32> {
    items
        .iter()
        .copied()
        .filter(|item| !TRINKETS.contains(item))
        .collect()
}

/// Les trois premiers objets légendaires, seulement quand la partie en a trois.
fn core_of(r: &BuildRow) -> Option<&[u32]> {
    r.core_items.get(..3)
}

pub fn aggregate(rows: &[BuildRow], ctx: &AggContext) -> Option<ChampionStats> {
    if rows.is_empty() {
        return None;
    }
    let refs: Vec<&BuildRow> = rows.iter().collect();

    let spells = pick_most(
        &refs,
        |r| Some(format!("{},{}", r.spells[0], r.spells[1])),
        |r| r.spells,
    )?;
    let start_items = pick_most(
        &refs,
        |r| {
            Some(without_trinkets(&r.start_items))
                .filter(|items| !items.is_empty())
                .map(|items| join(&items))
        },
        |r| without_trinkets(&r.start_items),
    )
    .unwrap_or_else(empty_rated);
    // Le défaut (écran, page champion, import) est le plus joué, pas le meilleur
    // winrate : le premier build, avec ses seuls chiffres.
    let builds = builds_of(&refs);
    let (runes, core_items) = match builds.first() {
        Some(b) => (
            Rated {
                value: b.runes.clone(),
                games: b.games,
                win_rate: b.win_rate,
            },
            Rated {
                value: b.core.clone(),
                games: b.games,
                win_rate: b.win_rate,
            },
        ),
        // Sans aucun objet : la page de la rune clé la plus jouée.
        None => {
            let keystones = group_by(refs.iter().copied(), |r| r.perk_ids.first().copied());
            let (_, played) = most_played(keystones).into_iter().next()?;
            let wins = played.iter().filter(|r| r.win).count() as u32;
            let games = played.len() as u32;
            let runes = Rated {
                value: usual_page(&played)?,
                games,
                win_rate: rate(wins, games),
            };
            (runes, empty_rated())
        }
    };
    let boots = pick_most(
        &refs,
        |r| r.boots.map(|b| b.to_string()),
        |r| r.boots.unwrap_or(0),
    );
    let skill_path = pick_most(
        &refs,
        |r| (r.skill_path.len() == 11).then(|| skills_key(&r.skill_path)),
        |r| r.skill_path.clone(),
    )
    .unwrap_or_else(empty_rated);

    let rune_variants = top_variants(&refs, |r| Some(page_key(r)), page_of);
    let core_variants = suites_of(&refs, &core_items.value);

    let core_timings_min = if core_items.value.is_empty() {
        Vec::new()
    } else {
        (0..core_items.value.len())
            .filter_map(|i| {
                median(
                    rows.iter()
                        .filter(|r| core_of(r) == Some(core_items.value.as_slice()))
                        .filter_map(|r| r.core_times_min.get(i).copied())
                        .collect(),
                )
            })
            .collect()
    };

    let games = rows.len() as u32;
    let wins = rows.iter().filter(|r| r.win).count() as u32;
    let (full, full_wins) = rows
        .iter()
        .filter(|r| core_of(r).is_some())
        .fold((0u32, 0u32), |(n, w), r| (n + 1, w + u32::from(r.win)));
    let core_baseline = (full > 0).then(|| rate(full_wins, full));
    let per_match = |n: u64| {
        if ctx.match_count == 0 {
            0.0
        } else {
            n as f64 / ctx.match_count as f64
        }
    };

    Some(ChampionStats {
        champion_id: ctx.champion_id,
        role: ctx.role,
        patch: ctx.patch.clone(),
        from_previous_patch: ctx.from_previous_patch,
        low_data: games < ctx.min_games,
        games,
        win_rate: rate(wins, games),
        pick_rate: per_match(u64::from(games)),
        ban_rate: per_match(ctx.ban_count),
        runes,
        spells,
        start_items,
        core_items,
        core_baseline,
        core_timings_min,
        boots,
        skill_path,
        skill_max_order: most_common_max_order(rows, ctx.min_games),
        bracket: ctx.bracket.min,
        bracket_max: ctx.bracket.max,
        rune_variants,
        core_variants,
        builds,
        // Filled by the caller: it needs the rows of the other roles.
        role_share: Vec::new(),
        versus: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use Skill::*;

    fn row(win: bool) -> BuildRow {
        BuildRow {
            match_id: "m".into(),
            patch: "14.1".into(),
            champion_id: 103,
            role: Role::Mid,
            win,
            primary_style_id: 8100,
            sub_style_id: 8200,
            perk_ids: vec![1, 2, 3, 4, 5, 6],
            shard_ids: vec![7, 8, 9],
            spells: [4, 14],
            start_items: vec![1056],
            core_items: vec![1, 2, 3],
            core_times_min: vec![10, 15, 20],
            boots: Some(3020),
            skill_path: vec![Q, W, E, Q, Q, R, Q, W, Q, W, R],
            skill_max_order: Some([Q, W, E]),
            extra: Default::default(),
        }
    }

    /// `n` rows with `wins` wins, each marked with `tag` as boots id.
    fn group(tag: u32, n: usize, wins: usize) -> Vec<BuildRow> {
        (0..n)
            .map(|i| {
                let mut r = row(i < wins);
                r.boots = Some(tag);
                r
            })
            .collect()
    }

    fn pick_boots(rows: &[BuildRow]) -> Option<Rated<u32>> {
        let refs: Vec<&BuildRow> = rows.iter().collect();
        pick_most(
            &refs,
            |r| r.boots.map(|b| b.to_string()),
            |r| r.boots.unwrap_or(0),
        )
    }

    fn with_core(core: [u32; 3], n: usize, wins: usize) -> Vec<BuildRow> {
        (0..n)
            .map(|i| {
                let mut r = row(i < wins);
                r.core_items = core.to_vec();
                r
            })
            .collect()
    }

    /// Dix lignes : six à trois objets (4 gagnées), quatre plus courtes (0).
    #[test]
    fn the_core_baseline_is_the_win_rate_of_the_three_item_games() {
        let mut rows = with_core([1, 2, 3], 4, 3);
        rows.extend(with_core([4, 5, 6], 2, 1));
        for _ in 0..4 {
            let mut short = row(false);
            short.core_items = vec![1, 2];
            rows.push(short);
        }
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert!((s.win_rate - 0.4).abs() < 1e-9);
        assert!((s.core_baseline.unwrap() - 4.0 / 6.0).abs() < 1e-9);
    }

    #[test]
    fn without_a_three_item_game_there_is_no_core_baseline() {
        let mut rows = vec![row(true), row(false)];
        rows.iter_mut().for_each(|r| r.core_items = vec![1]);
        assert_eq!(aggregate(&rows, &ctx(100, 0)).unwrap().core_baseline, None);
    }

    #[test]
    fn a_trinket_does_not_split_the_starting_purchase() {
        let start = |items: &[u32], n: usize| {
            let mut rows = with_core([1, 2, 3], n, n);
            rows.iter_mut().for_each(|r| r.start_items = items.to_vec());
            rows
        };
        let mut rows = start(&[1054, 2003], 7);
        rows.extend(start(&[1055, 2003], 5));
        rows.extend(start(&[1055, 2003, 3340], 4));
        rows.extend(start(&[1055, 2003, 3364], 1));
        rows.extend(start(&[3340], 30));
        rows.extend(start(&[3363], 1));
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert_eq!(s.start_items.value, vec![1055, 2003]);
        assert_eq!(s.start_items.games, 10);
    }

    #[test]
    fn later_items_do_not_split_the_core_build() {
        let mut rows = with_core([1, 2, 3], 10, 5);
        for (i, r) in rows.iter_mut().enumerate() {
            r.core_items.push(100 + i as u32);
        }
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert_eq!(s.core_items.value, vec![1, 2, 3]);
        assert_eq!(s.core_items.games, 10);
        assert_eq!(s.core_timings_min, vec![10, 15, 20]);
    }

    #[test]
    fn variants_are_the_three_most_played_and_noise_is_dropped() {
        let mut rows = with_core([1, 2, 3], 40, 20);
        rows.extend(with_core([4, 5, 6], 30, 20));
        rows.extend(with_core([7, 8, 9], 20, 5));
        rows.extend(with_core([10, 11, 12], 9, 9));
        rows.extend(with_core([13, 14, 15], 2, 2)); // under the noise threshold
        let refs: Vec<&BuildRow> = rows.iter().collect();
        let v = top_variants(
            &refs,
            |r| (r.core_items.len() == 3).then(|| join(&r.core_items)),
            |r| r.core_items.clone(),
        );
        let cores: Vec<Vec<u32>> = v.iter().map(|x| x.value.clone()).collect();
        assert_eq!(cores, vec![vec![1, 2, 3], vec![4, 5, 6], vec![7, 8, 9]]);
        assert_eq!(v[0].games, 40);
        assert!((v[1].win_rate - 20.0 / 30.0).abs() < 1e-9);
        // Les variantes restent servies aux clients d'avant les builds.
        let s = aggregate(&rows, &ctx(1000, 0)).unwrap();
        assert_eq!(s.core_variants.len(), 3);
        assert_eq!(s.rune_variants.len(), 1);
        assert!(s.role_share.is_empty());
    }

    /// `n` parties d'une rune clé et d'un cœur.
    fn played(keystone: u32, core: [u32; 3], n: usize, wins: usize) -> Vec<BuildRow> {
        let mut rows = with_core(core, n, wins);
        for r in &mut rows {
            r.perk_ids[0] = keystone;
        }
        rows
    }

    #[test]
    fn the_default_is_the_most_played_keystone_and_build_not_the_best_win_rate() {
        // Le cas signalé : 432 parties en Tempo mortel, 128 sur une autre rune
        // qui gagne davantage.
        let mut rows = played(8008, [3153, 2, 3], 250, 110);
        rows.extend(played(8008, [3031, 4, 5], 182, 80));
        rows.extend(played(8010, [6672, 6, 7], 128, 80));
        let s = aggregate(&rows, &ctx(1000, 0)).unwrap();
        assert_eq!(s.runes.value.perk_ids[0], 8008);
        assert_eq!(s.core_items.value, vec![3153, 2, 3]);
        let shown: Vec<(u32, u32, u32)> = s
            .builds
            .iter()
            .map(|b| (b.runes.perk_ids[0], b.core[0], b.games))
            .collect();
        assert_eq!(
            shown,
            vec![(8008, 3153, 250), (8008, 3031, 182), (8010, 6672, 128)]
        );
        // Un seul effectif par build : celui de ses parties.
        assert_eq!((s.runes.games, s.core_items.games), (250, 250));
    }

    #[test]
    fn near_identical_builds_and_noise_are_left_out() {
        let mut rows = played(8010, [3153, 2, 3], 200, 100);
        rows.extend(played(8010, [3031, 4, 5], 100, 50));
        // Mêmes objets dans un autre ordre, même rune : quasi le premier build.
        rows.extend(played(8010, [2, 3153, 3], 60, 30));
        rows.extend(played(8008, [9, 10, 11], 4, 4));
        let s = aggregate(&rows, &ctx(1000, 0)).unwrap();
        let firsts: Vec<u32> = s.builds.iter().map(|b| b.core[0]).collect();
        assert_eq!(firsts, vec![3153, 3031]);
        assert!((s.builds[0].win_rate - 0.5).abs() < 1e-9);
    }

    #[test]
    fn a_single_first_item_still_gives_the_three_most_played_suites() {
        let mut rows = played(8010, [3153, 2, 3], 300, 150);
        rows.extend(played(8010, [3153, 2, 4], 80, 48));
        rows.extend(played(8010, [3153, 4, 2], 20, 12)); // same three items
        rows.extend(played(8010, [3153, 5, 6], 40, 10));
        rows.extend(played(8010, [3153, 7, 8], 30, 10));
        let shown = |rows: &[BuildRow]| -> Vec<(Vec<u32>, u32)> {
            let s = aggregate(rows, &ctx(1000, 0)).unwrap();
            assert_eq!(s.core_variants[0].value, s.core_items.value);
            s.core_variants
                .into_iter()
                .map(|v| (v.value, v.games))
                .collect()
        };
        assert_eq!(
            shown(&rows),
            [
                (vec![3153, 2, 3], 300),
                (vec![3153, 2, 4], 100),
                (vec![3153, 5, 6], 40)
            ]
        );
        // Too few games for another suite: none is made up.
        let mut thin = played(8010, [3153, 2, 3], 30, 15);
        thin.extend(played(8010, [3153, 2, 4], 4, 4));
        assert_eq!(shown(&thin), [(vec![3153, 2, 3], 30)]);
        // The default build leads even when other runes make another suite
        // more played.
        let mut split = played(8010, [1, 2, 3], 60, 30);
        split.extend(played(8010, [9, 10, 11], 50, 30));
        split.extend(played(8008, [4, 5, 6], 45, 30));
        split.extend(played(8021, [4, 5, 6], 44, 30));
        assert_eq!(
            shown(&split),
            [
                (vec![1, 2, 3], 60),
                (vec![4, 5, 6], 89),
                (vec![9, 10, 11], 50)
            ]
        );
    }

    #[test]
    fn without_any_item_the_runes_are_still_the_most_played_keystone() {
        let mut rows = played(8008, [1, 2, 3], 30, 10);
        rows.extend(played(8010, [1, 2, 3], 12, 12));
        for r in &mut rows {
            r.core_items.clear();
        }
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert!(s.builds.is_empty());
        assert_eq!((s.runes.value.perk_ids[0], s.runes.games), (8008, 30));
    }

    #[test]
    fn a_thin_pool_gives_fewer_variants() {
        let mut rows = with_core([1, 2, 3], 3, 1);
        rows.extend(with_core([4, 5, 6], 2, 1));
        let s = aggregate(&rows, &ctx(10, 0)).unwrap();
        // The default build alone, with its true count.
        assert_eq!((s.core_variants.len(), s.core_variants[0].games), (1, 3));
        assert!(s.rune_variants.len() <= 1);
    }

    fn ctx(match_count: u64, ban_count: u64) -> AggContext {
        AggContext {
            champion_id: 103,
            role: Role::Mid,
            patch: "14.1".into(),
            from_previous_patch: false,
            bracket: hpl_shared::Bracket::Gold.into(),
            min_games: 100,
            match_count,
            ban_count,
        }
    }

    #[test]
    fn spells_start_boots_and_skills_are_the_most_played_not_the_best_win_rate() {
        // 70 parties perdantes d'un côté, 30 gagnantes de l'autre.
        let mut rows: Vec<BuildRow> = (0..70).map(|_| row(false)).collect();
        rows.extend((0..30).map(|_| {
            let mut r = row(true);
            r.spells = [4, 12];
            r.start_items = vec![1055];
            r.boots = Some(3006);
            r.skill_path = vec![E, W, Q, E, E, R, E, W, E, W, R];
            r
        }));
        let s = aggregate(&rows, &ctx(1000, 0)).unwrap();
        assert_eq!((s.spells.value, s.spells.games), ([4, 14], 70));
        assert_eq!((s.start_items.value, s.start_items.games), (vec![1056], 70));
        assert_eq!(s.boots.map(|b| (b.value, b.games)), Some((3020, 70)));
        assert_eq!((s.skill_path.value[0], s.skill_path.games), (Q, 70));
    }

    #[test]
    fn the_most_played_wins_even_with_a_lower_win_rate_and_ties_go_to_the_win_rate() {
        let mut rows = group(1, 40, 22);
        rows.extend(group(2, 60, 24));
        assert_eq!(pick_boots(&rows).unwrap().value, 2);
        let mut tied = group(1, 10, 3);
        tied.extend(group(2, 10, 6));
        assert_eq!(pick_boots(&tied).unwrap().value, 2);
    }

    #[test]
    fn pick_most_empty_is_none() {
        assert!(pick_boots(&[]).is_none());
    }

    #[test]
    fn aggregates_volume_and_rates() {
        let rows: Vec<BuildRow> = (0..120).map(|i| row(i % 2 == 0)).collect();
        let s = aggregate(&rows, &ctx(1000, 50)).unwrap();
        assert_eq!(s.games, 120);
        assert!(!s.low_data);
        assert!((s.pick_rate - 0.12).abs() < 1e-9);
        assert!((s.ban_rate - 0.05).abs() < 1e-9);
        assert!((s.win_rate - 0.5).abs() < 1e-9);
        assert_eq!(s.spells.value, [4, 14]);
        assert_eq!(s.runes.value.perk_ids, vec![1, 2, 3, 4, 5, 6]);
        assert_eq!(s.core_items.value, vec![1, 2, 3]);
        assert_eq!(s.skill_path.value.len(), 11);
        assert_eq!(s.skill_max_order, [Q, W, E]);
        assert_eq!(s.boots.unwrap().value, 3020);
        assert_eq!(s.bracket, hpl_shared::Bracket::Gold);
        assert_eq!(s.bracket_max, None);
    }

    #[test]
    fn low_data_and_zero_match_count() {
        let rows: Vec<BuildRow> = (0..5).map(|_| row(true)).collect();
        let s = aggregate(&rows, &ctx(0, 10)).unwrap();
        assert!(s.low_data);
        assert_eq!(s.pick_rate, 0.0);
        assert_eq!(s.ban_rate, 0.0);
    }

    #[test]
    fn empty_rows_is_none() {
        assert!(aggregate(&[], &ctx(10, 0)).is_none());
    }

    #[test]
    fn core_timing_medians() {
        let times = [[10, 12, 20], [11, 14, 22], [30, 13, 21], [12, 40, 90]];
        let mut rows: Vec<BuildRow> = times
            .iter()
            .map(|t| {
                let mut r = row(true);
                r.core_times_min = t.to_vec();
                r
            })
            .collect();
        // Different core: must not influence timings.
        let mut other = row(true);
        other.core_items = vec![7, 8, 9];
        other.core_times_min = vec![1, 1, 1];
        rows.push(other);
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert_eq!(s.core_items.value, vec![1, 2, 3]);
        // sorted pos0: 10,11,12,30 -> lower-middle 11; pos1: 12,13,14,40 -> 13; pos2: 20,21,22,90 -> 21
        assert_eq!(s.core_timings_min, vec![11, 13, 21]);
    }

    #[test]
    fn boots_none_when_no_row_has_boots() {
        let rows: Vec<BuildRow> = (0..20)
            .map(|_| {
                let mut r = row(true);
                r.boots = None;
                r
            })
            .collect();
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert!(s.boots.is_none());
    }

    #[test]
    fn empty_core_and_skill_path_when_nothing_qualifies() {
        let rows: Vec<BuildRow> = (0..20)
            .map(|_| {
                let mut r = row(true);
                r.core_items = vec![1, 2];
                r.core_times_min = vec![5, 6];
                r.skill_path = vec![Q, W];
                r
            })
            .collect();
        let s = aggregate(&rows, &ctx(100, 0)).unwrap();
        assert_eq!(
            s.core_items,
            Rated {
                value: vec![],
                games: 0,
                win_rate: 0.0
            }
        );
        assert!(s.core_timings_min.is_empty());
        assert_eq!(s.skill_path.games, 0);
        assert!(s.skill_path.value.is_empty());
    }

    #[test]
    fn rune_page_type_is_used() {
        let rows = vec![row(true)];
        let s = aggregate(&rows, &ctx(10, 0)).unwrap();
        assert_eq!(
            s.runes.value,
            RunePage {
                primary_style_id: 8100,
                sub_style_id: 8200,
                perk_ids: vec![1, 2, 3, 4, 5, 6],
                shard_ids: vec![7, 8, 9],
            }
        );
    }

    /// Thresh: rows stored before say Q, W, E by default while their levels
    /// put E ahead of W.
    #[test]
    fn old_rows_are_ordered_by_their_points_until_enough_show_their_order() {
        let mut old = row(true);
        old.skill_max_order = None;
        old.skill_path = vec![Q, E, W, Q, Q, R, Q, E, Q, E, R];
        let mut shown = row(true);
        shown.skill_max_order = Some([Q, W, E]);
        shown.skill_path = old.skill_path.clone();
        let mut rows = vec![old; 30];
        rows.extend(vec![shown.clone(); 11]);
        // Below the sample asked for: the points decide.
        assert_eq!(most_common_max_order(&rows, 12), [Q, E, W]);
        rows.push(shown);
        assert_eq!(most_common_max_order(&rows, 12), [Q, W, E]);
    }
}
