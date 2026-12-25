//! Réglages de l'app.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{AccountOrigin, AccountsState, Bracket, Language, LinkedAccount, RiotId, Role};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum FlashKey {
    D,
    F,
}

/// Que faire quand une nouvelle version existe.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum UpdateMode {
    /// Télécharger en arrière-plan et installer à la fermeture ou au lancement.
    #[default]
    Auto,
    /// Prévenir, et n'installer que sur un clic.
    Ask,
}

// Debug is written by hand (below): the access key never reaches logs.
#[derive(Serialize, Deserialize, Clone, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Settings {
    pub server_url: String,
    pub access_key: String,
    pub auto_import: bool,
    pub flash_key: FlashKey,
    pub launch_at_startup: bool,
    /// « Rang des stats » : `None` = Auto (palier solo/duo du joueur).
    /// Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub stats_bracket: Option<Bracket>,
    /// « Mon Riot ID » (`Nom#TAG`), utilisé quand le client League est fermé.
    /// Vide = non renseigné. Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub my_riot_id: String,
    /// Import the rune page. Absent des réglages écrits avant cette option (= oui).
    #[serde(default = "default_true")]
    pub import_runes: bool,
    /// Import the summoner spells. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub import_spells: bool,
    /// Import the item set. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub import_items: bool,
    /// Notifications « Partie trouvée » et « Import fait » quand la fenêtre
    /// est cachée. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub notifications: bool,
    /// Choix une par une, sous l'interrupteur `notifications`. Absents des
    /// réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub notify_ready_check: bool,
    #[serde(default = "default_true")]
    pub notify_import_done: bool,
    #[serde(default = "default_true")]
    pub notify_import_failed: bool,
    /// Coin haut gauche de l'overlay, en pixels logiques ; absent : bord droit.
    /// Modifié par le mode déplacement, jamais par l'écran Réglages.
    #[serde(default)]
    pub overlay_position: Option<OverlayPosition>,
    /// Taille de l'overlay en % (0 = 100 %).
    #[serde(default)]
    pub overlay_scale: u32,
    /// Comptes liés (locaux). Absent des réglages anciens : voir
    /// [`Settings::migrate_accounts`]. Modifiés par les commandes de comptes,
    /// jamais par l'écran Réglages.
    #[serde(default)]
    pub accounts: Vec<LinkedAccount>,
    /// Compte actif (un des `accounts`), `None` si aucun.
    #[serde(default)]
    pub active_account: Option<RiotId>,
    /// Fermer la fenêtre la cache dans la zone de notification au lieu de
    /// quitter. Absent des réglages anciens (= oui, comme avant).
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    /// Mises à jour. Absent des réglages anciens (= automatique).
    #[serde(default)]
    pub update_mode: UpdateMode,
    /// Onglet affiché à l'ouverture (identifiant du menu).
    #[serde(default = "default_start_tab")]
    pub start_tab: String,
    /// Langue de l'application. Absent des réglages anciens (= français).
    #[serde(default)]
    pub language: Language,
    /// Overlay en jeu (objets et contres). Désactivé par défaut.
    #[serde(default)]
    pub overlay_enabled: bool,
    /// Runes, sorts et ordre des sorts dans le panneau de l'overlay, en plus
    /// des objets. Désactivé par défaut.
    #[serde(default)]
    pub overlay_details: bool,
    /// Fond de l'overlay opaque ; translucide sinon.
    #[serde(default)]
    pub overlay_solid: bool,
    /// Opacité du fond translucide, en % (0 = 72).
    #[serde(default)]
    pub overlay_opacity: u32,
    /// Région des données demandées au serveur (EUW par défaut).
    #[serde(default)]
    pub region: crate::Region,
    /// Enregistrement des parties, sur ce PC. Désactivé par défaut.
    #[serde(default)]
    pub recording_enabled: bool,
    /// Ne garder que des clips : la partie n'est pas conservée en entier.
    #[serde(default)]
    pub recording_clips_only: bool,
    /// Durée d'un clip en minutes (1 à 5, 0 = 2).
    #[serde(default)]
    pub recording_clip_minutes: u32,
    /// Préréglage de qualité : 0 conseillé, 1 léger, 2 fluide, 3 élevé.
    #[serde(default)]
    pub recording_quality: u32,
    /// Place maximale des enregistrements, en Go (0 = 20).
    #[serde(default)]
    pub recording_max_gb: u32,
    /// Réglage de l'indicateur de compétence sur la barre de sorts : décalage
    /// en pixels et taille en % (0 = 100 %), selon la résolution et le HUD.
    #[serde(default)]
    pub overlay_skill_x: i32,
    #[serde(default)]
    pub overlay_skill_y: i32,
    #[serde(default)]
    pub overlay_skill_scale: u32,
    /// Animations de l'interface : oui = suivre Windows, non = désactivées.
    /// Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub animations: bool,
    /// Envoi automatique des erreurs au serveur HPL, données sensibles
    /// masquées. Sur demande seulement : absent (= non). L'ancienne clé
    /// `sendErrors`, écrite à « oui » par défaut, n'est plus lue.
    #[serde(default)]
    pub send_errors_opt_in: bool,
    /// Champions que le joueur prépare, par rôle. Gardés sur ce PC : ils ne
    /// partent jamais au serveur.
    #[serde(default)]
    pub champion_pool: ChampionPool,
    /// Champions toujours proposés quand c'est au joueur de bannir. Sans zéro ni
    /// doublon, [`POOL_MAX`] au plus ; gardés sur ce PC.
    #[serde(default)]
    pub ban_list: BanList,
    /// La fenêtre de HPL passe devant quand la sélection commence.
    #[serde(default)]
    pub focus_on_select: bool,
    /// League revient devant quand un pick ou un ban du joueur est fait.
    #[serde(default)]
    pub focus_back_to_league: bool,
    /// Ne pas montrer les champions des autres tant qu'ils sont seulement
    /// survolés.
    #[serde(default)]
    pub hide_hovers: bool,
    /// Build joué contre l'adversaire de voie dès qu'il est verrouillé.
    #[serde(default)]
    pub always_matchup: bool,
    /// Pool « tous les rôles » : sert au rôle dont le pool est vide.
    #[serde(default)]
    pub pool_any: BanList,
    /// Accélération matérielle de la fenêtre ; lue au démarrage seulement.
    /// Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub hardware_acceleration: bool,
    /// Premier lancement guidé terminé ou passé. Absent d'un fichier déjà
    /// écrit (= oui) : seule une installation neuve le voit.
    #[serde(default = "default_true")]
    pub onboarding_done: bool,
}

