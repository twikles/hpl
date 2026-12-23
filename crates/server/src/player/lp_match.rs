//! LP gagnés ou perdus par partie : deux relevés qui n'encadrent qu'une seule
//! partie classée solo/duo donnent son écart. Sinon rien n'est attribué.

use hpl_shared::{LpGame, LpPoint, MatchSummary};

const SOLO_QUEUE: u32 = 420;

/// A rank and its LP as one number: 100 per division, 400 per tier. Master and
/// above share one LP scale. `None` for a text that is not a rank.
fn value(p: &LpPoint) -> Option<i64> {
    let tier = [
        "IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND",
    ];
    let lp = i64::from(p.lp);
    if matches!(p.tier.as_str(), "MASTER" | "GRANDMASTER" | "CHALLENGER") {
        return Some(tier.len() as i64 * 400 + lp);
    }
    let tier = tier.iter().position(|t| *t == p.tier)? as i64;
    let division = ["IV", "III", "II", "I"]
        .iter()
        .position(|d| *d == p.division)? as i64;
    Some(tier * 400 + division * 100 + lp)
}

/// The LP change of each game two consecutive readings single out: their
/// record differs by that one game, and exactly one stored solo/duo game of
/// `puuid` ended between them, with that result.
pub fn lp_games(points: &[LpPoint], games: &[MatchSummary], puuid: &str) -> Vec<LpGame> {
    let mut out = Vec::new();
    for pair in points.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        let won = match (b.wins.checked_sub(a.wins), b.losses.checked_sub(a.losses)) {
            (Some(1), Some(0)) => true,
            (Some(0), Some(1)) => false,
            _ => continue,
        };
        let mut between = games.iter().filter(|g| {
            let end = g
                .game_creation
                .saturating_add(i64::from(g.duration_s) * 1000);
            g.queue_id == SOLO_QUEUE && !g.remake && end > a.at && end <= b.at
        });
        let (Some(game), None) = (between.next(), between.next()) else {
            continue;
        };
        let same_result = game
            .participants
            .iter()
            .any(|p| p.puuid == puuid && p.win == won);
        let (true, Some(before), Some(after)) = (same_result, value(a), value(b)) else {
            continue;
        };
        if let Ok(delta) = i32::try_from(after - before) {
            out.push(LpGame {
                match_id: game.match_id.clone(),
                delta,
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::parse::parse_match;

    const MIN: i64 = 60_000;

    fn point(at: i64, tier: &str, division: &str, lp: u32, wins: u32, losses: u32) -> LpPoint {
        LpPoint {
            at: at * MIN,
            tier: tier.into(),
            division: division.into(),
            lp,
            wins,
            losses,
        }
    }

    /// A 30 minute ranked game of `me` started at minute `start`.
    fn game(id: &str, start: i64, win: bool) -> MatchSummary {
        let body = include_str!("../../tests/fixtures/match_full.json");
        let mut m = parse_match(&serde_json::from_str(body).unwrap()).unwrap();
        (m.match_id, m.game_creation, m.duration_s) = (id.into(), start * MIN, 1800);
        (m.queue_id, m.remake) = (420, false);
        m.participants[0].puuid = "me".into();
        m.participants[0].win = win;
        m
    }

    fn deltas(points: &[LpPoint], games: &[MatchSummary]) -> Vec<(String, i32)> {
        lp_games(points, games, "me")
            .into_iter()
            .map(|g| (g.match_id, g.delta))
            .collect()
    }

    #[test]
    fn one_game_between_two_readings_gets_their_difference() {
        let points = [
            point(0, "GOLD", "II", 40, 10, 10),
            point(100, "GOLD", "II", 62, 11, 10),
            point(200, "GOLD", "II", 43, 11, 11),
        ];
        let games = [game("A", 50, true), game("B", 150, false)];
        assert_eq!(
            deltas(&points, &games),
            [("A".into(), 22), ("B".into(), -19)]
        );
    }

    #[test]
    fn a_promotion_and_master_are_on_one_scale() {
        let points = [
            point(0, "GOLD", "I", 90, 10, 10),
            point(100, "PLATINUM", "IV", 12, 11, 10),
            point(150, "DIAMOND", "I", 80, 11, 10),
            point(250, "MASTER", "I", 5, 12, 10),
        ];
        let games = [game("A", 50, true), game("B", 200, true)];
        assert_eq!(
            deltas(&points, &games),
            [("A".into(), 22), ("B".into(), 25)]
        );
    }

    #[test]
    fn nothing_is_attributed_when_the_readings_do_not_single_out_a_game() {
        let start = point(0, "GOLD", "II", 40, 10, 10);
        // Two games in between.
        let two = [start.clone(), point(200, "GOLD", "II", 80, 12, 10)];
        assert!(deltas(&two, &[game("A", 20, true), game("B", 80, true)]).is_empty());
        // One game, but the record says it was not the one stored.
        let other = [start.clone(), point(100, "GOLD", "II", 20, 10, 11)];
        assert!(deltas(&other, &[game("A", 50, true)]).is_empty());
        // The game is not stored, or is a flex one.
        let one = [start, point(100, "GOLD", "II", 60, 11, 10)];
        assert!(deltas(&one, &[]).is_empty());
        let mut flex = game("A", 50, true);
        flex.queue_id = 440;
        assert!(deltas(&one, &[flex]).is_empty());
    }
}
