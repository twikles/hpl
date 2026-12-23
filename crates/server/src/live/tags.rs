//! Étiquettes des joueurs de la partie en cours (`GET /v1/live/{puuid}/tags`).
//!
//! Elles ne portent que sur des parties stockées : les [`HISTORY`] dernières
//! classées solo/duo des 30 derniers jours d'un joueur, sans trou (on s'arrête
//! à la première partie inconnue, sinon une série serait inventée). La requête
//! répond avec ce qu'elle a ; ce qui manque est rempli en fond par
//! [`run_tag_fill`], à la priorité de fond et au plus [`CALLS`] appels Riot par
//! [`WINDOW`].

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hpl_shared::{
    LiveParticipant, LivePlayerTags, LiveTag, LiveTags, MatchSummary, MetPlayer, Role, TagKind,
};
use tokio::sync::Notify;
use tokio::time::{sleep_until, Instant};
use tokio_util::sync::CancellationToken;

use super::cache::BoundedTtl;
use super::loading::{list_key, now_s, DAY_S};
use super::players::{mastery_key, MAX_CACHED_PLAYERS};
use super::{LiveError, LiveService};
use crate::db::Repo;
use crate::player::met::met;
use crate::player::parse::parse_match;
use crate::riot::client::{LiveApi, PlayerApi, RiotError};

/// Parties regardées par joueur.
pub const HISTORY: usize = 20;
/// Parties de la forme récente.
pub const FORM: usize = 10;
/// Appels Riot du remplissage, par fenêtre.
pub const CALLS: usize = 30;
pub const WINDOW: Duration = Duration::from_secs(120);
/// Étiquettes montrées par joueur.
pub const SHOWN: usize = 3;
/// Minimum de parties d'une étiquette (« Touriste » à part).
pub const MIN_GAMES: u32 = 5;
/// « Touriste » : parties connues nécessaires pour l'affirmer.
pub const TOURIST_HISTORY: u32 = 15;
/// « Touriste » : parties au plus sur le champion.
pub const TOURIST_GAMES: u32 = 1;
/// « Touriste » : une maîtrise au-delà contredit l'étiquette.
pub const TOURIST_MASTERY: u64 = 30_000;
pub const STREAK: u32 = 4;
/// « Insomniaque » : plus que ce nombre de parties en 24 heures.
pub const NIGHT_GAMES: u32 = 8;
pub const FIRST_BLOOD_RATE: f32 = 0.40;
pub const KP_HIGH: f32 = 0.65;
pub const KP_LOW: f32 = 0.35;
pub const CS_PER_MIN: f32 = 8.0;
pub const VISION_PER_MIN: f32 = 0.5;
pub const VISION_PER_MIN_SUPPORT: f32 = 1.5;
pub const TURRETS: f32 = 1.5;
pub const LONG_S: u32 = 32 * 60;
pub const SHORT_S: u32 = 25 * 60;
pub const LENGTH_WINRATE: f32 = 0.70;
/// Parties stockées du joueur consulté regardées pour « déjà croisés ».
const MET_SCAN: usize = 5_000;
/// Joueurs en attente de remplissage (les plus anciens sortent).
const MAX_WANTED: usize = 40;
const DEAD_TTL: Duration = Duration::from_secs(6 * 3600);
const MONTH: i64 = 30;

fn tag(kind: TagKind, value: f32, games: u32) -> LiveTag {
    LiveTag { kind, value, games }
}

/// Une décimale.
fn tenth(v: f32) -> f32 {
    (v * 10.0).round() / 10.0
}

fn percent(part: u32, of: u32) -> f32 {
    (part as f32 * 100.0 / of as f32).round()
}

/// Moyenne d'une mesure, si au moins [`MIN_GAMES`] parties la donnent.
fn mean(values: impl Iterator<Item = f32>) -> Option<(f32, u32)> {
    let (sum, n) = values.fold((0.0, 0u32), |(s, n), v| (s + v, n + 1));
    (n >= MIN_GAMES).then(|| (sum / n as f32, n))
}

