use std::collections::HashMap;
use std::str::FromStr;

use hpl_shared::DeviceGate;

/// One rate-limit window: at most `count` requests per `seconds`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limit {
    pub count: u32,
    pub seconds: u64,
}

/// What all the callers without a key may do together (`OPEN_ACCESS=true`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct AnonLimits {
    /// Requests per minute from one address (one /64 in IPv6).
    pub source_per_minute: u32,
    /// Requests per minute, all sources together.
    pub total_per_minute: u32,
    /// Riot calls per two minutes, all sources together.
    pub riot_per_2min: u32,
    /// Players newly added to the LP tracking per day, all sources together.
    pub new_tracked_per_day: u32,
    /// Players whose season import is newly asked for per day.
    pub new_seasons_per_day: u32,
    /// Season imports cancelled per day.
    pub cancels_per_day: u32,
}

#[derive(Clone)]
pub struct Config {
    pub riot_api_key: String,
    pub platform: String,
    pub regional: String,
    pub db_path: String,
    /// Korea, served beside the main region (`KR_ENABLED`, default true).
    pub kr_enabled: bool,
    /// Collection of Korean games (`KR_CRAWLER_ENABLED`, default true; never
    /// without `CRAWLER_ENABLED`).
    pub kr_crawler_enabled: bool,
    /// Its own database (`KR_DB_PATH`, default `-kr` beside `DB_PATH`).
    pub kr_db_path: String,
    pub port: u16,
    /// Collection of pro players' games (`PRO_BUILDS_ENABLED`, default true;
    /// never without the region's crawler).
    pub pro_builds_enabled: bool,
    /// Also try the accounts whose tag is guessed (`PRO_CANDIDATES`, off by
    /// default).
    pub pro_candidates: bool,
    pub access_keys: Vec<String>,
    pub min_games: u32,
    pub rate_limits: Vec<Limit>,
    /// `OPEN_ACCESS`: serve requests that carry no access key, within `anon`.
    pub open_access: bool,
    pub anon: AnonLimits,
    pub crawler_enabled: bool,
    pub max_pages_per_division: u32,
    pub match_lookback_days: u64,
    /// Days a stored match summary is kept (`SUMMARY_KEEP_DAYS`).
    pub summary_keep_days: u32,
    /// Patches of builds kept, the current one included (`KEEP_PATCHES`, at least 1).
    pub keep_patches: usize,
    /// Start of the season imported per player, epoch seconds UTC
    /// (`SEASON_START=YYYY-MM-DD`). Default 2026-01-08, the release of patch
    /// 26.1 that opened the 2026 season: update it when the next one starts.
    pub season_start_s: i64,
    /// Start of the season after it, announced in advance
    /// (`SEASON_START=2026-01-08,YYYY-MM-DD`): applied on that day.
    pub season_next_s: Option<i64>,
    /// Players whose season is followed at once (`SEASON_MAX_PLAYERS`, 0 = off).
    pub season_max_players: u32,
    /// Games kept per followed player, newest first (`SEASON_MAX_MATCHES`).
    pub season_max_games: u32,
    /// Part of the crawler's Riot calls spent on ARAM and Flex
    /// (`MODES_SHARE_PERCENT`, 0 = off, 20 at most).
    pub modes_share_percent: u32,
    /// Where the databases are backed up (`BACKUP_DIR`, default `backups`
    /// beside `DB_PATH`).
    pub backup_dir: String,
    /// Daily backups kept of each database (`BACKUP_KEEP`, 0 = none).
    pub backup_keep: usize,
    /// `DEVICE_GATE` : `off` (default), `observe` or `enforce`.
    pub device_gate: DeviceGate,
    /// Folder of the apps' problem reports (`REPORTS_DIR`, default `reports`
    /// beside `DB_PATH`; empty = none are kept).
    pub reports_dir: String,
}

impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("riot_api_key", &"***")
            .field("platform", &self.platform)
            .field("regional", &self.regional)
            .field("db_path", &self.db_path)
            .field("kr_enabled", &self.kr_enabled)
            .field("kr_crawler_enabled", &self.kr_crawler_enabled)
            .field("kr_db_path", &self.kr_db_path)
            .field("pro_builds_enabled", &self.pro_builds_enabled)
            .field("pro_candidates", &self.pro_candidates)
            .field("port", &self.port)
            .field(
                "access_keys",
                &format_args!("[{} clé(s)]", self.access_keys.len()),
            )
            .field("min_games", &self.min_games)
            .field("rate_limits", &self.rate_limits)
            .field("open_access", &self.open_access)
            .field("anon", &self.anon)
            .field("crawler_enabled", &self.crawler_enabled)
            .field("max_pages_per_division", &self.max_pages_per_division)
            .field("match_lookback_days", &self.match_lookback_days)
            .field("summary_keep_days", &self.summary_keep_days)
            .field("keep_patches", &self.keep_patches)
            .field("season_start_s", &self.season_start_s)
            .field("season_next_s", &self.season_next_s)
            .field("season_max_players", &self.season_max_players)
            .field("season_max_games", &self.season_max_games)
            .field("modes_share_percent", &self.modes_share_percent)
            .field("backup_dir", &self.backup_dir)
            .field("backup_keep", &self.backup_keep)
            .field("device_gate", &self.device_gate)
            .field("reports_dir", &self.reports_dir)
            .finish()
    }
}

#[derive(thiserror::Error, Debug)]
pub enum ConfigError {
    #[error("variable manquante : {0}")]
    Missing(&'static str),
    #[error("valeur invalide pour {0}")]
    Invalid(&'static str),
}

fn text(env: &HashMap<String, String>, key: &str, default: &str) -> String {
    match env.get(key).map(|v| v.trim()) {
        Some(v) if !v.is_empty() => v.to_string(),
        _ => default.to_string(),
    }
}

fn number<T: FromStr>(
    env: &HashMap<String, String>,
    key: &'static str,
    default: T,
) -> Result<T, ConfigError> {
    match env.get(key).map(|v| v.trim()) {
        Some(v) if !v.is_empty() => v.parse().map_err(|_| ConfigError::Invalid(key)),
        _ => Ok(default),
    }
}

/// `/data/hpl.db` → `/data/hpl-kr.db`.
fn beside(db_path: &str) -> String {
    if db_path == ":memory:" {
        return db_path.to_string();
    }
    let name_at = db_path.rfind('/').map_or(0, |i| i + 1);
    match db_path[name_at..].rfind('.').filter(|i| *i > 0) {
        Some(dot) => {
            let (stem, extension) = db_path.split_at(name_at + dot);
            format!("{stem}-kr{extension}")
        }
        None => format!("{db_path}-kr"),
    }
}

/// `/data/hpl.db` → `/data/backups`.
fn backups_beside(db_path: &str) -> String {
    std::path::Path::new(db_path)
        .with_file_name("backups")
        .to_string_lossy()
        .into_owned()
}

/// `/data/hpl.db` → `/data/reports`; nothing for a database in memory.
fn reports_beside(db_path: &str) -> String {
    if db_path == ":memory:" {
        return String::new();
    }
    let folder = db_path.rfind('/').map_or("", |i| &db_path[..=i]);
    format!("{folder}reports")
}

/// 2026-01-08 (patch 26.1) as `YYYY-MM-DD`.
const DEFAULT_SEASON_START: &str = "2026-01-08";

/// `date` or `date,later date`.
fn parse_seasons(raw: &str) -> Option<(i64, Option<i64>)> {
    let Some((start, next)) = raw.split_once(',') else {
        return Some((parse_date(raw.trim())?, None));
    };
    let (start, next) = (parse_date(start.trim())?, parse_date(next.trim())?);
    (next > start).then_some((start, Some(next)))
}

/// Epoch seconds of midnight UTC of a `YYYY-MM-DD` date from 1970 on.
fn parse_date(raw: &str) -> Option<i64> {
    let mut parts = raw.split('-');
    let mut next = |len: usize| {
        parts
            .next()
            .filter(|p| p.len() == len && p.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|p| p.parse::<i64>().ok())
    };
    let (year, month, day) = (next(4)?, next(2)?, next(2)?);
    if parts.next().is_some() || !(1970..=9999).contains(&year) {
        return None;
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days_in = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => 28 + i64::from(leap),
        _ => return None,
    };
    if !(1..=days_in).contains(&day) {
        return None;
    }
    // Days since 1970-01-01, counting years from March (leap day last).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y / 400;
    let yoe = y - era * 400;
    let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146_097 + doe - 719_468) * 86_400)
}

