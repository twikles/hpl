//! match-v5 body → [`MatchSummary`] (what the history shows, ~3 KB instead
//! of ~30 KB of raw JSON).

use hpl_shared::{MatchParticipant, MatchSummary, MatchTeam, ParticipantExtras, Role};
use serde_json::Value;

fn u32_of(v: &Value) -> u32 {
    v.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0)
}

fn str_of(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// Every selected rune of both styles, primary first.
fn perks_of(styles: Option<&Vec<Value>>) -> Vec<u32> {
    styles
        .into_iter()
        .flatten()
        .flat_map(|s| s["selections"].as_array().into_iter().flatten())
        .map(|sel| u32_of(&sel["perk"]))
        .collect()
}

/// Offense, flex, defense; empty when the body has no `statPerks`.
fn stat_shards_of(stat_perks: &Value) -> Vec<u32> {
    if !stat_perks.is_object() {
        return Vec::new();
    }
    ["offense", "flex", "defense"]
        .iter()
        .map(|k| u32_of(&stat_perks[k]))
        .collect()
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
        vision_score: u32_of(&p["visionScore"]),
        wards_placed: u32_of(&p["wardsPlaced"]),
        wards_killed: u32_of(&p["wardsKilled"]),
        control_wards_placed: u32_of(&p["detectorWardsPlaced"]),
        damage_taken: u32_of(&p["totalDamageTaken"]),
        damage_mitigated: u32_of(&p["damageSelfMitigated"]),
        healing: u32_of(&p["totalHeal"]),
        heals_on_allies: u32_of(&p["totalHealsOnTeammates"])
            .saturating_add(u32_of(&p["totalDamageShieldedOnTeammates"])),
        objective_damage: u32_of(&p["damageDealtToObjectives"]),
        turret_damage: u32_of(&p["damageDealtToTurrets"]),
        turrets_destroyed: u32_of(&p["turretKills"]),
        inhibitors_destroyed: u32_of(&p["inhibitorKills"]),
        dragons: u32_of(&p["dragonKills"]),
        barons: u32_of(&p["baronKills"]),
        double_kills: u32_of(&p["doubleKills"]),
        triple_kills: u32_of(&p["tripleKills"]),
        quadra_kills: u32_of(&p["quadraKills"]),
        penta_kills: u32_of(&p["pentaKills"]),
        largest_multi_kill: u32_of(&p["largestMultiKill"]),
        largest_killing_spree: p["largestKillingSpree"]
            .as_u64()
            .map(|_| u32_of(&p["largestKillingSpree"])),
        first_blood: p["firstBloodKill"].as_bool().unwrap_or(false),
        first_blood_assist: p["firstBloodAssist"].as_bool().unwrap_or(false),
        first_tower: p["firstTowerKill"].as_bool().unwrap_or(false),
        primary_style: style(0).map_or(0, |s| u32_of(&s["style"])),
        perks: perks_of(styles),
        stat_shards: stat_shards_of(&p["perks"]["statPerks"]),
        extras: extras_of(p),
    })
}

/// `None` for bodies without spell casts: their zeros would mean nothing.
fn extras_of(p: &Value) -> Option<ParticipantExtras> {
    p.get("spell1Casts")?;
    let n = |name: &str| u32_of(&p[name]);
    Some(ParticipantExtras {
        spell_casts: (1..=4).map(|i| n(&format!("spell{i}Casts"))).collect(),
        summoner_casts: vec![n("summoner1Casts"), n("summoner2Casts")],
        pings: PING_FIELDS.iter().map(|&name| n(name)).collect(),
        largest_killing_spree: n("largestKillingSpree"),
        killing_sprees: n("killingSprees"),
        largest_critical: n("largestCriticalStrike"),
        physical_damage: n("physicalDamageDealtToChampions"),
        magic_damage: n("magicDamageDealtToChampions"),
        true_damage: n("trueDamageDealtToChampions"),
        cc_time_s: n("timeCCingOthers"),
        time_dead_s: n("totalTimeSpentDead"),
        longest_alive_s: n("longestTimeSpentLiving"),
        gold_spent: n("goldSpent"),
        items_purchased: n("itemsPurchased"),
        consumables_purchased: n("consumablesPurchased"),
        jungle_cs: n("neutralMinionsKilled"),
    })
}