/// Les étiquettes tirées des parties d'un joueur, les plus récentes d'abord.
pub fn history_tags(
    puuid: &str,
    champion_id: u32,
    mastery_points: Option<u64>,
    history: &[MatchSummary],
    now_ms: i64,
) -> Vec<LiveTag> {
    let games: Vec<_> = history
        .iter()
        .filter(|m| !m.remake)
        .filter_map(|m| Some((m, m.participant(puuid)?)))
        .collect();
    let n = games.len() as u32;
    let mut out = Vec::new();
    if n < MIN_GAMES {
        return out;
    }

    let on_champion = games
        .iter()
        .filter(|(_, p)| p.champion_id == champion_id)
        .count() as u32;
    if on_champion >= MIN_GAMES && on_champion * 2 >= n {
        out.push(tag(TagKind::AtHome, on_champion as f32, n));
    }
    if n >= TOURIST_HISTORY
        && on_champion <= TOURIST_GAMES
        && mastery_points.is_some_and(|points| points < TOURIST_MASTERY)
    {
        out.push(tag(TagKind::Tourist, on_champion as f32, n));
    }

    let first = games[0].1.win;
    let streak = games.iter().take_while(|(_, p)| p.win == first).count() as u32;
    if streak >= STREAK {
        let kind = if first {
            TagKind::OnFire
        } else {
            TagKind::Tilt
        };
        out.push(tag(kind, streak as f32, n));
    }

    let day_ago = now_ms - DAY_S * 1000;
    let today = games
        .iter()
        .filter(|(m, _)| m.game_creation > day_ago)
        .count() as u32;
    if today > NIGHT_GAMES {
        out.push(tag(TagKind::Insomniac, today as f32, n));
    }

    let blood = games
        .iter()
        .filter(|(_, p)| p.first_blood || p.first_blood_assist)
        .count() as u32;
    if blood as f32 >= FIRST_BLOOD_RATE * n as f32 {
        out.push(tag(TagKind::FirstBlood, percent(blood, n), n));
    }

    let participation = mean(games.iter().filter_map(|(m, p)| {
        let team: u32 = m
            .participants
            .iter()
            .filter(|o| o.team_id == p.team_id)
            .map(|o| o.kills)
            .sum();
        (team > 0).then(|| (p.kills + p.assists) as f32 / team as f32)
    }));
    if let Some((kp, over)) = participation {
        if kp >= KP_HIGH {
            out.push(tag(TagKind::TeamPlayer, (kp * 100.0).round(), over));
        } else if kp <= KP_LOW {
            out.push(tag(TagKind::Loner, (kp * 100.0).round(), over));
        }
    }

    let minutes = |m: &MatchSummary| m.duration_s.max(1) as f32 / 60.0;
    let farm = mean(
        games
            .iter()
            .filter(|(_, p)| p.role.is_some_and(|r| r != Role::Support))
            .map(|(m, p)| p.cs as f32 / minutes(m)),
    );
    if let Some((cs, over)) = farm {
        if cs >= CS_PER_MIN {
            out.push(tag(TagKind::Reaper, tenth(cs), over));
        }
    }

    // Vision : seuil du rôle de chaque partie, sur les seuls corps détaillés
    // (un ancien corps dit 0 faute de l'avoir lu).
    let vision: Vec<(f32, f32)> = games
        .iter()
        .filter(|(_, p)| p.extras.is_some())
        .filter_map(|(m, p)| {
            let floor = match p.role? {
                Role::Support => VISION_PER_MIN_SUPPORT,
                _ => VISION_PER_MIN,
            };
            Some((p.vision_score as f32 / minutes(m), floor))
        })
        .collect();
    if let Some((ratio, over)) = mean(vision.iter().map(|(v, floor)| v / floor)) {
        if ratio < 1.0 {
            let average = vision.iter().map(|(v, _)| v).sum::<f32>() / over as f32;
            out.push(tag(TagKind::InTheDark, tenth(average), over));
        }
    }

    if let Some((turrets, over)) = mean(games.iter().map(|(_, p)| p.turrets_destroyed as f32)) {
        if turrets >= TURRETS {
            out.push(tag(TagKind::Demolisher, tenth(turrets), over));
        }
    }

    for (kind, fits) in [
        (TagKind::Marathoner, (|s| s >= LONG_S) as fn(u32) -> bool),
        (TagKind::Sprinter, |s| s <= SHORT_S),
    ] {
        let these = games.iter().filter(|(m, _)| fits(m.duration_s));
        if let Some((rate, over)) = mean(these.map(|(_, p)| f32::from(u8::from(p.win)))) {
            if rate >= LENGTH_WINRATE - f32::EPSILON {
                out.push(tag(kind, (rate * 100.0).round(), over));
            }
        }
    }
    out
}