/// Une des notifications du système.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotificationKind {
    ReadyCheck,
    ImportDone,
    ImportFailed,
}

impl Settings {
    /// Cette notification est-elle voulue ?
    pub fn notifies(&self, kind: NotificationKind) -> bool {
        self.notifications
            && match kind {
                NotificationKind::ReadyCheck => self.notify_ready_check,
                NotificationKind::ImportDone => self.notify_import_done,
                NotificationKind::ImportFailed => self.notify_import_failed,
            }
    }
}

/// Position de l'overlay, en pixels logiques.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayPosition {
    pub x: i32,
    pub y: i32,
}

/// Champions gardés au plus par rôle.
pub const POOL_MAX: usize = 10;

/// Un pool de champions par rôle. Vide = les champions récents font foi.
/// Relu sans zéro ni doublon, [`POOL_MAX`] au plus par rôle.
#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionPool {
    pub top: Vec<u32>,
    pub jungle: Vec<u32>,
    pub mid: Vec<u32>,
    pub adc: Vec<u32>,
    pub support: Vec<u32>,
}

/// Écrit à la main pour que le nettoyage vaille pour le fichier relu comme
/// pour ce que l'écran envoie.
impl<'de> Deserialize<'de> for ChampionPool {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Raw {
            top: Vec<u32>,
            jungle: Vec<u32>,
            mid: Vec<u32>,
            adc: Vec<u32>,
            support: Vec<u32>,
        }
        let raw = Raw::deserialize(d)?;
        Ok(ChampionPool {
            top: pool_ids(raw.top),
            jungle: pool_ids(raw.jungle),
            mid: pool_ids(raw.mid),
            adc: pool_ids(raw.adc),
            support: pool_ids(raw.support),
        })
    }
}

