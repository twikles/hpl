//! Contres en sélection : ce que la sélection en cours exclut, ce que le
//! joueur peut choisir, et le conseil montré. Lecture seule : rien n'est
//! sélectionné ni importé.

use hpl_shared::{
    my_champions, select_counters, ChampionPool, ChampionSummary, CounterAdvice, CountersResponse,
    Draft,
};
use serde_json::Value;

use crate::LcuClient;

/// Champions que le client propose à la sélection (schéma communautaire du
/// LCU : une liste d'entiers ; pas encore vu sur un vrai client).
pub const PICKABLE_PATH: &str = "/lol-champ-select/v1/pickable-champion-ids";

/// `None` si la réponse n'est pas une liste non vide : on ne sait pas.
pub fn parse_pickable(body: &Value) -> Option<Vec<u32>> {
    let ids: Vec<u32> = body
        .as_array()?
        .iter()
        .filter_map(Value::as_u64)
        .filter_map(|v| u32::try_from(v).ok())
        .filter(|&v| v != 0)
        .collect();
    (!ids.is_empty()).then_some(ids)
}

/// `None` hors sélection ou si le client ne répond pas.
pub async fn pickable_champions(client: &LcuClient) -> Option<Vec<u32>> {
    parse_pickable(&client.get::<Value>(PICKABLE_PATH).await.ok()?)
}

/// Le conseil à afficher : `recent` sont les champions des parties récentes
/// du joueur (profil), `pickable` ceux que le client propose. Les champions
/// « à soi » sont le `pool` du rôle s'il y en a un, sinon les récents.
pub fn advice(
    response: &CountersResponse,
    draft: Option<&Draft>,
    pickable: Option<&[u32]>,
    recent: &[ChampionSummary],
    pool: &ChampionPool,
) -> CounterAdvice {
    // Bannis et choix verrouillés ; un survol ne prend pas le champion.
    let mut excluded = vec![response.champion_id];
    let mut mine_locked = None;
    if let Some(d) = draft {
        excluded.extend(d.bans.iter().flatten());
        for p in d.allies.iter().chain(&d.enemies) {
            if p.champion_id != 0 && !p.hovering {
                excluded.push(p.champion_id);
                if p.me {
                    mine_locked = Some(p.champion_id);
                }
            }
        }
    }
    let mine = match pool.of(response.role) {
        [] => my_champions(recent),
        chosen => chosen.to_vec(),
    };
    CounterAdvice {
        opponent_id: response.champion_id,
        role: response.role,
        picks: select_counters(&response.duels, &excluded, pickable, &mine),
        locked: mine_locked
            .and_then(|id| response.duels.iter().find(|d| d.champion_id == id))
            .copied(),
        owned_checked: pickable.is_some(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, CounterDuel, CounterStep, DraftPick, Role};
    use serde_json::json;

    fn response() -> CountersResponse {
        let duel = |id, wins| CounterDuel::new(id, 100, wins, CounterStep::Tier);
        CountersResponse {
            champion_id: 1,
            role: Role::Mid,
            bracket: Bracket::Diamond,
            bracket_max: None,
            patch: "26.10".into(),
            previous_patch: None,
            duels: vec![
                duel(2, 70),
                duel(3, 65),
                duel(4, 60),
                duel(5, 55),
                duel(6, 40),
            ],
        }
    }

    fn pick(champion_id: u32, me: bool, hovering: bool) -> DraftPick {
        DraftPick {
            champion_id,
            me,
            hovering,
            role: None,
        }
    }

    #[test]
    fn banned_and_taken_champions_are_left_out_but_hovers_are_not() {
        let draft = Draft {
            bans: Some(vec![2]),
            allies: vec![pick(3, false, false), pick(4, false, true)],
            enemies: vec![pick(1, false, false)],
            ..Draft::default()
        };
        let a = advice(
            &response(),
            Some(&draft),
            Some(&[2, 3, 4, 5]),
            &[],
            &ChampionPool::default(),
        );
        let ids: Vec<u32> = a.picks.iter().map(|p| p.duel.champion_id).collect();
        assert_eq!(ids, [4, 5]);
        assert!(a.owned_checked);
        assert_eq!(a.locked, None);
    }

    #[test]
    fn my_locked_champion_gets_its_duel_even_when_unfavorable() {
        let draft = Draft {
            allies: vec![pick(6, true, false)],
            ..Draft::default()
        };
        let a = advice(
            &response(),
            Some(&draft),
            None,
            &[],
            &ChampionPool::default(),
        );
        assert_eq!(a.locked.map(|d| (d.champion_id, d.wins)), Some((6, 40)));
        assert!(!a.owned_checked);
        // Un survol n'est pas un verrouillage.
        let draft = Draft {
            allies: vec![pick(6, true, true)],
            ..Draft::default()
        };
        assert_eq!(
            advice(
                &response(),
                Some(&draft),
                None,
                &[],
                &ChampionPool::default()
            )
            .locked,
            None
        );
    }

    #[test]
    fn champions_played_twice_recently_come_first() {
        let played = |champion_id, games| ChampionSummary {
            champion_id,
            champion_name: String::new(),
            games,
            wins: 0,
            kills: 0,
            deaths: 0,
            assists: 0,
        };
        let a = advice(
            &response(),
            None,
            None,
            &[played(5, 2), played(4, 1)],
            &ChampionPool::default(),
        );
        let picks: Vec<(u32, bool)> = a
            .picks
            .iter()
            .map(|p| (p.duel.champion_id, p.mine))
            .collect();
        assert_eq!(picks, [(5, true), (2, false), (3, false)]);
    }

    #[test]
    fn the_pool_of_the_role_replaces_the_recent_champions() {
        let played = ChampionSummary {
            champion_id: 5,
            champion_name: String::new(),
            games: 9,
            wins: 0,
            kills: 0,
            deaths: 0,
            assists: 0,
        };
        let mine = |pool: &ChampionPool| -> Vec<u32> {
            advice(&response(), None, None, std::slice::from_ref(&played), pool)
                .picks
                .iter()
                .filter(|p| p.mine)
                .map(|p| p.duel.champion_id)
                .collect()
        };
        // La réponse porte sur le milieu : seul ce pool compte.
        let pool = ChampionPool {
            mid: vec![4],
            top: vec![2],
            ..ChampionPool::default()
        };
        assert_eq!(mine(&pool), [4]);
        let other_role = ChampionPool {
            top: vec![2],
            ..ChampionPool::default()
        };
        assert_eq!(mine(&other_role), [5], "no pool for the role: recent ones");
    }

    #[test]
    fn pickable_is_unknown_unless_the_client_lists_champions() {
        assert_eq!(parse_pickable(&json!([103, 1, 0, -1])), Some(vec![103, 1]));
        for body in [json!([]), json!({"errorCode": "RPC_ERROR"}), Value::Null] {
            assert_eq!(parse_pickable(&body), None, "{body}");
        }
    }
}
