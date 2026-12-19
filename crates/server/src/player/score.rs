//! Performance score of every player of a match, and its average over a
//! selection of matches. The formula is HPL's own.
//!
//! Everything is relative to the match itself (shares of the team's totals)
//! and to per-minute targets by role, so no external statistics are needed.
//!
//! # Axes (0 to 100)
//! `norm(x, target)` = `clamp(x / target, 0, 2) / 2 * 100`: reaching the
//! target gives 50, twice the target gives 100.
//!
//! * combat: 45 % damage share of the team (target 0.20) + 30 % kill
//!   participation (target 0.60) + 25 % KDA (target 3.0, deaths floored at 1).
//! * survival: 70 % `100 * (1 - deaths per 10 min / 6)` (clamped) + 30 %
//!   damage taken share (target 0.20: tanks absorb for the team).
//! * vision: vision score per minute (target 2.0 support, 1.0 jungle, 0.8 others).
//! * objectives: 60 % objective damage share (target 0.20) + 40 % turret
//!   damage share (target 0.20).
//! * farm: cs per minute (targets: top 6.5, jungle 5.5, mid 7, adc 7.5,
//!   support 1.2).
//!
//! An axis is `None` when the stored match lacks its data (old bodies have
//! no vision, damage taken or objectives: the vision data of all ten players,
//! or a team's totals, are 0); its
//! weight is then shared among the others.
//!
//! # Score (0 to 10)
//! Weighted mean of the axes by role (weights sum to 1), divided by 10. The
//! win is not counted: the score rates the player's own game. The best score
//! of each team (ties: higher KDA, then lower position) is `best_of_team`:
//! MVP in the winning team, Ace in the losing one. `points` is the score on
//! 100 and `rank` the position in the match (1 to 10).
//! A remake gets no scores.
//!
//! # Consistency
//! `100 * clamp(1 - stddev(scores) / 2.5, 0, 1)` over at least 3 matches.

use hpl_shared::{
    MatchParticipant, MatchScores, MatchSummary, PerformanceAverage, PerformanceAxes, PlayerScore,
    Role, ScoreBadge,
};

/// 50 at the target, 100 at twice the target.
fn norm(x: f32, target: f32) -> f32 {
    (x / target).clamp(0.0, 2.0) / 2.0 * 100.0
}

/// Weighted mean of the available parts; `None` when none is.
fn blend(parts: &[(f32, Option<f32>)]) -> Option<f32> {
    let (sum, weight) = parts
        .iter()
        .filter_map(|(w, v)| v.map(|v| (w * v, *w)))
        .fold((0.0, 0.0), |(s, w), (a, b)| (s + a, w + b));
    (weight > 0.0).then(|| sum / weight)
}

fn share(own: u32, total: u32) -> Option<f32> {
    (total > 0).then(|| own as f32 / total as f32)
}

struct Team {
    kills: u32,
    damage: u32,
    taken: u32,
    objective: u32,
    turret: u32,
}

fn team_of(m: &MatchSummary, team_id: u32) -> Team {
    let mut t = Team {
        kills: 0,
        damage: 0,
        taken: 0,
        objective: 0,
        turret: 0,
    };
    for p in m.participants.iter().filter(|p| p.team_id == team_id) {
        t.kills += p.kills;
        t.damage += p.damage;
        t.taken += p.damage_taken;
        t.objective += p.objective_damage;
        t.turret += p.turret_damage;
    }
    t
}

fn kda(p: &MatchParticipant) -> f32 {
    (p.kills + p.assists) as f32 / p.deaths.max(1) as f32
}

