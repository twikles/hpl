//! Real lanes of the running game. The server only guesses them (Riot gives it
//! none); champ select and the game itself know them.

use hpl_shared::{KnownLanes, LiveGame, Role};

use crate::live_game::Seat;
use crate::static_data::StaticData;

/// Map of Summoner's Rift, the only one with lanes.
const RIFT: u32 = 11;

/// Puts the real lanes into the server's answer, most reliable first: named by
/// the player, then champ select, then read in the game. The guess stays for the
/// others, who take the lanes left free.
pub fn settle(game: &mut LiveGame, known: &KnownLanes, seats: &[Seat], data: &StaticData) {
    if game.map_id != RIFT {
        return;
    }
    let mut taken: Vec<(usize, Role)> = Vec::new();
    if let Some(c) = known.chosen.filter(|c| c.game_id == game.game_id) {
        if let Some(at) = find(game, c.team_id, c.champion_id) {
            put(game, &mut taken, at, c.role, None);
        }
    }
    if let Some(team) = team_of(game, known) {
        // Mine first: it is the one I may have changed.
        let mut mates = known.draft.clone();
        mates.sort_by_key(|s| !s.me);
        for (seat, role) in mates.iter().filter_map(|s| Some((s, s.role?))) {
            if let Some(at) = find(game, team, seat.champion_id) {
                put(game, &mut taken, at, role, Some(true));
            }
        }
    }
    let seated: Vec<(usize, Option<Role>)> = seats
        .iter()
        .filter_map(|s| {
            let champion = data.champion_id_by_key(&s.champion_key)?;
            Some((find(game, s.team_id, champion)?, s.role))
        })
        .collect();
    // Another game than the one on this PC: nothing to take from it.
    if !seats.is_empty() && seated.len() == game.participants.len() {
        for (at, role) in seated {
            if let Some(role) = role {
                put(game, &mut taken, at, role, Some(true));
            }
        }
    }
}

fn find(game: &LiveGame, team_id: u32, champion_id: u32) -> Option<usize> {
    game.participants
        .iter()
        .position(|p| p.team_id == team_id && p.champion_id == champion_id)
}

/// The only team made of the champions of my champ select.
fn team_of(game: &LiveGame, known: &KnownLanes) -> Option<u32> {
    let size = |team| {
        game.participants
            .iter()
            .filter(|p| p.team_id == team)
            .count()
    };
    let mut same = [100, 200].into_iter().filter(|&team| {
        !known.draft.is_empty()
            && known.draft.len() == size(team)
            && known
                .draft
                .iter()
                .all(|s| find(game, team, s.champion_id).is_some())
    });
    same.next().filter(|_| same.next().is_none())
}