/// Les étiquettes d'un joueur déjà croisé par le joueur consulté.
pub fn met_tags(met: &MetPlayer) -> Vec<LiveTag> {
    let mut out = Vec::new();
    if met.together >= MIN_GAMES && met.together_wins * 2 > met.together {
        out.push(tag(
            TagKind::OldFriend,
            met.together_wins as f32,
            met.together,
        ));
    }
    let faced = met.games - met.together;
    let lost = faced - (met.wins - met.together_wins);
    if faced >= MIN_GAMES && lost > 0 {
        out.push(tag(TagKind::Revenge, lost as f32, faced));
    }
    out
}

/// Les [`SHOWN`] plus marquantes : l'ordre de [`TagKind`].
pub fn strongest(mut tags: Vec<LiveTag>) -> Vec<LiveTag> {
    tags.sort_by_key(|t| t.kind as u8);
    tags.truncate(SHOWN);
    tags
}

/// Ce que la requête et le remplissage partagent.
pub(super) struct TagState {
    /// Identifiants classés des 30 derniers jours, partagés avec l'écran de
    /// chargement.
    lists: Arc<BoundedTtl<Vec<String>>>,
    /// Parties qu'on ne pourra pas stocker (disparue, illisible, joueur effacé).
    dead: BoundedTtl<()>,
    wanted: Mutex<VecDeque<String>>,
    notify: Notify,
}

impl TagState {
    pub(super) fn new(lists: Arc<BoundedTtl<Vec<String>>>) -> Self {
        Self {
            lists,
            dead: BoundedTtl::new(DEAD_TTL, MAX_CACHED_PLAYERS * 2),
            wanted: Mutex::default(),
            notify: Notify::new(),
        }
    }

    fn wanted(&self) -> std::sync::MutexGuard<'_, VecDeque<String>> {
        self.wanted.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn want(&self, puuid: &str) {
        let mut wanted = self.wanted();
        if !wanted.iter().any(|p| p == puuid) {
            if wanted.len() >= MAX_WANTED {
                wanted.pop_front();
            }
            wanted.push_back(puuid.to_string());
        }
        drop(wanted);
        self.notify.notify_one();
    }

    /// Les parties connues d'un joueur, sans trou, et la première à lire.
    /// `None` quand sa liste n'est pas encore demandée.
    fn known(
        &self,
        repo: &Repo,
        puuid: &str,
    ) -> crate::db::Result<Option<(Vec<MatchSummary>, Option<String>)>> {
        let Some(ids) = self.lists.get(&list_key(puuid, MONTH)) else {
            return Ok(None);
        };
        let mut games = Vec::new();
        for id in ids.iter().take(HISTORY) {
            match repo.match_summary(id)? {
                Some(m) => games.push(m),
                None => {
                    let next = self.dead.get(id).is_none().then(|| id.clone());
                    return Ok(Some((games, next)));
                }
            }
        }
        Ok(Some((games, None)))
    }
}

/// Le prochain appel du remplissage.
enum Next {
    List(String),
    /// La partie à lire, et le joueur pour qui on la lit.
    Game(String, String),
}

/// Listes d'abord, puis la partie manquante du joueur dont on sait le moins.
fn next_call(state: &TagState, repo: &Repo) -> crate::db::Result<Option<Next>> {
    let wanted: Vec<String> = state.wanted().iter().cloned().collect();
    let mut best: Option<(usize, String, String)> = None;
    for puuid in wanted {
        match state.known(repo, &puuid)? {
            None => return Ok(Some(Next::List(puuid))),
            Some((games, Some(id))) => {
                if best.as_ref().is_none_or(|(depth, ..)| games.len() < *depth) {
                    best = Some((games.len(), id, puuid));
                }
            }
            // Complet : plus rien à lui demander.
            Some((_, None)) => state.wanted().retain(|p| *p != puuid),
        }
    }
    Ok(best.map(|(_, id, puuid)| Next::Game(id, puuid)))
}

