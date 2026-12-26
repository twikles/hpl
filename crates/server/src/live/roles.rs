//! Probable lane of each player of a running game: spectator-v5 gives no
//! position. From Smite and how often each champion is played in each lane in
//! the stored games. A guess, to be presented as such.

use std::collections::HashMap;

use hpl_shared::{LiveGame, Role, ROLES};

/// Smite outweighs any share of games.
const SMITE_WEIGHT: f64 = 100.0;
const SMITE: u32 = 11;
/// The map of Summoner's Rift: the only one with lanes to guess.
const RIFT: u32 = 11;

/// The lane of each `(champion, has Smite)` of a team of five, in its order:
/// the most likely split. Shares are multiplied, not added: one certain mid must
/// not send the next player to a lane his champion never plays. `None` without any game to go by.
pub fn assign(team: &[(u32, bool)], games: &HashMap<(u32, Role), u64>) -> Option<Vec<Role>> {
    let of = |champion: u32, role: Role| *games.get(&(champion, role)).unwrap_or(&0);
    let total = |champion: u32| ROLES.iter().map(|&r| of(champion, r)).sum::<u64>();
    if team.len() != ROLES.len() || team.iter().all(|&(c, _)| total(c) == 0) {
        return None;
    }
    let smite = team.iter().any(|&(_, s)| s);
    let score = |(champion, mine): (u32, bool), role: Role| {
        // One game more in each lane: never impossible, 1 in 5 when unknown.
        let share = ((of(champion, role) + 1) as f64 / (total(champion) + 5) as f64).ln();
        match (smite, role == Role::Jungle) {
            (true, true) if mine => share + SMITE_WEIGHT,
            (true, false) if mine => share - SMITE_WEIGHT,
            _ => share,
        }
    };
    let mut best: Option<(f64, Vec<Role>)> = None;
    let mut order = ROLES.to_vec();
    permute(&mut order, 0, &mut |roles| {
        let sum: f64 = team.iter().zip(roles).map(|(&p, &r)| score(p, r)).sum();
        if best.as_ref().is_none_or(|(s, _)| sum > *s) {
            best = Some((sum, roles.to_vec()));
        }
    });
    best.map(|(_, roles)| roles)
}

fn permute(roles: &mut Vec<Role>, from: usize, visit: &mut impl FnMut(&[Role])) {
    if from == roles.len() {
        return visit(roles);
    }
    for i in from..roles.len() {
        roles.swap(from, i);
        permute(roles, from + 1, visit);
        roles.swap(from, i);
    }
}

/// Writes the probable lanes into a game on Summoner's Rift.
pub fn fill(game: &mut LiveGame, games: &HashMap<(u32, Role), u64>) {
    if game.map_id != RIFT {
        return;
    }
    for team_id in [100, 200] {
        let players: Vec<usize> = (0..game.participants.len())
            .filter(|&i| game.participants[i].team_id == team_id)
            .collect();
        let team: Vec<(u32, bool)> = players
            .iter()
            .map(|&i| {
                let p = &game.participants[i];
                (p.champion_id, p.spell1_id == SMITE || p.spell2_id == SMITE)
            })
            .collect();
        if let Some(roles) = assign(&team, games) {
            for (i, role) in players.into_iter().zip(roles) {
                game.participants[i].role = Some(role);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Role::{Adc, Jungle, Mid, Support, Top};

    fn games(list: &[(u32, Role, u64)]) -> HashMap<(u32, Role), u64> {
        list.iter().map(|&(c, r, n)| ((c, r), n)).collect()
    }

    #[test]
    fn each_lane_goes_to_one_player_by_what_the_champions_play() {
        // 1 is mostly mid but also top; 2 only plays mid: 1 goes top.
        let g = games(&[
            (1, Mid, 60),
            (1, Top, 40),
            (2, Mid, 100),
            (3, Jungle, 100),
            (4, Adc, 100),
            (5, Support, 100),
        ]);
        let team = [(5, false), (1, false), (4, false), (2, false), (3, false)];
        assert_eq!(
            assign(&team, &g),
            Some(vec![Support, Top, Adc, Mid, Jungle])
        );
    }

    /// Figures of patch 16.24. Added, the shares sent Yone to support.
    #[test]
    fn nobody_is_sent_to_a_lane_his_champion_never_plays() {
        let (darius, jarvan, viktor, veigar, yone) = (122, 59, 112, 45, 777);
        let g = games(&[
            (yone, Mid, 10326),
            (yone, Top, 8077),
            (yone, Adc, 455),
            (yone, Support, 40),
            (viktor, Mid, 7281),
            (viktor, Adc, 1711),
            (viktor, Top, 286),
            (viktor, Support, 30),
            (veigar, Mid, 5432),
            (veigar, Adc, 1624),
            (veigar, Support, 473),
            (veigar, Top, 256),
            (darius, Top, 9576),
            (darius, Jungle, 1463),
            (jarvan, Jungle, 10005),
            (jarvan, Support, 263),
        ]);
        let team = [
            (darius, false),
            (jarvan, true),
            (viktor, false),
            (veigar, false),
            (yone, false),
        ];
        assert_eq!(
            assign(&team, &g),
            Some(vec![Top, Jungle, Adc, Support, Mid])
        );
    }

    #[test]
    fn smite_names_the_jungler_whatever_the_champion() {
        let g = games(&[
            (1, Top, 100),
            (2, Jungle, 100),
            (3, Mid, 100),
            (4, Adc, 100),
            (5, Support, 100),
        ]);
        let team = [(1, true), (2, false), (3, false), (4, false), (5, false)];
        assert_eq!(assign(&team, &g).map(|r| r[0]), Some(Jungle));
    }

    #[test]
    fn nothing_is_guessed_without_data_or_without_a_full_team() {
        let team = [(1, false), (2, false), (3, false), (4, false), (5, false)];
        assert_eq!(assign(&team, &HashMap::new()), None);
        assert_eq!(assign(&team[..4], &games(&[(1, Top, 10)])), None);
    }
}
