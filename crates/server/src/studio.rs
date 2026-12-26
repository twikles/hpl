//! Chiffres (route `/v1/studio`) : ce qu'une partie apporte aux sommes (`db/studio.rs`), lu dans
//! la partie et la chronologie que le crawler a déjà. Une donnée absente
//! n'apporte rien : jamais 0.
//!
//! Noms de champs match-v5 vérifiés dans le schéma communautaire
//! <https://github.com/MingweiSamuel/riotapi-schema> (branche `gh-pages`,
//! `openapi-3.0.0.json`, `match-v5.ParticipantDto`, `ChallengesDto`,
//! `ParticipantFrameDto`).

use hpl_shared::{Role, StudioMetric};
use serde_json::Value;

use crate::crawler::extract::duration_s;

/// Summoner spell id of Flash.
const FLASH: u64 = 4;
/// Summoner spell ids of Ghost and Cleanse.
const GHOST: u64 = 6;
const CLEANSE: u64 = 1;
/// Shorter games are remakes: they count for nothing.
const MIN_DURATION_S: u32 = 300;
/// « Early » and « late » games, by their length.
const EARLY_BEFORE_S: u32 = 22 * 60;
const LATE_AFTER_S: u32 = 35 * 60;
const AT_15_MS: u64 = 15 * 60_000;
/// The pings HPL adds up everywhere (see `player/parse.rs`).
const PINGS: [&str; 8] = [
    "allInPings",
    "assistMePings",
    "enemyMissingPings",
    "onMyWayPings",
    "needVisionPings",
    "getBackPings",
    "dangerPings",
    "pushPings",
];

/// Ce qu'un participant apporte, mesure par mesure.
#[derive(Clone, Debug, PartialEq)]
pub struct PlayerFigures {
    pub champion_id: u32,
    pub role: Role,
    /// Blue side (team 100); `None` when the game does not say.
    pub blue: Option<bool>,
    pub values: Vec<(StudioMetric, u64)>,
    /// Damage to champions: physical, magic, true. `None` unless all three are told.
    pub damage: Option<[u32; 3]>,
}

/// Les apports d'une partie ; aucun joueur pour un remake.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GameFigures {
    pub duration_s: u32,
    pub players: Vec<PlayerFigures>,
}

/// The participant frame at 15 minutes, for a game that got there.
fn frame_at_15(timeline: &Value) -> Option<&Value> {
    timeline["info"]["frames"].as_array()?.iter().find(|f| {
        f["timestamp"]
            .as_u64()
            .is_some_and(|t| (AT_15_MS..AT_15_MS + 30_000).contains(&t))
    })
}

fn values(p: &Value, duration: u32, at_15: Option<&Value>) -> Vec<(StudioMetric, u64)> {
    use StudioMetric::*;
    let n = |key: &str| p[key].as_u64();
    let c = |key: &str| p["challenges"][key].as_u64();
    let win = p["win"].as_bool().map(u64::from);
    let cs = match (n("totalMinionsKilled"), n("neutralMinionsKilled")) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
    };
    let pings = PINGS
        .iter()
        .try_fold(0u64, |sum, key| n(key).map(|v| sum.saturating_add(v)));
    let team = n("teamId");
    // Which slot holds Flash; `None` when the player has none or it is unknown.
    let flash_on_d = match (n("summoner1Id"), n("summoner2Id")) {
        (Some(FLASH), Some(_)) => Some(true),
        (Some(_), Some(FLASH)) => Some(false),
        _ => None,
    };
    // A surrendered game (not the early one of a remake).
    let surrendered = p["gameEndedInSurrender"]
        .as_bool()
        .map(|s| s && p["gameEndedInEarlySurrender"].as_bool() != Some(true));
    let ghost_cleanse = n("summoner1Id")
        .zip(n("summoner2Id"))
        .map(|(a, b)| u64::from((a.min(b), a.max(b)) == (CLEANSE, GHOST)));
    let surrender = |won: bool| {
        surrendered
            .zip(win)
            .map(|(s, w)| u64::from(s && (w == 1) == won))
    };
    let frame = at_15.zip(n("participantId")).map(|(f, pid)| {
        let of = &f["participantFrames"][pid.to_string()];
        let cs = of["minionsKilled"]
            .as_u64()
            .zip(of["jungleMinionsKilled"].as_u64())
            .map(|(a, b)| a.saturating_add(b));
        (cs, of["totalGold"].as_u64(), of["xp"].as_u64())
    });
    let (cs_15, gold_15, xp_15) = frame.unwrap_or((None, None, None));
    [
        (Kills, n("kills")),
        (Deaths, n("deaths")),
        (Assists, n("assists")),
        (Cs, cs),
        (Gold, n("goldEarned")),
        (Damage, n("totalDamageDealtToChampions")),
        (DamageTaken, n("totalDamageTaken")),
        (Vision, n("visionScore")),
        (Duration, Some(u64::from(duration))),
        (WinBlue, win.filter(|_| team == Some(100))),
        (WinRed, win.filter(|_| team == Some(200))),
        (WinEarly, win.filter(|_| duration < EARLY_BEFORE_S)),
        (WinLate, win.filter(|_| duration > LATE_AFTER_S)),
        (SoloKills, c("soloKills")),
        (TimeDead, n("totalTimeSpentDead")),
        (FirstBlood, p["firstBloodKill"].as_bool().map(u64::from)),
        (Pentakills, n("pentaKills")),
        (ControlWards, c("controlWardsPlaced")),
        (Plates, c("turretPlatesTaken")),
        (SkillshotsDodged, c("skillshotsDodged")),
        (Pings, pings),
        (CastsQ, n("spell1Casts")),
        (CastsW, n("spell2Casts")),
        (CastsE, n("spell3Casts")),
        (CastsR, n("spell4Casts")),
        (FlashD, flash_on_d.map(u64::from)),
        (FlashF, flash_on_d.map(|d| u64::from(!d))),
        (WinFlashD, win.filter(|_| flash_on_d == Some(true))),
        (WinFlashF, win.filter(|_| flash_on_d == Some(false))),
        (Dragons, n("dragonKills")),
        (Barons, n("baronKills")),
        (Cs15, cs_15),
        (Gold15, gold_15),
        (Xp15, xp_15),
        (ObjectivesStolen, n("objectivesStolen")),
        (VoidGrubs, c("voidMonsterKill")),
        (Heralds, c("riftHeraldTakedowns")),
        (GhostCleanse, ghost_cleanse),
        (SurrenderWin, surrender(true)),
        (SurrenderLoss, surrender(false)),
    ]
    .into_iter()
    .filter_map(|(metric, value)| Some((metric, value?)))
    .collect()
}