/// Gives `role` to a player; whoever held it takes the lane he leaves. A lane or
/// a player already settled does not move.
fn put(
    game: &mut LiveGame,
    taken: &mut Vec<(usize, Role)>,
    at: usize,
    role: Role,
    sure: Option<bool>,
) {
    let team = game.participants[at].team_id;
    let settled = taken
        .iter()
        .any(|&(i, r)| i == at || (r == role && game.participants[i].team_id == team));
    if settled {
        return;
    }
    let left = game.participants[at].role;
    if let Some(other) = game
        .participants
        .iter_mut()
        .find(|p| p.team_id == team && p.role == Some(role))
    {
        other.role = left;
    }
    let me = &mut game.participants[at];
    me.role = Some(role);
    me.role_sure = sure;
    taken.push((at, role));
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{ChosenLane, DraftSeat};
    use serde_json::json;
    use Role::{Adc, Jungle, Mid, Support, Top};

    const DARIUS: u32 = 122;
    const JARVAN: u32 = 59;
    const VIKTOR: u32 = 112;
    const VEIGAR: u32 = 45;
    const YONE: u32 = 777;

    /// The team as the player saw it: Yone, played mid, said to be support.
    fn game() -> LiveGame {
        let sides = [
            [
                (DARIUS, Top),
                (JARVAN, Jungle),
                (VIKTOR, Mid),
                (VEIGAR, Adc),
                (YONE, Support),
            ],
            [
                (114, Top),
                (35, Jungle),
                (7, Mid),
                (51, Adc),
                (910, Support),
            ],
        ];
        let players: Vec<_> = sides
            .iter()
            .zip([100, 200])
            .flat_map(|(side, team)| {
                side.iter().map(move |(champion, role)| {
                    json!({"puuid": "", "championId": champion, "teamId": team,
                        "spell1Id": 4, "spell2Id": 14, "role": role})
                })
            })
            .collect();
        serde_json::from_value(json!({"gameId": 7, "queueId": 420, "gameMode": "CLASSIC",
            "mapId": 11, "startedAtMs": 0, "lengthS": 0, "participants": players}))
        .unwrap()
    }

    fn data() -> StaticData {
        let champion = |id: u32| {
            let key = format!("C{id}");
            (
                key.clone(),
                json!({"key": id.to_string(), "id": key, "name": key}),
            )
        };
        let all: serde_json::Map<String, serde_json::Value> = game()
            .participants
            .iter()
            .map(|p| champion(p.champion_id))
            .collect();
        StaticData::from_json(
            "16.24.1".into(),
            &json!({ "data": all }),
            &json!([]),
            &json!({"data": {}}),
            &json!({"data": {}}),
        )
    }

    fn draft(lanes: [Option<Role>; 5]) -> KnownLanes {
        let team = [DARIUS, JARVAN, VIKTOR, VEIGAR, YONE];
        KnownLanes {
            chosen: None,
            draft: team
                .iter()
                .zip(lanes)
                .map(|(&champion_id, role)| DraftSeat {
                    champion_id,
                    role,
                    me: champion_id == YONE,
                })
                .collect(),
        }
    }

    /// The ten seats as the game tells them, my team in the given lanes.
    fn seats(mine: [Option<Role>; 5]) -> Vec<Seat> {
        let theirs = [Top, Jungle, Support, Adc, Mid].map(Some);
        game()
            .participants
            .iter()
            .zip(mine.into_iter().chain(theirs))
            .map(|(p, role)| Seat {
                team_id: p.team_id,
                champion_key: format!("C{}", p.champion_id),
                role,
            })
            .collect()
    }

    fn lane(g: &LiveGame, champion: u32) -> (Option<Role>, bool) {
        let p = g.participants.iter().find(|p| p.champion_id == champion);
        let p = p.unwrap();
        (p.role, p.role_sure == Some(true))
    }

    #[test]
    fn the_lane_of_champ_select_replaces_the_guess_for_the_whole_team() {
        let mut g = game();
        let known = draft([Top, Jungle, Adc, Support, Mid].map(Some));
        settle(&mut g, &known, &[], &data());
        assert_eq!(lane(&g, YONE), (Some(Mid), true));
        assert_eq!(lane(&g, VIKTOR), (Some(Adc), true));
        assert_eq!(lane(&g, VEIGAR), (Some(Support), true));
        // The enemies' lanes are not told in champ select.
        assert_eq!(lane(&g, 910), (Some(Support), false));
    }

    /// App started during the game: the game still tells every lane.
    #[test]
    fn without_champ_select_the_game_tells_the_ten_lanes() {
        let mut g = game();
        let told = seats([Top, Jungle, Adc, Support, Mid].map(Some));
        settle(&mut g, &KnownLanes::default(), &told, &data());
        assert_eq!(lane(&g, YONE), (Some(Mid), true));
        assert_eq!(lane(&g, 910), (Some(Mid), true));
        assert_eq!(lane(&g, 7), (Some(Support), true));
    }

    #[test]
    fn only_my_lane_known_the_others_are_guessed_around_it() {
        let mut g = game();
        settle(
            &mut g,
            &draft([None, None, None, None, Some(Mid)]),
            &seats([None; 5]),
            &data(),
        );
        assert_eq!(lane(&g, YONE), (Some(Mid), true));
        // Viktor, guessed mid, takes the lane left free.
        assert_eq!(lane(&g, VIKTOR), (Some(Support), false));
        let mut roles: Vec<_> = g.participants[..5].iter().map(|p| p.role).collect();
        roles.sort_by_key(|r| format!("{r:?}"));
        roles.dedup();
        assert_eq!(roles.len(), 5);
    }

    #[test]
    fn the_lane_named_by_the_player_goes_first_in_that_game_only() {
        let mut known = draft([Top, Jungle, Mid, Adc, Support].map(Some));
        known.chosen = Some(ChosenLane {
            game_id: 7,
            team_id: 100,
            champion_id: YONE,
            role: Mid,
        });
        let mut g = game();
        settle(&mut g, &known, &[], &data());
        assert_eq!(lane(&g, YONE), (Some(Mid), false));
        assert_eq!(lane(&g, VIKTOR).0, Some(Support));
        let mut other = game();
        other.game_id = 8;
        settle(&mut other, &known, &[], &data());
        assert_eq!(lane(&other, YONE), (Some(Support), true));
    }

    /// A friend's game, looked at while mine runs.
    #[test]
    fn another_game_is_left_as_it_is() {
        let mut g = game();
        g.participants[0].champion_id = 1;
        let before = g.clone();
        let lanes = [Top, Jungle, Adc, Support, Mid].map(Some);
        settle(&mut g, &draft(lanes), &seats(lanes), &data());
        assert_eq!(g, before);
    }
}