/// Order of [`ParticipantExtras::pings`].
const PING_FIELDS: [&str; 8] = [
    "allInPings",
    "assistMePings",
    "enemyMissingPings",
    "onMyWayPings",
    "needVisionPings",
    "getBackPings",
    "dangerPings",
    "pushPings",
];

fn team(t: &Value) -> Option<MatchTeam> {
    let team_id = u32_of(&t["teamId"]);
    let kills = |name: &str| u32_of(&t["objectives"][name]["kills"]);
    (team_id != 0).then(|| MatchTeam {
        team_id,
        // "No ban" is -1, which `u32_of` turns into 0.
        bans: t["bans"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|b| u32_of(&b["championId"]))
            .filter(|&id| id != 0)
            .collect(),
        towers: kills("tower"),
        inhibitors: kills("inhibitor"),
        dragons: kills("dragon"),
        barons: kills("baron"),
        heralds: kills("riftHerald"),
        grubs: kills("horde"),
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
        teams: info["teams"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(team)
            .collect(),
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
    fn parses_team_bans_and_objectives() {
        let mut m = full();
        m["info"]["teams"] = json!([
            {"teamId": 100, "bans": [{"championId": 157, "pickTurn": 1}, {"championId": -1, "pickTurn": 2}],
             "objectives": {"tower": {"kills": 9}, "inhibitor": {"kills": 2}, "dragon": {"kills": 3},
                            "baron": {"kills": 1}, "riftHerald": {"kills": 1}, "horde": {"kills": 4}}},
            {"teamId": 200, "bans": [], "objectives": {"tower": {"kills": 1}}}
        ]);
        let s = parse_match(&m).unwrap();
        assert_eq!(s.teams.len(), 2);
        let blue = &s.teams[0];
        assert_eq!(blue.team_id, 100);
        // "No ban" (-1) is dropped.
        assert_eq!(blue.bans, [157]);
        assert_eq!(
            (
                blue.towers,
                blue.inhibitors,
                blue.dragons,
                blue.barons,
                blue.heralds,
                blue.grubs
            ),
            (9, 2, 3, 1, 1, 4)
        );
        assert_eq!((s.teams[1].towers, s.teams[1].dragons), (1, 0));
    }

    #[test]
    fn missing_teams_stay_empty_and_old_summaries_still_load() {
        let mut m = full();
        m["info"].as_object_mut().unwrap().remove("teams");
        let s = parse_match(&m).unwrap();
        assert!(s.teams.is_empty());
        // A body stored before the field existed.
        let mut old = serde_json::to_value(&s).unwrap();
        old.as_object_mut().unwrap().remove("teams");
        let back: MatchSummary = serde_json::from_value(old).unwrap();
        assert!(back.teams.is_empty());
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
    fn parses_the_extended_stats() {
        let mut m = full();
        let p = &mut m["info"]["participants"][5];
        for (k, v) in [
            ("visionScore", 31),
            ("wardsPlaced", 12),
            ("wardsKilled", 4),
            ("detectorWardsPlaced", 3),
            ("totalDamageTaken", 21_000),
            ("damageSelfMitigated", 9_000),
            ("totalHeal", 4_500),
            ("totalHealsOnTeammates", 300),
            ("totalDamageShieldedOnTeammates", 200),
            ("damageDealtToObjectives", 7_000),
            ("damageDealtToTurrets", 3_000),
            ("turretKills", 2),
            ("inhibitorKills", 1),
            ("dragonKills", 1),
            ("baronKills", 1),
            ("doubleKills", 2),
            ("tripleKills", 1),
            ("quadraKills", 0),
            ("pentaKills", 0),
            ("largestMultiKill", 3),
            ("largestKillingSpree", 13),
        ] {
            p[k] = json!(v);
        }
        p["firstBloodKill"] = json!(true);
        p["firstTowerKill"] = json!(true);
        p["perks"] = json!({
            "statPerks": {"offense": 5008, "flex": 5008, "defense": 5002},
            "styles": [
                {"style": 8100, "selections": [{"perk": 8112}, {"perk": 8126}, {"perk": 8138}, {"perk": 8135}]},
                {"style": 8200, "selections": [{"perk": 8226}, {"perk": 8210}]}
            ]
        });
        let s = parse_match(&m).unwrap();
        let p = s.participant("puuid-5").unwrap();
        assert_eq!(
            (p.vision_score, p.wards_placed, p.wards_killed),
            (31, 12, 4)
        );
        assert_eq!((p.control_wards_placed, p.damage_taken), (3, 21_000));
        assert_eq!(
            (p.damage_mitigated, p.healing, p.heals_on_allies),
            (9_000, 4_500, 500)
        );
        assert_eq!((p.objective_damage, p.turret_damage), (7_000, 3_000));
        assert_eq!((p.turrets_destroyed, p.inhibitors_destroyed), (2, 1));
        assert_eq!((p.dragons, p.barons), (1, 1));
        assert_eq!(
            (
                p.double_kills,
                p.triple_kills,
                p.quadra_kills,
                p.penta_kills
            ),
            (2, 1, 0, 0)
        );
        assert_eq!(p.largest_multi_kill, 3);
        assert_eq!(p.largest_killing_spree, Some(13));
        assert!(p.first_blood && p.first_tower && !p.first_blood_assist);
        assert_eq!(p.primary_style, 8100);
        assert_eq!(p.perks, [8112, 8126, 8138, 8135, 8226, 8210]);
        assert_eq!(p.stat_shards, [5008, 5008, 5002]);
    }

    #[test]
    fn reads_casts_pings_and_the_other_figures_when_present() {
        let mut m = full();
        let p = &mut m["info"]["participants"][5];
        for (k, v) in [
            ("spell1Casts", 90),
            ("spell2Casts", 40),
            ("spell3Casts", 60),
            ("spell4Casts", 8),
            ("summoner1Casts", 4),
            ("summoner2Casts", 3),
            ("enemyMissingPings", 7),
            ("onMyWayPings", 5),
            ("largestKillingSpree", 13),
            ("killingSprees", 2),
            ("physicalDamageDealtToChampions", 1_000),
            ("magicDamageDealtToChampions", 20_000),
            ("trueDamageDealtToChampions", 500),
            ("totalTimeSpentDead", 95),
            ("goldSpent", 11_000),
        ] {
            p[k] = json!(v);
        }
        let s = parse_match(&m).unwrap();
        let x = s.participant("puuid-5").unwrap().extras.as_ref().unwrap();
        assert_eq!(x.spell_casts, [90, 40, 60, 8]);
        assert_eq!(x.summoner_casts, [4, 3]);
        assert_eq!((x.pings[2], x.pings[3]), (7, 5));
        assert_eq!((x.largest_killing_spree, x.killing_sprees), (13, 2));
        assert_eq!(
            (x.magic_damage, x.time_dead_s, x.gold_spent),
            (20_000, 95, 11_000)
        );
        // A body without spell casts says nothing about these figures.
        let old = parse_match(&full()).unwrap();
        assert_eq!(old.participant("puuid-5").unwrap().extras, None);
    }

    #[test]
    fn body_without_extended_fields_gives_zeros() {
        let s = parse_match(&full()).unwrap();
        let p = s.participant("puuid-5").unwrap();
        assert_eq!((p.vision_score, p.damage_taken, p.dragons), (0, 0, 0));
        assert!(!p.first_blood);
        assert_eq!(p.stat_shards, [5008, 5008, 5011]);
    }

    #[test]
    fn missing_stat_perks_give_no_shards_and_heals_saturate() {
        let mut m = full();
        let p = &mut m["info"]["participants"][5];
        p["perks"] = json!({});
        p["totalHealsOnTeammates"] = json!(u32::MAX);
        p["totalDamageShieldedOnTeammates"] = json!(5);
        let s = parse_match(&m).unwrap();
        let p = s.participant("puuid-5").unwrap();
        assert!(p.stat_shards.is_empty());
        assert_eq!(p.heals_on_allies, u32::MAX);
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