fn damage(p: &Value) -> Option<[u32; 3]> {
    let n = |key: &str| u32::try_from(p[key].as_u64()?).ok();
    Some([
        n("physicalDamageDealtToChampions")?,
        n("magicDamageDealtToChampions")?,
        n("trueDamageDealtToChampions")?,
    ])
}

/// What the players of this game bring to the sums.
pub fn figures(m: &Value, timeline: &Value) -> GameFigures {
    let info = &m["info"];
    let Some(duration_s) = duration_s(&info["gameDuration"]).filter(|&d| d >= MIN_DURATION_S)
    else {
        return GameFigures::default();
    };
    let at_15 = (u64::from(duration_s) * 1000 >= AT_15_MS)
        .then(|| frame_at_15(timeline))
        .flatten();
    let players = info["participants"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            Some(PlayerFigures {
                champion_id: u32::try_from(p["championId"].as_u64()?).ok()?,
                role: Role::from_team_position(p["teamPosition"].as_str()?)?,
                blue: match p["teamId"].as_u64() {
                    Some(100) => Some(true),
                    Some(200) => Some(false),
                    _ => None,
                },
                values: values(p, duration_s, at_15),
                damage: damage(p),
            })
        })
        .collect();
    GameFigures {
        duration_s,
        players,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use StudioMetric::*;

    fn participant(id: u64, spells: [u32; 2], team: u32, win: bool) -> Value {
        json!({"participantId": id, "championId": 100 + id, "teamPosition": "MIDDLE",
            "teamId": team, "win": win, "kills": 4, "deaths": 0, "assists": 2,
            "totalMinionsKilled": 100, "neutralMinionsKilled": 5, "goldEarned": 9000,
            "totalDamageDealtToChampions": 12000, "totalDamageTaken": 8000, "visionScore": 20,
            "totalTimeSpentDead": 30, "firstBloodKill": true, "pentaKills": 0,
            "spell1Casts": 50, "spell2Casts": 40, "spell3Casts": 30, "spell4Casts": 5,
            "summoner1Id": spells[0], "summoner2Id": spells[1], "dragonKills": 1,
            "baronKills": 0, "allInPings": 1, "assistMePings": 2, "enemyMissingPings": 3,
            "onMyWayPings": 4, "needVisionPings": 0, "getBackPings": 0, "dangerPings": 0,
            "pushPings": 5,
            "challenges": {"soloKills": 2, "turretPlatesTaken": 3, "skillshotsDodged": 17,
                "controlWardsPlaced": 1}})
    }

    #[test]
    fn damage_by_type_is_only_told_whole() {
        let mut p = participant(1, [4, 14], 100, true);
        let read = |p: &Value| figures(&game(1800, vec![p.clone()]), &json!({})).players[0].damage;
        p["physicalDamageDealtToChampions"] = json!(9000);
        p["magicDamageDealtToChampions"] = json!(0);
        assert_eq!(read(&p), None);
        p["trueDamageDealtToChampions"] = json!(500);
        assert_eq!(read(&p), Some([9000, 0, 500]));
    }

    fn game(duration: u32, participants: Vec<Value>) -> Value {
        json!({"info": {"gameDuration": duration, "participants": participants}})
    }

    /// One frame a minute, the fifteenth holding `cs`, gold and xp.
    fn timeline(minutes: u64) -> Value {
        let frames: Vec<Value> = (0..=minutes)
            .map(|m| {
                json!({"timestamp": m * 60_000 + 40, "participantFrames": {"1": {
                    "minionsKilled": m * 6, "jungleMinionsKilled": m,
                    "totalGold": m * 300, "xp": m * 400}}})
            })
            .collect();
        json!({"info": {"frames": frames}})
    }

    fn of(g: &GameFigures, player: usize, metric: StudioMetric) -> Option<u64> {
        g.players[player]
            .values
            .iter()
            .find(|(m, _)| *m == metric)
            .map(|(_, v)| *v)
    }

    #[test]
    fn a_game_gives_each_figure_of_each_player() {
        let g = figures(
            &game(1800, vec![participant(1, [4, 14], 100, true)]),
            &timeline(30),
        );
        assert_eq!(g.duration_s, 1800);
        assert_eq!(g.players[0].champion_id, 101);
        assert_eq!(g.players[0].role, Role::Mid);
        for (metric, value) in [
            (Kills, 4),
            (Deaths, 0),
            (Cs, 105),
            (Duration, 1800),
            (WinBlue, 1),
            (SoloKills, 2),
            (TimeDead, 30),
            (FirstBlood, 1),
            (ControlWards, 1),
            (Plates, 3),
            (SkillshotsDodged, 17),
            (Pings, 15),
            (CastsQ, 50),
            (CastsR, 5),
            (Dragons, 1),
            (Cs15, 105),
            (Gold15, 4500),
            (Xp15, 6000),
        ] {
            assert_eq!(of(&g, 0, metric), Some(value), "{metric:?}");
        }
        // 30 minutes: neither an early nor a late game, and not on the red side.
        for metric in [WinRed, WinEarly, WinLate] {
            assert_eq!(of(&g, 0, metric), None, "{metric:?}");
        }
    }

    #[test]
    fn a_missing_field_counts_for_nothing_not_zero() {
        let mut p = participant(1, [4, 14], 200, false);
        let o = p.as_object_mut().unwrap();
        for k in ["kills", "pushPings", "challenges", "firstBloodKill"] {
            o.remove(k);
        }
        let g = figures(&game(1200, vec![p]), &json!({}));
        for metric in [
            Kills,
            Pings,
            SoloKills,
            Plates,
            SkillshotsDodged,
            ControlWards,
            FirstBlood,
            Cs15,
            Gold15,
            Xp15,
        ] {
            assert_eq!(of(&g, 0, metric), None, "{metric:?}");
        }
        assert_eq!(of(&g, 0, Deaths), Some(0), "a real zero is counted");
        assert_eq!(of(&g, 0, WinRed), Some(0), "a loss is a game");
        assert_eq!(of(&g, 0, WinEarly), Some(0));
    }

    #[test]
    fn a_game_shorter_than_fifteen_minutes_has_no_fifteen_minute_figures() {
        let g = figures(
            &game(840, vec![participant(1, [4, 14], 100, true)]),
            &timeline(14),
        );
        assert_eq!(of(&g, 0, Cs15), None);
        assert_eq!(of(&g, 0, Kills), Some(4));
        let long = figures(
            &game(2200, vec![participant(1, [4, 14], 100, true)]),
            &timeline(36),
        );
        assert_eq!(of(&long, 0, WinLate), Some(1));
    }

    #[test]
    fn a_remake_gives_nothing() {
        let g = figures(
            &game(200, vec![participant(1, [4, 14], 100, true)]),
            &timeline(3),
        );
        assert!(g.players.is_empty());
    }

    #[test]
    fn flash_is_counted_on_the_key_it_sits_on() {
        let g = figures(
            &game(
                1800,
                vec![
                    participant(1, [4, 14], 100, true),
                    participant(2, [7, 4], 200, false),
                    participant(3, [6, 12], 200, false),
                ],
            ),
            &json!({}),
        );
        assert_eq!((of(&g, 0, FlashD), of(&g, 0, FlashF)), (Some(1), Some(0)));
        assert_eq!(
            (of(&g, 0, WinFlashD), of(&g, 0, WinFlashF)),
            (Some(1), None)
        );
        assert_eq!((of(&g, 1, FlashD), of(&g, 1, FlashF)), (Some(0), Some(1)));
        assert_eq!(
            (of(&g, 1, WinFlashD), of(&g, 1, WinFlashF)),
            (None, Some(0))
        );
        for metric in [FlashD, FlashF, WinFlashD, WinFlashF] {
            assert_eq!(of(&g, 2, metric), None, "no Flash: {metric:?}");
        }
    }
}
