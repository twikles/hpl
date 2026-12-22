//! Champion and role breakdown of one player, from stored match summaries
//! (no Riot call).

use std::collections::HashMap;

use hpl_shared::{ChampionPerformance, MatchSummary, PlayerPerformance, Role, RolePerformance};

#[derive(Default)]
struct Acc {
    name: String,
    games: u32,
    wins: u32,
    kills: u32,
    deaths: u32,
    assists: u32,
    cs: u32,
    seconds: u32,
}

fn per(total: u32, games: u32) -> f32 {
    total as f32 / games as f32
}

/// What one player did in one game, as the breakdown counts it.
pub struct GameLine {
    pub champion_id: u32,
    pub champion_name: String,
    pub role: Option<Role>,
    pub win: bool,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub cs: u32,
    pub duration_s: u32,
}

/// Champions and roles of `lines` (all counted), sorted by games, then wins,
/// then name / role order, so the result is stable.
pub fn breakdown(
    lines: impl Iterator<Item = GameLine>,
) -> (u32, Vec<ChampionPerformance>, Vec<RolePerformance>) {
    let mut champs: HashMap<u32, Acc> = HashMap::new();
    let mut roles: HashMap<Role, (u32, u32)> = HashMap::new();
    let mut games = 0;
    for p in lines {
        games += 1;
        let a = champs.entry(p.champion_id).or_default();
        a.name = p.champion_name;
        a.games += 1;
        a.wins += u32::from(p.win);
        a.kills += p.kills;
        a.deaths += p.deaths;
        a.assists += p.assists;
        a.cs += p.cs;
        a.seconds += p.duration_s;
        if let Some(r) = p.role {
            let e = roles.entry(r).or_default();
            e.0 += 1;
            e.1 += u32::from(p.win);
        }
    }
    let mut champions: Vec<ChampionPerformance> = champs
        .into_iter()
        .map(|(id, a)| ChampionPerformance {
            champion_id: id,
            champion_name: a.name,
            games: a.games,
            wins: a.wins,
            losses: a.games - a.wins,
            kda: (a.kills + a.assists) as f32 / a.deaths.max(1) as f32,
            avg_kills: per(a.kills, a.games),
            avg_deaths: per(a.deaths, a.games),
            avg_assists: per(a.assists, a.games),
            cs_per_min: if a.seconds == 0 {
                0.0
            } else {
                a.cs as f32 / (a.seconds as f32 / 60.0)
            },
        })
        .collect();
    champions.sort_by(|a, b| {
        b.games
            .cmp(&a.games)
            .then(b.wins.cmp(&a.wins))
            .then(a.champion_name.cmp(&b.champion_name))
    });
    let order = |r: Role| {
        hpl_shared::ROLES
            .iter()
            .position(|x| *x == r)
            .unwrap_or(usize::MAX)
    };
    let mut roles: Vec<RolePerformance> = roles
        .into_iter()
        .map(|(role, (g, w))| RolePerformance {
            role,
            games: g,
            wins: w,
            share: if games == 0 {
                0.0
            } else {
                g as f32 / games as f32
            },
        })
        .collect();
    roles.sort_by(|a, b| {
        b.games
            .cmp(&a.games)
            .then(b.wins.cmp(&a.wins))
            .then(order(a.role).cmp(&order(b.role)))
    });
    (games, champions, roles)
}