/// Sans zéro ni doublon, [`POOL_MAX`] au plus, dans l'ordre reçu.
fn pool_ids(ids: Vec<u32>) -> Vec<u32> {
    let mut kept = Vec::new();
    for id in ids {
        if id != 0 && kept.len() < POOL_MAX && !kept.contains(&id) {
            kept.push(id);
        }
    }
    kept
}

/// Liste de bans, nettoyée à la lecture comme un pool.
#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct BanList(pub Vec<u32>);

impl<'de> Deserialize<'de> for BanList {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Vec::<u32>::deserialize(d).map(|ids| BanList(pool_ids(ids)))
    }
}

impl ChampionPool {
    /// Le même pool, `any` tenant lieu des rôles laissés vides.
    pub fn or_any(&self, any: &[u32]) -> ChampionPool {
        let fill = |mine: &Vec<u32>| {
            if mine.is_empty() {
                any.to_vec()
            } else {
                mine.clone()
            }
        };
        ChampionPool {
            top: fill(&self.top),
            jungle: fill(&self.jungle),
            mid: fill(&self.mid),
            adc: fill(&self.adc),
            support: fill(&self.support),
        }
    }

    pub fn of(&self, role: Role) -> &[u32] {
        match role {
            Role::Top => &self.top,
            Role::Jungle => &self.jungle,
            Role::Mid => &self.mid,
            Role::Adc => &self.adc,
            Role::Support => &self.support,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_start_tab() -> String {
    "home".to_string()
}

/// Which parts of a build an import writes (see `Settings::import_parts`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImportParts {
    pub runes: bool,
    pub spells: bool,
    pub items: bool,
    /// Langue des blocs d'objets et des messages d'échec.
    pub language: Language,
}

impl ImportParts {
    pub const ALL: ImportParts = ImportParts {
        runes: true,
        spells: true,
        items: true,
        language: Language::Fr,
    };
}

impl Settings {
    pub fn import_parts(&self) -> ImportParts {
        ImportParts {
            language: self.language,
            runes: self.import_runes,
            spells: self.import_spells,
            items: self.import_items,
        }
    }
}

impl Settings {
    /// Anciens réglages : `my_riot_id` seul devient un premier compte actif.
    /// Sans effet s'il y a déjà des comptes ou si `my_riot_id` est vide ou invalide.
    pub fn migrate_accounts(&mut self) {
        if !self.accounts.is_empty() {
            return;
        }
        if let Some(riot_id) = RiotId::parse(&self.my_riot_id) {
            self.accounts.push(LinkedAccount {
                riot_id: riot_id.clone(),
                puuid: String::new(),
                region: String::new(),
                profile_icon_id: 0,
                summoner_level: 0,
                last_used_ms: 0,
                origin: AccountOrigin::Manual,
            });
            self.active_account = Some(riot_id);
        }
    }

    pub fn accounts_state(&self) -> AccountsState {
        AccountsState {
            accounts: self.accounts.clone(),
            active: self.active_account.clone(),
        }
    }

    /// Ajoute ou met à jour un compte (même Riot ID, casse ignorée, ou même
    /// puuid connu) ; une mise à jour garde l'origine déjà enregistrée. Un
    /// compte nouvellement ajouté devient actif ; un compte déjà connu ne
    /// change pas le compte actif. Renvoie `true` si le compte est nouveau.
    pub fn link_account(&mut self, account: LinkedAccount) -> bool {
        let known = self.accounts.iter_mut().find(|a| {
            a.riot_id.same_as(&account.riot_id)
                || (!account.puuid.is_empty() && a.puuid == account.puuid)
        });
        match known {
            Some(a) => {
                // Riot ID renamed since the last link: keep the active slot on it.
                let was_active = self
                    .active_account
                    .as_ref()
                    .is_some_and(|active| active.same_as(&a.riot_id));
                let origin = a.origin;
                *a = LinkedAccount { origin, ..account };
                if was_active {
                    self.active_account = Some(a.riot_id.clone());
                }
                false
            }
            None => {
                self.active_account = Some(account.riot_id.clone());
                self.accounts.push(account);
                true
            }
        }
    }

    /// Change le compte actif. `false` si ce compte n'est pas lié.
    pub fn set_active_account(&mut self, riot_id: &RiotId, now_ms: u64) -> bool {
        match self
            .accounts
            .iter_mut()
            .find(|a| a.riot_id.same_as(riot_id))
        {
            Some(a) => {
                a.last_used_ms = now_ms;
                self.active_account = Some(a.riot_id.clone());
                true
            }
            None => false,
        }
    }

    /// Retire un compte. Si c'était l'actif, le plus récemment utilisé des
    /// restants le devient (aucun s'il n'en reste pas). `false` si inconnu.
    pub fn remove_account(&mut self, riot_id: &RiotId) -> bool {
        let before = self.accounts.len();
        self.accounts.retain(|a| !a.riot_id.same_as(riot_id));
        if self.accounts.len() == before {
            return false;
        }
        // The legacy setting must not bring the account back (`migrate_accounts`).
        if self.accounts.is_empty()
            || RiotId::parse(&self.my_riot_id).is_some_and(|m| m.same_as(riot_id))
        {
            self.my_riot_id.clear();
        }
        let active_gone = self
            .active_account
            .as_ref()
            .is_none_or(|a| a.same_as(riot_id));
        if active_gone {
            self.active_account = self
                .accounts
                .iter()
                .max_by_key(|a| a.last_used_ms)
                .map(|a| a.riot_id.clone());
        }
        true
    }

    pub fn active_account_entry(&self) -> Option<&LinkedAccount> {
        let active = self.active_account.as_ref()?;
        self.accounts.iter().find(|a| a.riot_id.same_as(active))
    }
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let key = if self.access_key.is_empty() {
            ""
        } else {
            "***"
        };
        f.debug_struct("Settings")
            .field("server_url", &self.server_url)
            .field("access_key", &key)
            .field("auto_import", &self.auto_import)
            .field("flash_key", &self.flash_key)
            .field("launch_at_startup", &self.launch_at_startup)
            .field("stats_bracket", &self.stats_bracket)
            .field("my_riot_id", &self.my_riot_id)
            .field("import_runes", &self.import_runes)
            .field("import_spells", &self.import_spells)
            .field("import_items", &self.import_items)
            .field("notifications", &self.notifications)
            .field("accounts", &self.accounts.len())
            .field("active_account", &self.active_account)
            .field("champion_pool", &self.champion_pool)
            .field("ban_list", &self.ban_list)
            .field("focus_on_select", &self.focus_on_select)
            .field("focus_back_to_league", &self.focus_back_to_league)
            .field("hide_hovers", &self.hide_hovers)
            .field("always_matchup", &self.always_matchup)
            .field("pool_any", &self.pool_any)
            .field("overlay_details", &self.overlay_details)
            .field("overlay_solid", &self.overlay_solid)
            .field("overlay_opacity", &self.overlay_opacity)
            .field("recording_clips_only", &self.recording_clips_only)
            .field("recording_clip_minutes", &self.recording_clip_minutes)
            .field("recording_quality", &self.recording_quality)
            .field("hardware_acceleration", &self.hardware_acceleration)
            .finish()
    }
}

/// Adresse du serveur HPL à l'installation : publique, seule la clé protège
/// l'accès (elle n'est jamais intégrée à l'application).
pub const DEFAULT_SERVER_URL: &str = "https://hpl.tailba84cd.ts.net";
/// Adresses qu'une ancienne installation peut avoir gardées sans les choisir,
/// ou qui obligeaient à installer Tailscale.
const FORMER_SERVER_URLS: [&str; 2] = ["http://localhost:8787", "http://100.84.101.115:8787"];

impl Settings {
    /// Remplace une ancienne adresse par l'adresse publique ; toute autre
    /// adresse saisie est conservée.
    pub fn migrate_server_url(&mut self) {
        if FORMER_SERVER_URLS.contains(&self.server_url.as_str()) {
            self.server_url = DEFAULT_SERVER_URL.to_string();
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            server_url: DEFAULT_SERVER_URL.to_string(),
            access_key: String::new(),
            auto_import: false,
            flash_key: FlashKey::F,
            launch_at_startup: true,
            stats_bracket: None,
            my_riot_id: String::new(),
            import_runes: true,
            import_spells: true,
            import_items: true,
            notifications: true,
            notify_ready_check: true,
            notify_import_done: true,
            notify_import_failed: true,
            overlay_position: None,
            overlay_scale: 0,
            accounts: Vec::new(),
            active_account: None,
            close_to_tray: true,
            update_mode: UpdateMode::Auto,
            start_tab: default_start_tab(),
            language: Language::Fr,
            overlay_enabled: false,
            region: crate::Region::Euw,
            recording_enabled: false,
            recording_max_gb: 0,
            overlay_skill_x: 0,
            overlay_skill_y: 0,
            overlay_skill_scale: 0,
            animations: true,
            send_errors_opt_in: false,
            champion_pool: ChampionPool::default(),
            ban_list: BanList::default(),
            focus_on_select: false,
            focus_back_to_league: false,
            hide_hovers: false,
            always_matchup: false,
            pool_any: BanList::default(),
            overlay_details: false,
            overlay_solid: false,
            overlay_opacity: 0,
            recording_clips_only: false,
            recording_clip_minutes: 0,
            recording_quality: 0,
            hardware_acceleration: true,
            onboarding_done: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::API_KEY_HEADER;

    #[test]
    fn closing_goes_to_the_tray_and_the_app_opens_on_the_dashboard_by_default() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":false,
            "flashKey":"D","launchAtStartup":false}"#;
        for s in [
            serde_json::from_str::<Settings>(old).unwrap(),
            Settings::default(),
        ] {
            assert!(s.close_to_tray);
            assert_eq!(s.start_tab, "home");
        }
    }

