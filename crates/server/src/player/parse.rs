//! match-v5 body → [`MatchSummary`] (what the history shows, ~3 KB instead
//! of ~30 KB of raw JSON).

use hpl_shared::{MatchParticipant, MatchSummary, Role};
use serde_json::Value;

fn u32_of(v: &Value) -> u32 {
    v.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0)
}

fn str_of(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

fn participant(p: &Value) -> Option<MatchParticipant> {
    let puuid = p["puuid"].as_str()?.to_string();
    let styles = p["perks"]["styles"].as_array();
    let style = |i: usize| styles.and_then(|s| s.get(i));
    Some(MatchParticipant {
        puuid,
        // Older bodies only carry `summonerName`.
        game_name: p["riotIdGameName"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| p["summonerName"].as_str())
            .unwrap_or_default()
            .to_string(),
        tag_line: str_of(&p["riotIdTagline"]),
        champion_id: u32_of(&p["championId"]),
        champion_name: str_of(&p["championName"]),
        champion_level: u32_of(&p["champLevel"]),
        team_id: u32_of(&p["teamId"]),
        role: p["teamPosition"]
            .as_str()
            .and_then(Role::from_team_position),
        win: p["win"].as_bool().unwrap_or(false),
        kills: u32_of(&p["kills"]),
        deaths: u32_of(&p["deaths"]),
        assists: u32_of(&p["assists"]),
        cs: u32_of(&p["totalMinionsKilled"]) + u32_of(&p["neutralMinionsKilled"]),
        gold: u32_of(&p["goldEarned"]),
        damage: u32_of(&p["totalDamageDealtToChampions"]),
        items: (0..7).map(|i| u32_of(&p[format!("item{i}")])).collect(),
        spells: [u32_of(&p["summoner1Id"]), u32_of(&p["summoner2Id"])],
        keystone: style(0).map_or(0, |s| u32_of(&s["selections"][0]["perk"])),
        secondary_style: style(1).map_or(0, |s| u32_of(&s["style"])),
    })
}

/// `None` when the body has no match id or no readable participant.
pub fn parse_match(m: &Value) -> Option<MatchSummary> {
    let match_id = m["metadata"]["matchId"].as_str()?.to_string();
    let info = &m["info"];
    let participants: Vec<MatchParticipant> = info["participants"]
        .as_array()?
        .iter()
        .filter_map(participant)
        .collect();
    if participants.is_empty() {
        return None;
    }
    // Before patch 11.20 `gameDuration` was in milliseconds (no `gameEndTimestamp`).
    let raw = info["gameDuration"].as_u64().unwrap_or(0);
    let duration_s = if info.get("gameEndTimestamp").is_some() {
        raw
    } else {
        raw / 1000
    };
    let remake = info["participants"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|p| p["gameEndedInEarlySurrender"].as_bool() == Some(true));
    Some(MatchSummary {
        match_id,
        queue_id: u32_of(&info["queueId"]),
        game_creation: info["gameCreation"].as_i64().unwrap_or(0),
        duration_s: u32::try_from(duration_s).unwrap_or(u32::MAX),
        remake,
        participants,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    pub(crate) fn full() -> Value {
        serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap()
    }

    #[test]
    fn parses_every_participant_with_the_shown_fields() {
        let s = parse_match(&full()).unwrap();
        assert_eq!(s.match_id, "EUW1_2001");
        assert_eq!(s.queue_id, 420);
        assert_eq!(s.game_creation, 1_765_000_000_000);
        assert_eq!(s.duration_s, 1835);
        assert!(!s.remake);
        assert_eq!(s.participants.len(), 10);
        let p = s.participant("puuid-5").unwrap();
        assert_eq!(p.game_name, "Joueur 5");
        assert_eq!(p.tag_line, "EUW");
        assert_eq!(
            (p.champion_id, p.champion_name.as_str()),
            (62, "MonkeyKing")
        );
        assert_eq!(p.team_id, 200);
        assert_eq!(p.role, Some(Role::Mid));
        assert!(!p.win);
        assert_eq!((p.kills, p.deaths, p.assists), (10, 3, 7));
        assert_eq!(p.cs, 165);
        assert_eq!(p.gold, 11_500);
        assert_eq!(p.damage, 25_000);
        assert_eq!(p.items, [3089, 3020, 4645, 0, 1058, 0, 3364]);
        assert_eq!(p.spells, [4, 14]);
        assert_eq!((p.keystone, p.secondary_style), (8112, 8200));
    }

    #[test]
    fn old_duration_in_ms_and_remake_flag() {
        let mut m = full();
        m["info"]
            .as_object_mut()
            .unwrap()
            .remove("gameEndTimestamp");
        m["info"]["gameDuration"] = json!(1_835_000);
        m["info"]["participants"][3]["gameEndedInEarlySurrender"] = json!(true);
        let s = parse_match(&m).unwrap();
        assert_eq!(s.duration_s, 1835);
        assert!(s.remake);
    }

    #[test]
    fn missing_runes_or_names_do_not_drop_the_player() {
        let mut m = full();
        m["info"]["participants"][0]["perks"] = json!({});
        m["info"]["participants"][0]["riotIdGameName"] = json!("");
        m["info"]["participants"][0]["summonerName"] = json!("Ancien");
        let s = parse_match(&m).unwrap();
        let p = &s.participants[0];
        assert_eq!((p.keystone, p.secondary_style), (0, 0));
        assert_eq!(p.game_name, "Ancien");
    }

    #[test]
    fn unreadable_body_is_none() {
        assert_eq!(parse_match(&json!({})), None);
        assert_eq!(
            parse_match(&json!({"metadata": {"matchId": "x"}, "info": {"participants": []}})),
            None
        );
    }
}
