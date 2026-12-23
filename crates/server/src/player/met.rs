//! « Déjà croisé » : parmi des joueurs donnés, ceux qui apparaissent dans les
//! parties stockées du joueur. Aucun appel Riot.

use hpl_shared::{MatchSummary, MetPlayer};

/// Those of `others` who played in a stored game of `me`, remakes aside.
pub fn met(games: &[MatchSummary], me: &str, others: &[&str]) -> Vec<MetPlayer> {
    let mut out = Vec::new();
    for &other in others.iter().filter(|o| **o != me) {
        let mut found = MetPlayer {
            puuid: other.to_string(),
            games: 0,
            wins: 0,
            together: 0,
            together_wins: 0,
            last_at: 0,
        };
        for game in games.iter().filter(|g| !g.remake) {
            let player = |id: &str| game.participants.iter().find(|p| p.puuid == id);
            let (Some(mine), Some(theirs)) = (player(me), player(other)) else {
                continue;
            };
            let win = u32::from(mine.win);
            found.games += 1;
            found.wins += win;
            if mine.team_id == theirs.team_id {
                found.together += 1;
                found.together_wins += win;
            }
            found.last_at = found.last_at.max(game.game_creation);
        }
        if found.games > 0 {
            out.push(found);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::player::parse::parse_match;

    /// Players 0-4 in blue, 5-9 in red; blue wins unless `red_wins`.
    fn game(id: &str, at: i64, names: [&str; 10], red_wins: bool) -> MatchSummary {
        let body = include_str!("../../tests/fixtures/match_full.json");
        let mut m = parse_match(&serde_json::from_str(body).unwrap()).unwrap();
        (m.match_id, m.game_creation, m.remake) = (id.into(), at, false);
        for (i, p) in m.participants.iter_mut().enumerate() {
            p.puuid = names[i].into();
            p.team_id = if i < 5 { 100 } else { 200 };
            p.win = (i < 5) != red_wins;
        }
        m
    }

    #[test]
    fn counts_the_games_shared_with_and_against_each_asked_player() {
        let a = ["me", "ann", "c", "d", "e", "bob", "g", "h", "i", "j"];
        let b = ["me", "bob", "c", "d", "e", "ann", "g", "h", "i", "j"];
        let mut remake = game("R", 9, a, false);
        remake.remake = true;
        let games = [game("A", 1, a, false), game("B", 5, b, true), remake];
        let found = met(&games, "me", &["ann", "zed", "me"]);
        assert_eq!(found.len(), 1, "{found:?}");
        let ann = &found[0];
        assert_eq!((ann.puuid.as_str(), ann.games, ann.wins), ("ann", 2, 1));
        assert_eq!((ann.together, ann.together_wins), (1, 1));
        assert_eq!(ann.last_at, 5);
    }
}