fn boolean(
    env: &HashMap<String, String>,
    key: &'static str,
    default: bool,
) -> Result<bool, ConfigError> {
    match env.get(key).map(|v| v.trim().to_ascii_lowercase()) {
        Some(v) if !v.is_empty() => match v.as_str() {
            "true" | "1" | "yes" => Ok(true),
            "false" | "0" | "no" => Ok(false),
            _ => Err(ConfigError::Invalid(key)),
        },
        _ => Ok(default),
    }
}

fn parse_limits(raw: &str) -> Result<Vec<Limit>, ConfigError> {
    const KEY: &str = "RATE_LIMITS";
    let mut out = Vec::new();
    for part in raw.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let (c, s) = part.split_once(':').ok_or(ConfigError::Invalid(KEY))?;
        let count: u32 = c.trim().parse().map_err(|_| ConfigError::Invalid(KEY))?;
        let seconds: u64 = s.trim().parse().map_err(|_| ConfigError::Invalid(KEY))?;
        if count == 0 || seconds == 0 {
            return Err(ConfigError::Invalid(KEY));
        }
        out.push(Limit { count, seconds });
    }
    if out.is_empty() {
        return Err(ConfigError::Invalid(KEY));
    }
    Ok(out)
}

impl Config {
    /// The configuration of the Korean region, or `None` when it is not served.
    pub fn korea(&self) -> Option<Config> {
        if !self.kr_enabled
            || self.platform.eq_ignore_ascii_case("kr")
            // The same file twice would mix the regions.
            || (self.kr_db_path == self.db_path && self.db_path != ":memory:")
        {
            return None;
        }
        Some(Config {
            platform: "kr".to_string(),
            regional: "asia".to_string(),
            db_path: self.kr_db_path.clone(),
            crawler_enabled: self.crawler_enabled && self.kr_crawler_enabled,
            ..self.clone()
        })
    }