/// `matches` newest first; remakes, matches of another queue than `queue`
/// and matches without `puuid` are left out, then at most `limit` games are
/// counted (the only place that filters).
pub fn performance(
    puuid: &str,
    matches: &[MatchSummary],
    queue: Option<u32>,
    limit: usize,
) -> PlayerPerformance {
    let lines = matches
        .iter()
        .filter(|m| !m.remake && queue.is_none_or(|q| m.queue_id == q))
        .filter_map(|m| {
            let p = m.participant(puuid)?;
            Some(GameLine {
                champion_id: p.champion_id,
                champion_name: p.champion_name.clone(),
                role: p.role,
                win: p.win,
                kills: p.kills,
                deaths: p.deaths,
                assists: p.assists,
                cs: p.cs,
                duration_s: m.duration_s,
            })
        })
        .take(limit);
    let (games, champions, roles) = breakdown(lines);
    PlayerPerformance {
        puuid: puuid.to_string(),
        games,
        queue,
        champions,
        roles,
        truncated: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::parse::parse_match;

    /// `puuid-0` (mid, Ahri) in a match of `queue`, with the given result and figures.
    fn game(
        id: &str,
        queue: u32,
        win: bool,
        champ: (u32, &str),
        k: u32,
        d: u32,
        a: u32,
    ) -> MatchSummary {
        let body =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        let mut m = parse_match(&body).unwrap();
        m.match_id = id.into();
        m.queue_id = queue;
        m.duration_s = 1800;
        let p = &mut m.participants[0];
        p.win = win;
        p.champion_id = champ.0;
        p.champion_name = champ.1.into();
        p.kills = k;
        p.deaths = d;
        p.assists = a;
        p.cs = 210;
        m
    }

    fn sample() -> Vec<MatchSummary> {
        vec![
            game("A", 420, true, (103, "Ahri"), 6, 2, 4),
            game("B", 420, false, (103, "Ahri"), 2, 4, 2),
            game("C", 450, true, (64, "LeeSin"), 10, 0, 5),
            game("D", 420, true, (64, "LeeSin"), 1, 1, 1),
        ]
    }

    #[test]
    fn champions_are_counted_and_sorted_by_games() {
        let p = performance("puuid-0", &sample(), None, 100);
        assert_eq!(p.games, 4);
        let names: Vec<_> = p
            .champions
            .iter()
            .map(|c| c.champion_name.as_str())
            .collect();
        // 2 games each; LeeSin has 2 wins against 1.
        assert_eq!(names, ["LeeSin", "Ahri"]);
        let ahri = &p.champions[1];
        assert_eq!((ahri.games, ahri.wins, ahri.losses), (2, 1, 1));
        // (6+2 kills + 4+2 assists) / (2+4 deaths) = 14 / 6
        assert!((ahri.kda - 14.0 / 6.0).abs() < 1e-5);
        assert!((ahri.avg_kills - 4.0).abs() < 1e-6);
        assert!((ahri.avg_deaths - 3.0).abs() < 1e-6);
        // 420 cs over 60 min
        assert!((ahri.cs_per_min - 7.0).abs() < 1e-5);
        // Zero deaths: the divisor is 1, never infinite.
        let lee = &p.champions[0];
        assert!((lee.kda - 17.0).abs() < 1e-5);
    }

    #[test]
    fn roles_give_shares_and_win_counts() {
        let p = performance("puuid-0", &sample(), None, 100);
        assert_eq!(p.roles.len(), 1);
        let r = &p.roles[0];
        assert_eq!((r.role, r.games, r.wins), (Role::Mid, 4, 3));
        assert!((r.share - 1.0).abs() < 1e-6);
    }

    #[test]
    fn queue_filter_remakes_and_foreign_matches_are_left_out() {
        let mut games = sample();
        games[0].remake = true;
        let p = performance("puuid-0", &games, Some(420), 100);
        assert_eq!(p.queue, Some(420));
        assert_eq!(p.games, 2); // B and D
        assert_eq!(p.champions.iter().map(|c| c.games).sum::<u32>(), 2);
        assert_eq!(performance("someone-else", &games, None, 100).games, 0);
    }

    #[test]
    fn a_single_game_champion_with_no_death_has_a_finite_kda() {
        let mut games = sample();
        games.push(game("E", 420, true, (1, "Annie"), 3, 0, 5));
        let p = performance("puuid-0", &games, None, 100);
        let annie = p
            .champions
            .iter()
            .find(|c| c.champion_name == "Annie")
            .unwrap();
        assert_eq!((annie.games, annie.avg_deaths), (1, 0.0));
        // (3 + 5) / max(0, 1)
        assert!((annie.kda - 8.0).abs() < 1e-6);
    }

    #[test]
    fn limit_counts_the_newest_matching_games_after_filtering() {
        let games = sample(); // A(420) B(420) C(450) D(420), newest first
        let p = performance("puuid-0", &games, Some(420), 2);
        assert_eq!(p.games, 2); // A and B, not C
        assert_eq!(p.champions.len(), 1);
        assert_eq!(p.champions[0].champion_name, "Ahri");
        assert_eq!(performance("puuid-0", &games, None, 3).games, 3);
    }

    #[test]
    fn empty_selection_is_empty_not_an_error() {
        let p = performance("puuid-0", &[], None, 100);
        assert_eq!((p.games, p.champions.len(), p.roles.len()), (0, 0, 0));
    }
}