fn axes(p: &MatchParticipant, team: &Team, minutes: f32, has_vision: bool) -> PerformanceAxes {
    let role = p.role;
    let combat = blend(&[
        (0.45, share(p.damage, team.damage).map(|s| norm(s, 0.20))),
        (
            0.30,
            share(p.kills + p.assists, team.kills).map(|s| norm(s, 0.60)),
        ),
        (0.25, Some(norm(kda(p), 3.0))),
    ]);
    let deaths_per_10 = p.deaths as f32 / minutes * 10.0;
    let survival = blend(&[
        (
            0.70,
            Some(100.0 * (1.0 - deaths_per_10 / 6.0).clamp(0.0, 1.0)),
        ),
        (
            0.30,
            share(p.damage_taken, team.taken).map(|s| norm(s, 0.20)),
        ),
    ]);
    let vision_target = match role {
        Some(Role::Support) => 2.0,
        Some(Role::Jungle) => 1.0,
        _ => 0.8,
    };
    let vision = has_vision.then(|| norm(p.vision_score as f32 / minutes, vision_target));
    let objectives = blend(&[
        (
            0.60,
            share(p.objective_damage, team.objective).map(|s| norm(s, 0.20)),
        ),
        (
            0.40,
            share(p.turret_damage, team.turret).map(|s| norm(s, 0.20)),
        ),
    ]);
    let cs_target = match role {
        Some(Role::Top) => 6.5,
        Some(Role::Jungle) => 5.5,
        Some(Role::Adc) => 7.5,
        Some(Role::Support) => 1.2,
        Some(Role::Mid) | None => 7.0,
    };
    let farm = Some(norm(p.cs as f32 / minutes, cs_target));
    PerformanceAxes {
        combat,
        survival,
        vision,
        objectives,
        farm,
    }
}

/// (combat, survival, vision, objectives, farm), summing to 1.
fn weights(role: Option<Role>) -> [f32; 5] {
    match role {
        Some(Role::Top) => [0.28, 0.17, 0.08, 0.20, 0.27],
        Some(Role::Jungle) => [0.27, 0.13, 0.13, 0.32, 0.15],
        Some(Role::Mid) => [0.35, 0.15, 0.08, 0.12, 0.30],
        Some(Role::Adc) => [0.38, 0.15, 0.06, 0.13, 0.28],
        Some(Role::Support) => [0.22, 0.20, 0.35, 0.08, 0.15],
        None => [0.30, 0.17, 0.13, 0.17, 0.23],
    }
}

fn overall(a: &PerformanceAxes, role: Option<Role>) -> f32 {
    let w = weights(role);
    let v = [a.combat, a.survival, a.vision, a.objectives, a.farm];
    let parts: Vec<(f32, Option<f32>)> = w.iter().copied().zip(v).collect();
    blend(&parts).unwrap_or(0.0) / 10.0
}

fn round1(x: f32) -> f32 {
    (x * 10.0).round() / 10.0
}

/// Scores of the ten players; `None` for a remake.
pub fn score_match(m: &MatchSummary) -> Option<MatchScores> {
    if m.remake || m.participants.is_empty() {
        return None;
    }
    let minutes = (m.duration_s as f32 / 60.0).max(1.0);
    // Decided on the whole match: when nobody has any vision data it is an
    // old body (axis absent), not ten players with no vision.
    let has_vision = m.participants.iter().any(|p| {
        p.vision_score > 0 || p.wards_placed > 0 || p.control_wards_placed > 0 || p.wards_killed > 0
    });
    let mut players: Vec<PlayerScore> = m
        .participants
        .iter()
        .map(|p| {
            let a = axes(p, &team_of(m, p.team_id), minutes, has_vision);
            PlayerScore {
                puuid: p.puuid.clone(),
                score: round1(overall(&a, p.role)),
                points: 0,
                rank: 0,
                axes: a,
                best_of_team: false,
                badge: None,
            }
        })
        .collect();
    let mut teams: Vec<u32> = m.participants.iter().map(|p| p.team_id).collect();
    teams.sort_unstable();
    teams.dedup();
    for team in teams {
        let best = (0..players.len())
            .filter(|&i| m.participants[i].team_id == team)
            .reduce(|b, i| {
                let better = players[i].score > players[b].score
                    || (players[i].score == players[b].score
                        && kda(&m.participants[i]) > kda(&m.participants[b]));
                if better {
                    i
                } else {
                    b
                }
            });
        if let Some(i) = best {
            players[i].best_of_team = true;
            players[i].badge = Some(if m.participants[i].win {
                ScoreBadge::Mvp
            } else {
                ScoreBadge::Ace
            });
        }
    }
    // Rank in the match: score, then KDA, then position.
    let mut order: Vec<usize> = (0..players.len()).collect();
    order.sort_by(|&a, &b| {
        players[b]
            .score
            .total_cmp(&players[a].score)
            .then(kda(&m.participants[b]).total_cmp(&kda(&m.participants[a])))
            .then(a.cmp(&b))
    });
    for (pos, i) in order.into_iter().enumerate() {
        players[i].rank = pos as u32 + 1;
    }
    for p in &mut players {
        p.points = (p.score * 10.0).round() as u32;
    }
    Some(MatchScores {
        match_id: m.match_id.clone(),
        players,
    })
}

