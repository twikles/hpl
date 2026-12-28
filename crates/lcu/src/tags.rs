//! Tags of a champ select player, from their recent games as the local League
//! client lists them (`GET /lol-match-history/v1/products/lol/{puuid}/matches`).
//! That list carries the player's own line only: nothing about team mates, so
//! no kill participation and no « already met ».

use hpl_shared::{PlayerTag, TagKind};
use serde_json::Value;

use crate::client::LcuClient;

/// Games asked for.
const HISTORY: usize = 20;
/// Under this, a mean or a share says nothing.
const MIN_GAMES: usize = 5;
/// Summoner's Rift queues only: ARAM and events play differently.
const RIFT: [u64; 5] = [400, 420, 430, 440, 490];
const STREAK: usize = 4;
const NIGHT_GAMES: usize = 8;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Game {
    champion_id: u32,
    created_ms: u64,
    duration_s: u64,
    win: bool,
    deaths: u64,
    cs: u64,
    vision: Option<u64>,
    turrets: u64,
    first_blood: bool,
}

/// Newest first; remakes, other maps and unexpected entries are skipped.
pub fn parse_history(body: &Value) -> Vec<Game> {
    let mut games: Vec<Game> = body
        .pointer("/games/games")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|g| {
            let number = |v: &Value, key: &str| v.get(key).and_then(Value::as_u64);
            let queue = number(g, "queueId")?;
            let duration_s = number(g, "gameDuration")?;
            if !RIFT.contains(&queue) || duration_s < 300 {
                return None;
            }
            let player = g.get("participants")?.get(0)?;
            let stats = player.get("stats")?;
            let flag = |key: &str| stats.get(key).and_then(Value::as_bool);
            let count = |key: &str| number(stats, key).unwrap_or(0);
            Some(Game {
                champion_id: u32::try_from(number(player, "championId")?).ok()?,
                created_ms: number(g, "gameCreation")?,
                duration_s,
                win: flag("win")?,
                deaths: count("deaths"),
                cs: count("totalMinionsKilled") + count("neutralMinionsKilled"),
                vision: number(stats, "visionScore"),
                turrets: count("turretKills"),
                first_blood: flag("firstBloodKill") == Some(true)
                    || flag("firstBloodAssist") == Some(true),
            })
        })
        .collect();
    games.sort_by_key(|g| std::cmp::Reverse(g.created_ms));
    games
}

/// Most telling first.
pub fn tags_of(games: &[Game], champion_id: u32, now_ms: u64) -> Vec<PlayerTag> {
    let n = games.len();
    if n < MIN_GAMES {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut tag = |kind, value: f64| {
        out.push(PlayerTag {
            kind,
            value: (value * 10.0).round() as f32 / 10.0,
            games: n as u32,
        });
    };
    let count = |test: &dyn Fn(&Game) -> bool| games.iter().filter(|g| test(g)).count();

    let on = count(&|g| g.champion_id == champion_id);
    if champion_id != 0 && on >= MIN_GAMES {
        if on * 10 >= n * 7 && n >= 10 {
            tag(TagKind::OneTrick, on as f64);
        } else if on * 2 >= n {
            tag(TagKind::AtHome, on as f64);
        }
    }

    let first = games[0].win;
    let streak = games.iter().take_while(|g| g.win == first).count();
    if streak >= STREAK {
        let kind = if first {
            TagKind::OnFire
        } else {
            TagKind::Tilt
        };
        tag(kind, streak as f64);
    }

    let today = count(&|g| g.created_ms > now_ms.saturating_sub(86_400_000));
    if today > NIGHT_GAMES {
        tag(TagKind::Insomniac, today as f64);
    }

    let share = |part: usize| part as f64 * 100.0 / n as f64;
    let blood = count(&|g| g.first_blood);
    if share(blood) >= 40.0 {
        tag(TagKind::FirstBlood, share(blood).round());
    }

    let mean = |value: &dyn Fn(&Game) -> f64| games.iter().map(value).sum::<f64>() / n as f64;
    let minutes = |g: &Game| g.duration_s as f64 / 60.0;
    let deaths = mean(&|g| g.deaths as f64);
    if deaths >= 8.0 {
        tag(TagKind::DiesOften, deaths);
    }
    let farm = mean(&|g| g.cs as f64 / minutes(g));
    if farm >= 8.0 {
        tag(TagKind::Farmer, farm);
    }
    let turrets = mean(&|g| g.turrets as f64);
    if turrets >= 1.5 {
        tag(TagKind::TowerTaker, turrets);
    }
    // A missing figure is not a zero.
    if games.iter().all(|g| g.vision.is_some()) {
        let vision = mean(&|g| g.vision.unwrap_or(0) as f64 / minutes(g));
        if vision < 0.5 {
            tag(TagKind::InTheDark, vision);
        }
    }

    for (kind, keep) in [
        (
            TagKind::Marathoner,
            &(|g: &Game| g.duration_s >= 32 * 60) as &dyn Fn(&Game) -> bool,
        ),
        (TagKind::Sprinter, &|g: &Game| g.duration_s <= 25 * 60),
    ] {
        let played = count(keep);
        let won = count(&|g| keep(g) && g.win);
        if played >= MIN_GAMES && won * 10 >= played * 7 {
            tag(kind, (won as f64 * 100.0 / played as f64).round());
        }
    }
    out
}

/// `None` = the connected player. Empty when the client does not answer.
pub async fn history_of(client: &LcuClient, puuid: Option<&str>) -> Vec<Game> {
    let who = puuid.unwrap_or("current-summoner");
    let path = format!(
        "/lol-match-history/v1/products/lol/{who}/matches?begIndex=0&endIndex={}",
        HISTORY - 1
    );
    match client.get::<Value>(&path).await {
        Ok(body) => parse_history(&body),
        Err(e) => {
            tracing::warn!("champ select match history: {e}");
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn game(at: u64, champion: u32, win: bool) -> Value {
        json!({"queueId": 420, "gameDuration": 1800, "gameCreation": at,
               "participants": [{"championId": champion, "stats": {
                   "win": win, "deaths": 3, "totalMinionsKilled": 250,
                   "neutralMinionsKilled": 0, "visionScore": 30}}]})
    }

    fn kinds(list: Vec<Value>, champion: u32) -> Vec<TagKind> {
        let games = parse_history(&json!({"games": {"games": list}}));
        tags_of(&games, champion, 1_000_000_000)
            .into_iter()
            .map(|t| t.kind)
            .collect()
    }

    #[test]
    fn a_one_trick_on_a_winning_streak_who_farms() {
        let list = (0..10).map(|i| game(i, 103, true)).collect();
        assert_eq!(
            kinds(list, 103),
            [TagKind::OneTrick, TagKind::OnFire, TagKind::Farmer]
        );
    }

    #[test]
    fn too_few_games_say_nothing() {
        let list = (0..4).map(|i| game(i, 103, false)).collect();
        assert!(kinds(list, 103).is_empty());
    }

    #[test]
    fn remakes_aram_and_broken_entries_are_skipped() {
        let mut aram = game(1, 1, true);
        aram["queueId"] = json!(450);
        let mut remake = game(2, 1, true);
        remake["gameDuration"] = json!(120);
        let body = json!({"games": {"games": [aram, remake, {"queueId": 420}]}});
        assert!(parse_history(&body).is_empty());
        assert!(parse_history(&json!({"errorCode": "RPC_ERROR"})).is_empty());
    }
}
