use std::collections::HashMap;
use std::str::FromStr;

/// One rate-limit window: at most `count` requests per `seconds`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limit {
    pub count: u32,
    pub seconds: u64,
}

#[derive(Clone)]
pub struct Config {
    pub riot_api_key: String,
    pub platform: String,
    pub regional: String,
    pub db_path: String,
    pub port: u16,
    pub access_keys: Vec<String>,
    pub min_games: u32,
    pub rate_limits: Vec<Limit>,
    pub crawler_enabled: bool,
    pub max_pages_per_division: u32,
    pub match_lookback_days: u64,
    /// Days a stored match summary is kept (`SUMMARY_KEEP_DAYS`).
    pub summary_keep_days: u32,
    /// Patches of builds kept, the current one included (`KEEP_PATCHES`, at least 1).
    pub keep_patches: usize,
}

impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("riot_api_key", &"***")
            .field("platform", &self.platform)
            .field("regional", &self.regional)
            .field("db_path", &self.db_path)
            .field("port", &self.port)
            .field(
                "access_keys",
                &format_args!("[{} clé(s)]", self.access_keys.len()),
            )
            .field("min_games", &self.min_games)
            .field("rate_limits", &self.rate_limits)
            .field("crawler_enabled", &self.crawler_enabled)
            .field("max_pages_per_division", &self.max_pages_per_division)
            .field("match_lookback_days", &self.match_lookback_days)
            .field("summary_keep_days", &self.summary_keep_days)
            .field("keep_patches", &self.keep_patches)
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
        Ok(Config {
            riot_api_key,
            platform: text(env, "PLATFORM", "euw1"),
            regional: text(env, "REGIONAL", "europe"),
            db_path: text(env, "DB_PATH", "/data/hpl.db"),
            port: number(env, "PORT", 8787)?,
            access_keys,
            min_games: number(env, "MIN_GAMES", 100)?,
            rate_limits: parse_limits(&text(env, "RATE_LIMITS", "20:1,100:120"))?,
            crawler_enabled: boolean(env, "CRAWLER_ENABLED", true)?,
            max_pages_per_division: number(env, "MAX_PAGES_PER_DIVISION", 10)?,
            match_lookback_days: number(env, "MATCH_LOOKBACK_DAYS", 7)?,
            summary_keep_days: number(env, "SUMMARY_KEEP_DAYS", 365)?,
            keep_patches: match number(env, "KEEP_PATCHES", 2usize)? {
                0 => return Err(ConfigError::Invalid("KEEP_PATCHES")),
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
}