    #[test]
    fn settings_without_stats_bracket_still_load() {
        // A settings.json written before the « Rang des stats » option.
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":false,
            "flashKey":"D","launchAtStartup":false}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.stats_bracket, None, "Auto by default");
        assert_eq!(s.my_riot_id, "", "no Riot ID by default");
        assert_eq!(s.server_url, "http://nas:8787");
        assert!(!s.auto_import);
        let j = serde_json::to_string(&Settings {
            stats_bracket: Some(Bracket::Gold),
            ..Settings::default()
        })
        .unwrap();
        assert!(j.contains("\"statsBracket\":\"GOLD\""), "{j}");
    }

    #[test]
    fn old_settings_import_everything_and_parts_round_trip() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.import_parts(), ImportParts::ALL);
        let off = Settings {
            import_items: false,
            ..s
        };
        let j = serde_json::to_string(&off).unwrap();
        assert!(j.contains("\"importItems\":false"), "{j}");
        let back: Settings = serde_json::from_str(&j).unwrap();
        assert_eq!(
            back.import_parts(),
            ImportParts {
                runes: true,
                spells: true,
                items: false,
                language: Language::Fr,
            }
        );
    }

    #[test]
    fn each_notification_can_be_turned_off_under_the_main_switch() {
        use NotificationKind::*;
        let old: Settings = serde_json::from_str(
            r#"{"serverUrl":"","accessKey":"","autoImport":true,"flashKey":"F","launchAtStartup":true}"#,
        )
        .unwrap();
        assert!([ReadyCheck, ImportDone, ImportFailed]
            .iter()
            .all(|k| old.notifies(*k)));
        assert_eq!((old.overlay_position, old.overlay_scale), (None, 0));
        for (off, kind) in [(0, ReadyCheck), (1, ImportDone), (2, ImportFailed)] {
            let mut s = Settings::default();
            *[
                &mut s.notify_ready_check,
                &mut s.notify_import_done,
                &mut s.notify_import_failed,
            ][off] = false;
            for k in [ReadyCheck, ImportDone, ImportFailed] {
                assert_eq!(s.notifies(k), k != kind, "{off} {k:?}");
            }
        }
        let off = Settings {
            notifications: false,
            ..Settings::default()
        };
        assert!(!off.notifies(ReadyCheck));
    }

    #[test]
    fn old_settings_keep_notifications_on() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert!(s.notifications);
        assert!(Settings::default().notifications);
    }

    #[test]
    fn old_settings_have_an_empty_pool_and_hardware_acceleration() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.champion_pool, ChampionPool::default());
        assert!(s.hardware_acceleration);
        assert_eq!(s.access_key, "k", "nothing else is lost");
    }

    #[test]
    fn a_pool_has_no_zero_no_duplicate_and_a_bounded_size() {
        let pool: ChampionPool =
            serde_json::from_str(r#"{"mid":[103,0,103,1],"top":[1,2,3,4,5,6,7,8,9,10,11,12]}"#)
                .unwrap();
        assert_eq!(pool.of(Role::Mid), [103, 1], "order kept");
        assert_eq!(pool.of(Role::Top).len(), POOL_MAX);
        assert!(pool.of(Role::Adc).is_empty());
    }

    #[test]
    fn the_ban_list_is_empty_in_old_settings_and_cleaned_like_a_pool() {
        let old = r#""serverUrl":"u","accessKey":"k","autoImport":true,"flashKey":"F","launchAtStartup":true"#;
        let s: Settings = serde_json::from_str(&format!("{{{old}}}")).unwrap();
        assert!(s.ban_list.0.is_empty());
        let s: Settings = serde_json::from_str(&format!(
            r#"{{{old},"banList":[157,0,157,238,1,2,3,4,5,6,7,8,9,10]}}"#
        ))
        .unwrap();
        assert_eq!(
            s.ban_list.0,
            [157, 238, 1, 2, 3, 4, 5, 6, 7, 8],
            "order kept"
        );
    }

    #[test]
    fn the_old_error_reports_default_is_dropped_once_then_the_choice_is_kept() {
        let old = r#"{"serverUrl":"u","accessKey":"k","autoImport":true,"flashKey":"F",
            "launchAtStartup":true,"sendErrors":true}"#;
        let mut s: Settings = serde_json::from_str(old).unwrap();
        assert!(!s.send_errors_opt_in);
        s.send_errors_opt_in = true;
        let saved = serde_json::to_string(&s).unwrap();
        assert!(saved.contains("\"sendErrorsOptIn\":true") && !saved.contains("\"sendErrors\":"));
        assert!(
            serde_json::from_str::<Settings>(&saved)
                .unwrap()
                .send_errors_opt_in
        );
    }

    #[test]
    fn a_file_with_removed_options_still_loads() {
        let old = r#"{"serverUrl":"u","accessKey":"k","autoImport":true,"flashKey":"F",
            "launchAtStartup":true,"overlayEnabled":true,"overlayGoldEnabled":true,
            "loadingScreenEnabled":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert!(s.overlay_enabled && s.auto_import);
    }

    fn account(name: &str, origin: AccountOrigin, used: u64) -> LinkedAccount {
        LinkedAccount {
            riot_id: RiotId::parse(&format!("{name}#EUW")).unwrap(),
            puuid: format!("puuid-{name}"),
            region: String::new(),
            profile_icon_id: 1,
            summoner_level: 30,
            last_used_ms: used,
            origin,
        }
    }

    #[test]
    fn old_my_riot_id_migrates_to_one_active_account() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true,"myRiotId":"Le Héros#EUW"}"#;
        let mut s: Settings = serde_json::from_str(old).unwrap();
        assert!(s.accounts.is_empty() && s.active_account.is_none());
        s.migrate_accounts();
        assert_eq!(s.accounts.len(), 1);
        assert_eq!(s.accounts[0].origin, AccountOrigin::Manual);
        assert_eq!(s.active_account, Some(s.accounts[0].riot_id.clone()));
        // Idempotent.
        s.migrate_accounts();
        assert_eq!(s.accounts.len(), 1);
        // Nothing to migrate: stays empty.
        let mut none = Settings {
            my_riot_id: "pas un riot id".into(),
            ..Settings::default()
        };
        none.migrate_accounts();
        assert!(none.accounts.is_empty() && none.active_account.is_none());
    }

    #[test]
    fn unknown_client_account_is_linked_once() {
        let mut s = Settings::default();
        assert!(s.link_account(account("Alpha", AccountOrigin::Client, 1)));
        assert_eq!(s.active_account, Some(s.accounts[0].riot_id.clone()));
        // Same account again (other casing, new level): updated, not duplicated.
        let mut again = account("alpha", AccountOrigin::Client, 5);
        again.summoner_level = 31;
        assert!(!s.link_account(again));
        assert_eq!(s.accounts.len(), 1);
        assert_eq!(s.accounts[0].summoner_level, 31);
    }

    #[test]
    fn known_account_does_not_steal_the_active_slot() {
        let mut s = Settings::default();
        s.link_account(account("Alpha", AccountOrigin::Client, 1));
        s.link_account(account("Bravo", AccountOrigin::Manual, 2));
        assert_eq!(s.active_account.as_ref().unwrap().game_name, "Bravo");
        // The client is still open on Alpha: refreshing it keeps Bravo active
        // and keeps Alpha's original origin.
        assert!(!s.link_account(account("Alpha", AccountOrigin::Manual, 9)));
        assert_eq!(s.active_account.as_ref().unwrap().game_name, "Bravo");
        assert_eq!(s.accounts[0].origin, AccountOrigin::Client);
    }

    #[test]
    fn removing_the_active_account_falls_back_to_the_latest_used() {
        let mut s = Settings::default();
        s.link_account(account("Alpha", AccountOrigin::Client, 10));
        s.link_account(account("Bravo", AccountOrigin::Manual, 30));
        s.link_account(account("Charlie", AccountOrigin::Manual, 20));
        let charlie = RiotId::parse("Charlie#EUW").unwrap();
        assert!(s.set_active_account(&charlie, 99));
        assert!(s.remove_account(&charlie));
        assert_eq!(s.active_account.as_ref().unwrap().game_name, "Bravo");
        assert!(!s.remove_account(&charlie), "already gone");
        assert!(!s.set_active_account(&charlie, 100));
        // Removing a non-active account keeps the active one.
        assert!(s.remove_account(&RiotId::parse("Alpha#EUW").unwrap()));
        assert_eq!(s.active_account.as_ref().unwrap().game_name, "Bravo");
        assert!(s.remove_account(&RiotId::parse("Bravo#EUW").unwrap()));
        assert_eq!(s.active_account, None);
        assert_eq!(s.active_account_entry(), None);
    }

    #[test]
    fn removed_migrated_account_stays_removed() {
        let mut s = Settings {
            my_riot_id: "Le Héros#EUW".into(),
            ..Settings::default()
        };
        s.migrate_accounts();
        assert!(s.remove_account(&RiotId::parse("Le Héros#EUW").unwrap()));
        // Settings are reloaded (and migrated) at every start and save.
        let json = serde_json::to_string(&s).unwrap();
        let mut back: Settings = serde_json::from_str(&json).unwrap();
        back.migrate_accounts();
        assert!(back.accounts.is_empty() && back.active_account.is_none());
        assert_eq!(back.my_riot_id, "");
    }

    #[test]
    fn renamed_active_account_stays_active() {
        let mut s = Settings::default();
        s.link_account(account("Alpha", AccountOrigin::Client, 1));
        // Same puuid, new Riot ID.
        let mut renamed = account("Alpha", AccountOrigin::Client, 2);
        renamed.riot_id = RiotId::parse("Nouveau#EUW").unwrap();
        assert!(!s.link_account(renamed));
        assert_eq!(s.accounts.len(), 1);
        assert_eq!(s.active_account, Some(s.accounts[0].riot_id.clone()));
        assert_eq!(s.active_account.as_ref().unwrap().game_name, "Nouveau");
    }

    #[test]
    fn settings_debug_never_shows_access_key() {
        let s = Settings {
            access_key: "tres-secret".into(),
            ..Settings::default()
        };
        let dbg = format!("{s:?}");
        assert!(!dbg.contains("tres-secret"), "{dbg}");
        assert!(dbg.contains("server_url"), "{dbg}");
    }

    #[test]
    fn former_server_addresses_move_to_the_public_one() {
        for old in ["http://localhost:8787", "http://100.84.101.115:8787"] {
            let mut s = Settings {
                server_url: old.into(),
                ..Settings::default()
            };
            s.migrate_server_url();
            assert_eq!(s.server_url, DEFAULT_SERVER_URL);
        }
        let mut s = Settings {
            server_url: "http://nas:8787".into(),
            ..Settings::default()
        };
        s.migrate_server_url();
        assert_eq!(s.server_url, "http://nas:8787");
    }

    #[test]
    fn settings_default() {
        let d = Settings::default();
        assert_eq!(d.server_url, DEFAULT_SERVER_URL);
        assert_eq!(d.access_key, "");
        assert!(
            !d.auto_import && !d.send_errors_opt_in,
            "sur demande seulement"
        );
        assert!(d.launch_at_startup);
        assert_eq!(d.flash_key, FlashKey::F);
        assert_eq!(d.stats_bracket, None);
        assert_eq!(API_KEY_HEADER, "x-hpl-key");
    }
}