    pub fn from_env_map(env: &HashMap<String, String>) -> Result<Config, ConfigError> {
        let riot_api_key = env
            .get("RIOT_API_KEY")
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .ok_or(ConfigError::Missing("RIOT_API_KEY"))?;
        let access_keys = env
            .get("ACCESS_KEYS")
            .map(|v| {
                v.split(',')
                    .map(str::trim)
                    .filter(|k| !k.is_empty())
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default();
        let db_path = text(env, "DB_PATH", "/data/hpl.db");
        let reports_dir = text(env, "REPORTS_DIR", &reports_beside(&db_path));
        let seasons = parse_seasons(&text(env, "SEASON_START", DEFAULT_SEASON_START))
            .ok_or(ConfigError::Invalid("SEASON_START"))?;
        Ok(Config {
            reports_dir,
            kr_enabled: boolean(env, "KR_ENABLED", true)?,
            kr_crawler_enabled: boolean(env, "KR_CRAWLER_ENABLED", true)?,
            kr_db_path: text(env, "KR_DB_PATH", &beside(&db_path)),
            backup_dir: text(env, "BACKUP_DIR", &backups_beside(&db_path)),
            backup_keep: number(env, "BACKUP_KEEP", 7)?,
            device_gate: match text(env, "DEVICE_GATE", "off").as_str() {
                "off" => DeviceGate::Off,
                "observe" => DeviceGate::Observe,
                "enforce" => DeviceGate::Enforce,
                _ => return Err(ConfigError::Invalid("DEVICE_GATE")),
            },
            pro_builds_enabled: boolean(env, "PRO_BUILDS_ENABLED", true)?,
            pro_candidates: boolean(env, "PRO_CANDIDATES", false)?,
            riot_api_key,
            platform: text(env, "PLATFORM", "euw1"),
            regional: text(env, "REGIONAL", "europe"),
            db_path,
            port: number(env, "PORT", 8787)?,
            access_keys,
            min_games: number(env, "MIN_GAMES", 100)?,
            rate_limits: parse_limits(&text(env, "RATE_LIMITS", "20:1,100:120"))?,
            open_access: boolean(env, "OPEN_ACCESS", false)?,
            anon: AnonLimits {
                source_per_minute: number(env, "ANON_SOURCE_PER_MINUTE", 300)?,
                total_per_minute: number(env, "ANON_PER_MINUTE", 900)?,
                riot_per_2min: number(env, "ANON_RIOT_CALLS_PER_2MIN", 50)?,
                new_tracked_per_day: number(env, "ANON_NEW_TRACKED_PER_DAY", 20)?,
                new_seasons_per_day: number(env, "ANON_NEW_SEASONS_PER_DAY", 10)?,
                cancels_per_day: number(env, "ANON_CANCELS_PER_DAY", 0)?,
            },
            crawler_enabled: boolean(env, "CRAWLER_ENABLED", true)?,
            max_pages_per_division: number(env, "MAX_PAGES_PER_DIVISION", 10)?,
            match_lookback_days: number(env, "MATCH_LOOKBACK_DAYS", 7)?,
            summary_keep_days: number(env, "SUMMARY_KEEP_DAYS", 365)?,
            keep_patches: match number(env, "KEEP_PATCHES", 2usize)? {
                0 => return Err(ConfigError::Invalid("KEEP_PATCHES")),
                n => n,
            },
            season_start_s: seasons.0,
            season_next_s: seasons.1,
            season_max_players: number(env, "SEASON_MAX_PLAYERS", 40)?,
            season_max_games: match number(env, "SEASON_MAX_MATCHES", 2000u32)? {
                0 => return Err(ConfigError::Invalid("SEASON_MAX_MATCHES")),
                n => n,
            },
            modes_share_percent: match number(env, "MODES_SHARE_PERCENT", 10u32)? {
                n if n > 20 => return Err(ConfigError::Invalid("MODES_SHARE_PERCENT")),
                n => n,
            },
        })
    }

    pub fn from_env() -> Result<Config, ConfigError> {
        let env: HashMap<String, String> = std::env::vars().collect();
        Self::from_env_map(&env)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn missing_key_is_error() {
        let err = Config::from_env_map(&HashMap::new()).unwrap_err();
        assert!(matches!(err, ConfigError::Missing("RIOT_API_KEY")));
    }

    #[test]
    fn reports_sit_beside_the_database_unless_told_otherwise() {
        let dir = |pairs: &[(&str, &str)]| {
            let mut all = vec![("RIOT_API_KEY", "k")];
            all.extend_from_slice(pairs);
            Config::from_env_map(&env(&all)).unwrap().reports_dir
        };
        assert_eq!(dir(&[]), "/data/reports");
        assert_eq!(dir(&[("DB_PATH", "hpl.db")]), "reports");
        assert_eq!(dir(&[("DB_PATH", ":memory:")]), "");
        assert_eq!(dir(&[("REPORTS_DIR", "/srv/r")]), "/srv/r");
    }

    #[test]
    fn defaults_apply() {
        let c = Config::from_env_map(&env(&[("RIOT_API_KEY", "k")])).unwrap();
        assert_eq!(c.platform, "euw1");
        assert_eq!(c.regional, "europe");
        assert_eq!(c.db_path, "/data/hpl.db");
        assert_eq!(c.port, 8787);
        assert_eq!(c.min_games, 100);
        assert!(c.crawler_enabled);
        assert_eq!(c.max_pages_per_division, 10);
        assert_eq!(c.match_lookback_days, 7);
        assert_eq!((c.summary_keep_days, c.keep_patches), (365, 2));
        assert_eq!(
            c.rate_limits,
            vec![
                Limit {
                    count: 20,
                    seconds: 1
                },
                Limit {
                    count: 100,
                    seconds: 120
                }
            ]
        );
        assert!(c.access_keys.is_empty());
    }

    #[test]
    fn retention_is_configurable_and_validated() {
        let c = Config::from_env_map(&env(&[
            ("RIOT_API_KEY", "k"),
            ("SUMMARY_KEEP_DAYS", "90"),
            ("KEEP_PATCHES", "3"),
        ]))
        .unwrap();
        assert_eq!((c.summary_keep_days, c.keep_patches), (90, 3));
        let e = Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("KEEP_PATCHES", "0")]))
            .unwrap_err();
        assert!(matches!(e, ConfigError::Invalid("KEEP_PATCHES")));
    }