/// Le remplissage en fond.
pub struct TagFill {
    state: Arc<TagState>,
    repo: Arc<Repo>,
    calls: VecDeque<Instant>,
}

impl TagFill {
    async fn db<T: Send + 'static>(
        &self,
        f: impl FnOnce(&TagState, &Repo) -> crate::db::Result<T> + Send + 'static,
    ) -> Option<T> {
        let (state, repo) = (self.state.clone(), self.repo.clone());
        match tokio::task::spawn_blocking(move || f(&state, &repo)).await {
            Ok(Ok(v)) => Some(v),
            Ok(Err(e)) => {
                tracing::warn!("base, étiquettes : {}", crate::error_chain(&e));
                None
            }
            Err(e) => {
                tracing::warn!("base, étiquettes : {e}");
                None
            }
        }
    }

    /// Attend une place dans la fenêtre, puis la prend.
    async fn turn(&mut self) {
        if self.calls.len() >= CALLS {
            if let Some(oldest) = self.calls.pop_front() {
                sleep_until(oldest + WINDOW).await;
            }
        }
        self.calls.push_back(Instant::now());
    }

    /// Oublie les demandes en attente (la prochaine requête les refait).
    fn clear(&self) {
        self.state.wanted().clear();
    }

    /// Au plus un appel Riot ; `false` quand il n'y a plus rien à faire. Une
    /// erreur est un refus que l'appel suivant recevrait aussi.
    pub async fn step<R: LiveApi + PlayerApi>(&mut self, riot: &R) -> Result<bool, RiotError> {
        let Some(Some(next)) = self.db(next_call).await else {
            return Ok(false);
        };
        self.turn().await;
        let stops = |e: &RiotError| {
            matches!(
                e,
                RiotError::Http {
                    status: 401 | 403 | 429,
                    ..
                }
            )
        };
        match next {
            Next::List(puuid) => {
                let since = now_s() - MONTH * DAY_S;
                match riot.ranked_ids_since(&puuid, since).await {
                    Ok(ids) => self.state.lists.put(list_key(&puuid, MONTH), Arc::new(ids)),
                    Err(e) if stops(&e) => return Err(e),
                    Err(e) => {
                        tracing::debug!("parties d'un joueur : {}", crate::error_chain(&e));
                        self.state.wanted().retain(|p| *p != puuid);
                    }
                }
            }
            Next::Game(id, puuid) => {
                let summary = match riot.match_by_id(&id).await {
                    Ok(body) => parse_match(&body),
                    Err(e) if stops(&e) => return Err(e),
                    // Passagère (délai, 5xx) : la partie reste à lire, à la
                    // prochaine question.
                    Err(e)
                        if matches!(
                            e,
                            RiotError::Net(_) | RiotError::Http { status: 500.., .. }
                        ) =>
                    {
                        tracing::debug!("partie d'un joueur : {}", crate::error_chain(&e));
                        self.state.wanted().retain(|p| *p != puuid);
                        return Ok(true);
                    }
                    Err(e) => {
                        tracing::debug!("partie d'un joueur : {}", crate::error_chain(&e));
                        None
                    }
                };
                let stored = match summary.filter(|m| m.match_id == id) {
                    Some(m) => self
                        .db(move |_, repo| {
                            let players: Vec<&str> =
                                m.participants.iter().map(|p| p.puuid.as_str()).collect();
                            if repo.any_forgotten(&players)? {
                                return Ok(false);
                            }
                            repo.put_match_summary(&m)?;
                            Ok(true)
                        })
                        .await
                        .unwrap_or(false),
                    None => false,
                };
                if !stored {
                    self.state.dead.put(id, Arc::new(()));
                }
            }
        }
        Ok(true)
    }
}