fn mean(values: impl Iterator<Item = f32>) -> Option<f32> {
    let (sum, n) = values.fold((0.0, 0u32), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / n as f32)
}

/// Average of `puuid`'s scores over `matches` (remakes and matches without
/// the player left out); `None` when no match counts.
pub fn average(puuid: &str, matches: &[MatchSummary]) -> Option<PerformanceAverage> {
    let own: Vec<PlayerScore> = matches
        .iter()
        .filter_map(score_match)
        .filter_map(|s| s.players.into_iter().find(|p| p.puuid == puuid))
        .collect();
    if own.is_empty() {
        return None;
    }
    let axis = |f: fn(&PerformanceAxes) -> Option<f32>| {
        mean(own.iter().filter_map(|p| f(&p.axes))).map(round1)
    };
    let score = mean(own.iter().map(|p| p.score))?;
    let consistency = (own.len() >= 3).then(|| {
        let var = own.iter().map(|p| (p.score - score).powi(2)).sum::<f32>() / own.len() as f32;
        round1(100.0 * (1.0 - var.sqrt() / 2.5).clamp(0.0, 1.0))
    });
    Some(PerformanceAverage {
        games: own.len() as u32,
        score: round1(score),
        axes: PerformanceAxes {
            combat: axis(|a| a.combat),
            survival: axis(|a| a.survival),
            vision: axis(|a| a.vision),
            objectives: axis(|a| a.objectives),
            farm: axis(|a| a.farm),
        },
        consistency,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::parse::parse_match;

    fn fixture() -> MatchSummary {
        let body =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        parse_match(&body).unwrap()
    }

    /// The fixture with vision, damage taken and objectives filled in.
    fn rich() -> MatchSummary {
        let mut m = fixture();
        for (i, p) in m.participants.iter_mut().enumerate() {
            p.vision_score = 20 + i as u32;
            p.damage_taken = 15_000;
            p.objective_damage = 4_000;
            p.turret_damage = 2_000;
        }
        m
    }

    fn score<'a>(s: &'a MatchScores, puuid: &str) -> &'a PlayerScore {
        s.players.iter().find(|p| p.puuid == puuid).unwrap()
    }

    #[test]
    fn weights_sum_to_one() {
        for r in [
            None,
            Some(Role::Top),
            Some(Role::Jungle),
            Some(Role::Mid),
            Some(Role::Adc),
            Some(Role::Support),
        ] {
            assert!((weights(r).iter().sum::<f32>() - 1.0).abs() < 1e-6);
        }
    }

    #[test]
    fn every_player_gets_a_bounded_score_and_one_best_per_team() {
        let s = score_match(&rich()).unwrap();
        assert_eq!(s.match_id, "EUW1_2001");
        assert_eq!(s.players.len(), 10);
        for p in &s.players {
            assert!((0.0..=10.0).contains(&p.score), "{}", p.score);
            assert_eq!(p.score, round1(p.score));
            for a in [
                p.axes.combat,
                p.axes.survival,
                p.axes.vision,
                p.axes.objectives,
                p.axes.farm,
            ] {
                assert!((0.0..=100.0).contains(&a.unwrap()));
            }
        }
        let best: Vec<_> = s.players.iter().filter(|p| p.best_of_team).collect();
        assert_eq!(best.len(), 2);
        let m = rich();
        let team = |puuid: &str| m.participant(puuid).unwrap().team_id;
        assert_ne!(team(&best[0].puuid), team(&best[1].puuid));
    }

    #[test]
    fn a_dominant_game_beats_a_feeding_one_of_the_same_role() {
        let mut m = rich();
        // puuid-0 and puuid-5 are both mid.
        {
            let good = &mut m.participants[0];
            good.kills = 15;
            good.deaths = 1;
            good.assists = 10;
            good.damage = 40_000;
            good.cs = 280;
        }
        {
            let bad = &mut m.participants[5];
            bad.kills = 1;
            bad.deaths = 12;
            bad.assists = 2;
            bad.damage = 6_000;
            bad.cs = 120;
        }
        let s = score_match(&m).unwrap();
        let (good, bad) = (score(&s, "puuid-0"), score(&s, "puuid-5"));
        assert!(
            good.score > bad.score + 3.0,
            "{} vs {}",
            good.score,
            bad.score
        );
        assert!(good.best_of_team);
        assert!(good.axes.combat > bad.axes.combat);
        assert!(good.axes.survival > bad.axes.survival);
        assert!(good.axes.farm > bad.axes.farm);
        assert!(!bad.best_of_team);
    }

    #[test]
    fn vision_weighs_more_for_a_support_than_for_a_mid() {
        let mut m = rich();
        let (mid, support) = (0, 4);
        m.participants[mid].vision_score = 80;
        m.participants[support].vision_score = 80;
        let with = score_match(&m).unwrap();
        m.participants[mid].vision_score = 1;
        m.participants[support].vision_score = 1;
        let without = score_match(&m).unwrap();
        let drop = |p: &str| score(&with, p).score - score(&without, p).score;
        assert!(drop("puuid-4") > drop("puuid-0"));
    }

    #[test]
    fn old_bodies_without_vision_or_objectives_still_score() {
        let s = score_match(&fixture()).unwrap();
        for p in &s.players {
            assert_eq!(p.axes.vision, None);
            assert_eq!(p.axes.objectives, None);
            assert!(p.axes.combat.is_some() && p.axes.farm.is_some());
            assert!(p.score > 0.0 && p.score <= 10.0);
        }
    }

    #[test]
    fn remake_has_no_scores() {
        let mut m = fixture();
        m.remake = true;
        assert!(score_match(&m).is_none());
    }

    #[test]
    fn average_over_a_selection_with_consistency() {
        let mut games = Vec::new();
        for (i, kills) in [2u32, 8, 14].into_iter().enumerate() {
            let mut m = rich();
            m.match_id = format!("G{i}");
            m.participants[0].kills = kills;
            games.push(m);
        }
        let mut remake = rich();
        remake.remake = true;
        games.push(remake);
        let avg = average("puuid-0", &games).unwrap();
        assert_eq!(avg.games, 3);
        let each: Vec<f32> = games[..3]
            .iter()
            .map(|m| score(&score_match(m).unwrap(), "puuid-0").score)
            .collect();
        let expected = each.iter().sum::<f32>() / 3.0;
        assert!((avg.score - expected).abs() <= 0.06);
        assert!(avg.axes.combat.is_some() && avg.axes.vision.is_some());
        let c = avg.consistency.unwrap();
        assert!((0.0..=100.0).contains(&c));
        // Identical games are perfectly regular.
        let same = vec![rich(), rich(), rich()];
        assert_eq!(average("puuid-0", &same).unwrap().consistency, Some(100.0));
        // Under 3 games: no consistency; unknown player: nothing.
        assert_eq!(average("puuid-0", &same[..2]).unwrap().consistency, None);
        assert!(average("nobody", &same).is_none());
    }

    fn close(a: Option<f32>, b: f32) {
        assert!((a.unwrap() - b).abs() < 1e-3, "{a:?} != {b}");
    }

    /// Mid player, 30 min: figures worked out by hand (see each line).
    fn hand_case() -> (MatchParticipant, Team) {
        let mut p = fixture().participants[0].clone();
        p.role = Some(Role::Mid);
        p.kills = 6;
        p.deaths = 2;
        p.assists = 4;
        p.damage = 10_000;
        p.damage_taken = 12_000;
        p.cs = 210;
        p.vision_score = 45;
        p.objective_damage = 0;
        p.turret_damage = 0;
        let team = Team {
            kills: 20,
            damage: 40_000,
            taken: 60_000,
            objective: 0,
            turret: 0,
        };
        (p, team)
    }

    #[test]
    fn exact_axes_and_overall_for_a_hand_computed_game() {
        let (p, team) = hand_case();
        let a = axes(&p, &team, 30.0, true);
        // damage share .25 -> 62.5 ; kp (6+4)/20 = .5 -> 41.6667 ; kda 10/2 = 5 -> 83.3333
        // .45*62.5 + .30*41.6667 + .25*83.3333
        close(a.combat, 61.4583);
        // deaths/10 min = .6667 -> 100*(1-.6667/6) = 88.8889 ; taken share .2 -> 50
        // .7*88.8889 + .3*50
        close(a.survival, 77.2222);
        // 45/30 = 1.5 per min, target .8 -> 1.875/2*100
        close(a.vision, 93.75);
        // no objective data in the team
        assert_eq!(a.objectives, None);
        // 210/30 = 7 cs/min = the mid target
        close(a.farm, 50.0);
        // mid weights .35 .15 .08 .12 .30, objectives missing: sum of the others = .88
        // (.35*61.4583 + .15*77.2222 + .08*93.75 + .30*50) / .88 / 10
        let o = overall(&a, Some(Role::Mid));
        assert!((o - 6.3175).abs() < 1e-3, "{o}");
    }

    #[test]
    fn extreme_games_stay_within_zero_and_ten() {
        let (mut p, _) = hand_case();
        p.kills = 40;
        p.assists = 40;
        p.deaths = 0;
        p.damage = 400_000;
        p.damage_taken = 400_000;
        p.cs = 2_000;
        p.vision_score = 900;
        p.objective_damage = 90_000;
        p.turret_damage = 90_000;
        let team = Team {
            kills: 40,
            damage: 400_000,
            taken: 400_000,
            objective: 90_000,
            turret: 90_000,
        };
        let top = overall(&axes(&p, &team, 30.0, true), Some(Role::Mid));
        assert!((top - 10.0).abs() < 1e-4 && top <= 10.0, "{top}");
        p.kills = 0;
        p.assists = 0;
        p.deaths = 60;
        p.damage = 0;
        p.damage_taken = 0;
        p.cs = 0;
        p.vision_score = 1;
        p.objective_damage = 0;
        p.turret_damage = 0;
        let low = overall(&axes(&p, &team, 30.0, true), Some(Role::Mid));
        assert!((0.0..=0.5).contains(&low), "{low}");
    }

    #[test]
    fn vision_data_is_decided_on_the_whole_match() {
        // One player with vision data: the others are scored (0), not skipped.
        let mut m = fixture();
        m.participants[4].vision_score = 40;
        let s = score_match(&m).unwrap();
        for p in &s.players {
            assert!(p.axes.vision.is_some(), "{}", p.puuid);
        }
        close(score(&s, "puuid-0").axes.vision, 0.0);
        // Nobody has any: the axis is absent for all.
        let s = score_match(&fixture()).unwrap();
        assert!(s.players.iter().all(|p| p.axes.vision.is_none()));
    }

    #[test]
    fn badges_ranks_and_points() {
        let s = score_match(&rich()).unwrap();
        let m = rich();
        let mut ranks: Vec<u32> = s.players.iter().map(|p| p.rank).collect();
        ranks.sort_unstable();
        assert_eq!(ranks, (1..=10).collect::<Vec<_>>());
        for p in &s.players {
            assert_eq!(p.points, (p.score * 10.0).round() as u32);
            assert_eq!(p.badge.is_some(), p.best_of_team);
            if let Some(b) = p.badge {
                let won = m.participant(&p.puuid).unwrap().win;
                assert_eq!(b == ScoreBadge::Mvp, won);
            }
        }
        // Better score, better (lower) rank.
        for a in &s.players {
            for b in &s.players {
                if a.score > b.score {
                    assert!(a.rank < b.rank);
                }
            }
        }
        assert_eq!(
            s.players
                .iter()
                .filter(|p| p.badge == Some(ScoreBadge::Mvp))
                .count(),
            1
        );
        assert_eq!(
            s.players
                .iter()
                .filter(|p| p.badge == Some(ScoreBadge::Ace))
                .count(),
            1
        );
    }
}