#[cfg(test)]
mod select_tests {
    use super::*;

    #[test]
    fn champ_select_settings_are_off_for_an_old_file() {
        let old = r#"{"serverUrl":"","accessKey":"","autoImport":true,"flashKey":"D","launchAtStartup":false}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert!(!s.focus_on_select && !s.focus_back_to_league);
        assert!(!s.hide_hovers && !s.always_matchup);
        assert!(s.pool_any.0.is_empty());
    }

    #[test]
    fn the_any_role_pool_serves_the_roles_left_empty() {
        let pool = ChampionPool {
            mid: vec![103],
            ..ChampionPool::default()
        };
        let filled = pool.or_any(&[1, 2]);
        assert_eq!(filled.mid, [103]);
        assert_eq!((filled.top, filled.support), (vec![1, 2], vec![1, 2]));
        assert_eq!(pool.or_any(&[]), pool);
    }
}

#[cfg(test)]
mod onboarding_tests {
    use super::*;

    #[test]
    fn only_a_fresh_install_gets_the_first_launch_guide() {
        assert!(!Settings::default().onboarding_done);
        // A file written before the guide belongs to someone already set up.
        let old = r#"{"serverUrl":"","accessKey":"","autoImport":true,"flashKey":"D","launchAtStartup":false}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert!(s.onboarding_done);
        // A fresh file saved before the guide was finished still asks for it.
        let json = serde_json::to_string(&Settings::default()).unwrap();
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert!(!back.onboarding_done);
    }
}