    #[test]
    fn season_settings_have_defaults_and_are_validated() {
        let base = |extra: &[(&str, &str)]| {
            let mut pairs = vec![("RIOT_API_KEY", "k")];
            pairs.extend_from_slice(extra);
            Config::from_env_map(&env(&pairs))
        };
        let c = base(&[]).unwrap();
        // 2026-01-08T00:00:00Z
        assert_eq!(c.season_start_s, 1_767_830_400);
        assert_eq!((c.season_max_players, c.season_max_games), (40, 2000));
        let c = base(&[
            ("SEASON_START", "2024-03-01"),
            ("SEASON_MAX_PLAYERS", "0"),
            ("SEASON_MAX_MATCHES", "500"),
        ])
        .unwrap();
        assert_eq!((c.season_start_s, c.season_next_s), (1_709_251_200, None));
        let two = base(&[("SEASON_START", "2024-03-01, 2026-01-08")]).unwrap();
        assert_eq!(
            (two.season_start_s, two.season_next_s),
            (1_709_251_200, Some(1_767_830_400))
        );
        assert_eq!((c.season_max_players, c.season_max_games), (0, 500));
        for bad in [
            "2026",
            "2026-13-01",
            "2026-02-30",
            "2026-1-x",
            "1969-12-31",
            "2026-01-08,",
            "2026-01-08,2025-01-09",
        ] {
            let e = base(&[("SEASON_START", bad)]).unwrap_err();
            assert!(matches!(e, ConfigError::Invalid("SEASON_START")), "{bad}");
        }
        let e = base(&[("SEASON_MAX_MATCHES", "0")]).unwrap_err();
        assert!(matches!(e, ConfigError::Invalid("SEASON_MAX_MATCHES")));
    }