/// Remplit les historiques demandés jusqu'à `cancel`. `riot` doit être à la
/// priorité de fond.
pub async fn run_tag_fill<R: LiveApi + PlayerApi>(
    riot: R,
    mut fill: TagFill,
    cancel: CancellationToken,
) {
    loop {
        let step = tokio::select! {
            _ = cancel.cancelled() => return,
            s = fill.step(&riot) => s,
        };
        match step {
            Ok(true) => continue,
            Ok(false) => {}
            Err(e) => {
                tracing::warn!("étiquettes : {}", crate::error_chain(&e));
                fill.clear();
            }
        }
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = fill.state.notify.notified() => {}
        }
    }
}

/// Un joueur à étiqueter.
struct Seat {
    puuid: String,
    champion_id: u32,
    mastery: Option<u64>,
}

/// Les étiquettes de chaque siège, et ceux dont l'historique reste à remplir.
fn tag_seats(
    state: &TagState,
    repo: &Repo,
    viewer: &str,
    seats: &[Seat],
    now_ms: i64,
) -> crate::db::Result<(Vec<LivePlayerTags>, Vec<String>)> {
    let (mine, _) = repo.summaries_of(viewer, MET_SCAN)?;
    let others: Vec<&str> = seats.iter().map(|s| s.puuid.as_str()).collect();
    let encounters = met(&mine, viewer, &others);
    let mut players = Vec::new();
    let mut missing = Vec::new();
    for seat in seats {
        let known = state.known(repo, &seat.puuid)?;
        if !matches!(known, Some((_, None))) {
            missing.push(seat.puuid.clone());
        }
        let history = known.map(|(games, _)| games).unwrap_or_default();
        let mut tags = history_tags(
            &seat.puuid,
            seat.champion_id,
            seat.mastery,
            &history,
            now_ms,
        );
        if let Some(found) = encounters.iter().find(|m| m.puuid == seat.puuid) {
            tags.extend(met_tags(found));
        }
        let results: Vec<bool> = history
            .iter()
            .filter(|m| !m.remake)
            .filter_map(|m| m.participant(&seat.puuid))
            .map(|p| p.win)
            .collect();
        players.push(LivePlayerTags {
            puuid: seat.puuid.clone(),
            tags: strongest(tags),
            form: results.iter().take(FORM).copied().collect(),
            wins: results.iter().filter(|w| **w).count() as u32,
            games: results.len() as u32,
        });
    }
    Ok((players, missing))
}

impl<R: LiveApi + PlayerApi> LiveService<R> {
    /// Le remplissage à lancer avec [`run_tag_fill`] ; `None` sans base.
    pub fn tag_fill(&self) -> Option<TagFill> {
        Some(TagFill {
            state: self.tags.clone(),
            repo: self.loading.repo.clone()?,
            calls: VecDeque::new(),
        })
    }

    /// Étiquettes de la partie en cours de `puuid`, sur la Faille seulement.
    /// Aucun appel Riot au-delà de celui de la partie.
    pub async fn tags(&self, puuid: &str) -> Result<LiveTags, LiveError> {
        let game = self.game(puuid).await?;
        let mut out = LiveTags {
            game_id: game.game_id,
            ..LiveTags::default()
        };
        // Partie personnalisée, ARAM, autres cartes : rien.
        if game.queue_id == 0 || game.map_id != 11 {
            return Ok(out);
        }
        let visible = |p: &&LiveParticipant| !p.bot && !p.puuid.is_empty() && p.riot_id.is_some();
        let mut seats = Vec::new();
        for p in game.participants.iter().filter(visible) {
            if !self.loading.forgotten(vec![p.puuid.clone()]).await {
                seats.push(Seat {
                    puuid: p.puuid.clone(),
                    champion_id: p.champion_id,
                    mastery: self
                        .details
                        .masteries
                        .get(&mastery_key(&p.puuid, p.champion_id))
                        .map(|m| m.points),
                });
            }
        }
        let (state, viewer) = (self.tags.clone(), puuid.to_string());
        let now_ms = now_s() * 1000;
        if let Some((players, missing)) = self
            .loading
            .db(move |repo| tag_seats(&state, repo, &viewer, &seats, now_ms))
            .await
        {
            out.partial = !missing.is_empty();
            for puuid in &missing {
                self.tags.want(puuid);
            }
            out.players = players;
        }
        Ok(out)
    }
}

#[cfg(test)]
#[path = "tags_tests.rs"]
mod tests;