    #[test]
    fn modes_share_is_ten_percent_by_default_and_capped_at_twenty() {
        let base = |v: &str| {
            Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("MODES_SHARE_PERCENT", v)]))
        };
        assert_eq!(base("").unwrap().modes_share_percent, 10);
        assert_eq!(base("0").unwrap().modes_share_percent, 0);
        assert_eq!(base("20").unwrap().modes_share_percent, 20);
        for bad in ["21", "-1", "x"] {
            let e = base(bad).unwrap_err();
            assert!(
                matches!(e, ConfigError::Invalid("MODES_SHARE_PERCENT")),
                "{bad}"
            );
        }
    }

    #[test]
    fn backups_are_daily_beside_the_database_unless_told_otherwise() {
        let c = cfg(&[]);
        assert_eq!((c.backup_dir.as_str(), c.backup_keep), ("/data/backups", 7));
        assert_eq!(c.korea().unwrap().backup_dir, "/data/backups");
        let c = cfg(&[("BACKUP_DIR", "/mnt/b"), ("BACKUP_KEEP", "0")]);
        assert_eq!((c.backup_dir.as_str(), c.backup_keep), ("/mnt/b", 0));
    }

    #[test]
    fn the_device_gate_is_off_unless_asked_and_strict_about_its_value() {
        assert_eq!(cfg(&[]).device_gate, DeviceGate::Off);
        assert_eq!(
            cfg(&[("DEVICE_GATE", "observe")]).device_gate,
            DeviceGate::Observe
        );
        assert_eq!(
            cfg(&[("DEVICE_GATE", "enforce")]).device_gate,
            DeviceGate::Enforce
        );
        let bad = env(&[("RIOT_API_KEY", "k"), ("DEVICE_GATE", "on")]);
        assert!(matches!(
            Config::from_env_map(&bad),
            Err(ConfigError::Invalid("DEVICE_GATE"))
        ));
    }

    #[test]
    fn access_keys_are_split_and_trimmed() {
        let c =
            Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("ACCESS_KEYS", "a, b")])).unwrap();
        assert_eq!(c.access_keys, vec!["a", "b"]);
    }

    #[test]
    fn invalid_values_are_rejected() {
        let e = Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("PORT", "abc")])).unwrap_err();
        assert!(matches!(e, ConfigError::Invalid("PORT")));
        let e = Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("RATE_LIMITS", "20")]))
            .unwrap_err();
        assert!(matches!(e, ConfigError::Invalid("RATE_LIMITS")));
        let e = Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("CRAWLER_ENABLED", "maybe")]))
            .unwrap_err();
        assert!(matches!(e, ConfigError::Invalid("CRAWLER_ENABLED")));
    }

    #[test]
    fn debug_output_hides_secrets() {
        let c = Config::from_env_map(&env(&[
            ("RIOT_API_KEY", "RGAPI-secret-123"),
            ("ACCESS_KEYS", "accesskey-abc"),
        ]))
        .unwrap();
        let out = format!("{c:?}");
        assert!(!out.contains("RGAPI-secret-123"));
        assert!(!out.contains("accesskey-abc"));
        assert!(out.contains("***"));
    }

    #[test]
    fn crawler_can_be_disabled() {
        let c = Config::from_env_map(&env(&[("RIOT_API_KEY", "k"), ("CRAWLER_ENABLED", "false")]))
            .unwrap();
        assert!(!c.crawler_enabled);
    }

    fn cfg(extra: &[(&str, &str)]) -> Config {
        let mut env = HashMap::from([("RIOT_API_KEY".to_string(), "k".to_string())]);
        for (k, v) in extra {
            env.insert(k.to_string(), v.to_string());
        }
        Config::from_env_map(&env).unwrap()
    }

    #[test]
    fn korea_has_its_own_routing_and_database_and_leaves_euw_alone() {
        let euw = cfg(&[]);
        assert_eq!(
            (euw.platform.as_str(), euw.db_path.as_str()),
            ("euw1", "/data/hpl.db")
        );
        let kr = euw.korea().unwrap();
        assert_eq!((kr.platform.as_str(), kr.regional.as_str()), ("kr", "asia"));
        assert_eq!(kr.db_path, "/data/hpl-kr.db");
        assert!(kr.crawler_enabled);
        assert_eq!(kr.rate_limits, euw.rate_limits);
    }

    #[test]
    fn korea_database_path_can_be_given_or_follows_the_main_one() {
        for (main, expected) in [
            ("hpl.db", "hpl-kr.db"),
            ("/srv/data.v2/base", "/srv/data.v2/base-kr"),
            (":memory:", ":memory:"),
        ] {
            assert_eq!(cfg(&[("DB_PATH", main)]).korea().unwrap().db_path, expected);
        }
        let given = cfg(&[("KR_DB_PATH", "/mnt/kr.db")]);
        assert_eq!(given.korea().unwrap().db_path, "/mnt/kr.db");
    }

    #[test]
    fn korea_and_its_collection_can_be_turned_off() {
        let no_crawl = cfg(&[("KR_CRAWLER_ENABLED", "false")]);
        assert!(no_crawl.crawler_enabled);
        assert!(!no_crawl.korea().unwrap().crawler_enabled);
        // No collection at all means none in Korea either.
        let none = cfg(&[("CRAWLER_ENABLED", "false"), ("KR_CRAWLER_ENABLED", "true")]);
        assert!(!none.korea().unwrap().crawler_enabled);
        assert!(cfg(&[("KR_ENABLED", "false")]).korea().is_none());
        // A server already pointed at Korea has no second copy of it.
        assert!(cfg(&[("PLATFORM", "kr"), ("REGIONAL", "asia")])
            .korea()
            .is_none());
        // The same database twice would mix the two regions.
        assert!(cfg(&[("KR_DB_PATH", "/data/hpl.db")]).korea().is_none());
    }

    #[test]
    fn pro_builds_and_guessed_accounts_can_be_turned_off() {
        let on = cfg(&[]);
        assert!(on.pro_builds_enabled && !on.pro_candidates);
        let listed = crate::pros::Roster::embedded(on.pro_candidates);
        assert!(listed.accounts.iter().all(|a| !a.probable));
        assert!(cfg(&[("PRO_CANDIDATES", "true")]).pro_candidates);
        let off = cfg(&[("PRO_BUILDS_ENABLED", "false"), ("PRO_CANDIDATES", "false")]);
        assert!(!off.pro_builds_enabled && !off.pro_candidates);
    }
}
