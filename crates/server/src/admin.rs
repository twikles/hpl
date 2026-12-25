//! Administration sub-commands: `hpl-server forget <riot-id|puuid>`,
//! `purge-all --yes`, `invite` and `device`. They run against the database and
//! exit, without starting the server. Only `purge-all` needs the server
//! stopped (see [`lock_db`] and [`needs_server_stopped`]).
//!
//! `forget` erases the player and records the puuid in `forgotten_puuids`
//! (migration v7), which every write about a player checks: nothing about them
//! is stored again, not even when their profile is asked for in the app (it is
//! then read from Riot and kept a few minutes in memory only).

use std::fs::File;

use hpl_shared::{DeviceStatus, RiotId};

use crate::config::Config;
use crate::db::{Device, ForgetReport, Repo};
use crate::riot::client::{PlayerApi, RiotError};

#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    Forget(Target),
    PurgeAll,
    /// Prints an invitation link (server address + one access key).
    Invite {
        url: String,
        /// 1-based position in `ACCESS_KEYS`; `None` when there is only one key.
        key: Option<usize>,
    },
    /// The approved devices; works while the server runs.
    Device(DeviceAction),
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeviceAction {
    List,
    /// Removes the device and what is kept of it.
    Delete(String),
    /// Approves this device and makes it an administrator.
    Admin(String),
    Approve(String),
    Revoke(String),
}

pub const DEVICE_USAGE: &str =
    "usage : hpl-server device list | device admin|approve|revoke|delete <code>";

fn parse_device(args: &[String]) -> Result<Command, String> {
    let action = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["list"] => DeviceAction::List,
        ["admin", code] => DeviceAction::Admin(code.to_string()),
        ["approve", code] => DeviceAction::Approve(code.to_string()),
        ["revoke", code] => DeviceAction::Revoke(code.to_string()),
        ["delete", code] => DeviceAction::Delete(code.to_string()),
        _ => return Err(DEVICE_USAGE.to_string()),
    };
    Ok(Command::Device(action))
}

/// The lines to print.
pub fn device(repo: &Repo, action: &DeviceAction) -> Result<Vec<String>, String> {
    let line = |d: &Device| {
        format!(
            "{}  {:8}  {}{}",
            &d.hash[..d.hash.len().min(12)],
            match d.status {
                DeviceStatus::Pending => "attente",
                DeviceStatus::Approved => "approuvé",
                DeviceStatus::Revoked => "révoqué",
            },
            d.name.escape_default(),
            if d.admin { "  (administrateur)" } else { "" }
        )
    };
    let (code, status, admin) = match action {
        DeviceAction::List => {
            let all = repo.devices().map_err(|e| e.to_string())?;
            return Ok(if all.is_empty() {
                vec!["Aucun appareil : le serveur doit tourner avec DEVICE_GATE=observe et l'appli être ouverte.".to_string()]
            } else {
                all.iter().map(line).collect()
            });
        }
        DeviceAction::Delete(c) => {
            let gone = repo
                .delete_device(c)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| {
                    format!("aucun appareil unique pour le code {c} (voir device list)")
                })?;
            return Ok(vec![format!("supprimé : {}", line(&gone))]);
        }
        DeviceAction::Admin(c) => (c, DeviceStatus::Approved, Some(true)),
        DeviceAction::Approve(c) => (c, DeviceStatus::Approved, None),
        DeviceAction::Revoke(c) => (c, DeviceStatus::Revoked, None),
    };
    let done = repo
        .set_device(code, status, admin)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("aucun appareil unique pour le code {code} (voir device list)"))?;
    Ok(vec![line(&done)])
}

#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    Puuid(String),
    RiotId(RiotId),
}

pub const USAGE: &str = "usage : hpl-server forget <Nom#TAG|puuid> | hpl-server purge-all --yes | hpl-server invite <adresse-http(s)> [--key N]";

pub const INVITE_USAGE: &str =
    "usage : hpl-server invite <adresse-du-serveur> [--key N]  (ou --url <adresse>)";

fn parse_invite(args: &[String]) -> Result<Command, String> {
    let (mut url, mut key) = (None, None);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--url" => {
                let v = it.next().ok_or(INVITE_USAGE)?;
                if url.replace(v.clone()).is_some() {
                    return Err(INVITE_USAGE.to_string());
                }
            }
            "--key" => {
                let n: usize = it
                    .next()
                    .and_then(|v| v.parse().ok())
                    .filter(|n| *n >= 1)
                    .ok_or(INVITE_USAGE)?;
                if key.replace(n).is_some() {
                    return Err(INVITE_USAGE.to_string());
                }
            }
            other if !other.starts_with("--") && url.is_none() => url = Some(other.to_string()),
            _ => return Err(INVITE_USAGE.to_string()),
        }
    }
    Ok(Command::Invite {
        url: url.ok_or(INVITE_USAGE)?,
        key,
    })
}

/// The invitation link for `url` and the chosen access key. The link holds
/// the key on purpose (the administrator runs this command and shares it);
/// it is only ever printed, never logged or stored. Errors never contain a key.
pub fn invite_link(url: &str, key: Option<usize>, keys: &[String]) -> Result<String, String> {
    let chosen = match (key, keys) {
        (_, []) => return Err("aucune clé dans ACCESS_KEYS : rien à partager".to_string()),
        (None, [only]) => only,
        (None, many) => {
            return Err(format!(
                "{} clés dans ACCESS_KEYS : choisissez avec --key 1 à --key {}",
                many.len(),
                many.len()
            ))
        }
        (Some(n), keys) => keys
            .get(n - 1)
            .ok_or_else(|| format!("--key {n} : il y a {} clé(s) dans ACCESS_KEYS", keys.len()))?,
    };
    hpl_shared::Invite::build(url, chosen)
        .map_err(|e| format!("{e} (adresse : http:// ou https://)"))
}

/// A puuid as Riot issues them: 1 to 100 base64url characters, no `#`.
fn is_puuid(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `None` when `args` (without the program name) is not a sub-command, so
/// the server starts normally; `Some(Err)` for a malformed sub-command.
pub fn parse(args: &[String]) -> Option<Result<Command, String>> {
    let first = args.first()?;
    match first.as_str() {
        "device" => Some(parse_device(&args[1..])),
        "forget" => Some(match args.get(1..) {
            Some([t]) => RiotId::parse(t)
                .map(Target::RiotId)
                .or_else(|| is_puuid(t).then(|| Target::Puuid(t.clone())))
                .map(Command::Forget)
                .ok_or_else(|| format!("identifiant illisible : {t}\n{USAGE}")),
            _ => Err(USAGE.to_string()),
        }),
        "purge-all" => Some(if args[1..] == ["--yes".to_string()] {
            Ok(Command::PurgeAll)
        } else {
            Err(format!(
                "purge-all efface toutes les données issues de Riot ; confirmez avec --yes\n{USAGE}"
            ))
        }),
        "invite" => Some(parse_invite(&args[1..])),
        _ => None,
    }
}

/// Resolves a target to a puuid (a Riot ID needs one Riot account lookup).
pub async fn resolve<R: PlayerApi>(target: &Target, riot: &R) -> Result<String, String> {
    match target {
        Target::Puuid(p) => Ok(p.clone()),
        Target::RiotId(id) => match riot.account_by_riot_id(&id.game_name, &id.tag_line).await {
            Ok(a) => Ok(a.puuid),
            Err(RiotError::Http { status: 404, .. }) => Err(format!("joueur introuvable : {id}")),
            Err(e) => Err(format!("API Riot : {}", crate::error_chain(&e))),
        },
    }
}

/// Exclusive lock on `<db_path>.lock`, held as long as the returned file is
/// kept open. The server takes it at startup and keeps it; the admin commands
/// take it before touching the data. `None` for an in-memory database.
pub fn lock_db(db_path: &str) -> Result<Option<File>, String> {
    if db_path == ":memory:" {
        return Ok(None);
    }
    let path = format!("{db_path}.lock");
    let file = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&path)
        .map_err(|e| format!("impossible d'ouvrir le verrou {path} : {e}"))?;
    file.try_lock().map_err(|_| {
        format!(
            "la base {db_path} est utilisée par un autre processus HPL (serveur en marche ?) ; arrêtez-le avant cette commande"
        )
    })?;
    Ok(Some(file))
}

/// Every database an erasure must reach: the main one, then Korea's if it is
/// served or was before (its file is still there).
pub fn databases(cfg: &Config) -> Vec<String> {
    let mut paths = vec![cfg.db_path.clone()];
    let korea = &cfg.kr_db_path;
    if *korea != cfg.db_path && (cfg.korea().is_some() || std::path::Path::new(korea).exists()) {
        paths.push(korea.clone());
    }
    paths
}

/// Only the full purge: one player is erased while the server runs, which
/// writes nothing more about them.
pub fn needs_server_stopped(cmd: &Command) -> bool {
    matches!(cmd, Command::PurgeAll)
}

pub fn forget(repo: &Repo, puuid: &str) -> Result<ForgetReport, String> {
    let report = repo.forget_puuid(puuid).map_err(|e| e.to_string())?;
    // Return the freed pages; a failure here only leaves the file larger.
    let _ = repo.incremental_vacuum(10_000);
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_server_side_makes_the_first_administrator() {
        assert_eq!(
            parse(&args(&["device", "admin", "abcdef012345"])),
            Some(Ok(Command::Device(DeviceAction::Admin(
                "abcdef012345".into()
            ))))
        );
        assert!(matches!(parse(&args(&["device", "admin"])), Some(Err(_))));
        let repo = Repo::open(":memory:").unwrap();
        let hash = format!("abcdef012345{}", "0".repeat(52));
        repo.add_device(&hash, "pc-antho", 0).unwrap();
        let listed = device(&repo, &DeviceAction::List).unwrap();
        assert!(listed[0].starts_with("abcdef012345  attente"), "{listed:?}");
        let out = device(&repo, &DeviceAction::Admin("abcdef012345".into())).unwrap();
        assert!(out[0].contains("(administrateur)"), "{out:?}");
        assert!(device(&repo, &DeviceAction::Revoke("000000000000".into())).is_err());
    }

    #[test]
    fn the_database_lock_is_exclusive() {
        let dir = std::env::var("CARGO_TARGET_TMPDIR").unwrap_or_else(|_| "/var/tmp".into());
        let db = format!("{dir}/hpl-lock-test-{}.db", std::process::id());
        let first = lock_db(&db).unwrap();
        assert!(first.is_some());
        let err = lock_db(&db).unwrap_err();
        assert!(err.contains("arrêtez-le"), "{err}");
        drop(first);
        assert!(lock_db(&db).unwrap().is_some());
        let _ = std::fs::remove_file(format!("{db}.lock"));
        assert!(lock_db(":memory:").unwrap().is_none());
    }

    #[test]
    fn invite_takes_an_address_and_an_optional_key_number() {
        let inv = |url: &str, key| Command::Invite {
            url: url.into(),
            key,
        };
        assert_eq!(
            parse(&args(&["invite", "http://nas:8787"])),
            Some(Ok(inv("http://nas:8787", None)))
        );
        assert_eq!(
            parse(&args(&["invite", "--url", "http://nas:8787", "--key", "2"])),
            Some(Ok(inv("http://nas:8787", Some(2))))
        );
        for bad in [
            vec!["invite"],
            vec!["invite", "--key", "0", "http://a"],
            vec!["invite", "--key", "x", "http://a"],
            vec!["invite", "--url"],
            vec!["invite", "http://a", "http://b"],
            vec!["invite", "--autre", "http://a"],
        ] {
            assert!(matches!(parse(&args(&bad)), Some(Err(_))), "{bad:?}");
        }
    }

    #[test]
    fn invite_link_picks_a_key_and_never_leaks_one_in_errors() {
        let keys = vec!["premiere-cle".to_string(), "seconde-cle".to_string()];
        let link = invite_link("http://nas:8787", Some(2), &keys).unwrap();
        let parsed = hpl_shared::Invite::parse(&link).unwrap();
        assert_eq!(
            (parsed.server_url(), parsed.key()),
            ("http://nas:8787", "seconde-cle")
        );
        let one = vec!["unique".to_string()];
        assert!(invite_link("http://nas:8787", None, &one).is_ok());
        let errors = [
            invite_link("http://nas:8787", None, &keys).unwrap_err(),
            invite_link("http://nas:8787", Some(3), &keys).unwrap_err(),
            invite_link("http://nas:8787", None, &[]).unwrap_err(),
            invite_link("ftp://nas", Some(1), &keys).unwrap_err(),
        ];
        for e in errors {
            assert!(!e.contains("cle"), "{e}");
        }
    }

    #[test]
    fn no_subcommand_means_run_the_server() {
        assert!(parse(&[]).is_none());
        assert!(parse(&args(&["serve"])).is_none());
    }

    #[test]
    fn forget_takes_a_riot_id_or_a_puuid() {
        assert_eq!(
            parse(&args(&["forget", "Joueur#EUW"])),
            Some(Ok(Command::Forget(Target::RiotId(
                RiotId::parse("Joueur#EUW").unwrap()
            ))))
        );
        assert_eq!(
            parse(&args(&["forget", "abc-DEF_123"])),
            Some(Ok(Command::Forget(Target::Puuid("abc-DEF_123".into()))))
        );
        assert!(matches!(parse(&args(&["forget"])), Some(Err(_))));
        assert!(matches!(parse(&args(&["forget", "a b"])), Some(Err(_))));
        assert!(matches!(parse(&args(&["forget", "x", "y"])), Some(Err(_))));
    }

    #[test]
    fn purge_all_needs_confirmation() {
        assert_eq!(
            parse(&args(&["purge-all", "--yes"])),
            Some(Ok(Command::PurgeAll))
        );
        assert!(matches!(parse(&args(&["purge-all"])), Some(Err(_))));
    }

    #[test]
    fn erasures_reach_korea_even_after_it_was_turned_off() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("hpl.db").to_str().unwrap().to_string();
        let korea = dir.path().join("hpl-kr.db").to_str().unwrap().to_string();
        let cfg = |enabled: &str| {
            Config::from_env_map(&std::collections::HashMap::from(
                [
                    ("RIOT_API_KEY", "k"),
                    ("DB_PATH", main.as_str()),
                    ("KR_ENABLED", enabled),
                ]
                .map(|(k, v)| (k.to_string(), v.to_string())),
            ))
            .unwrap()
        };
        // Served: listed even before its first start.
        assert_eq!(databases(&cfg("true")), [main.clone(), korea.clone()]);
        // Never there and not served: nothing is created for it.
        assert_eq!(databases(&cfg("false")), std::slice::from_ref(&main));
        std::fs::write(&korea, b"").unwrap();
        assert_eq!(databases(&cfg("false")), [main.clone(), korea.clone()]);
    }
    #[test]
    fn an_erasure_of_one_player_does_not_stop_the_server() {
        let forget = Command::Forget(Target::Puuid("p".into()));
        assert!(!needs_server_stopped(&forget));
        assert!(needs_server_stopped(&Command::PurgeAll));
    }

    #[test]
    fn a_device_is_deleted_by_its_code() {
        let repo = Repo::open(":memory:").unwrap();
        repo.add_device(&format!("abcdef012345{}", "0".repeat(52)), "pc", 0)
            .unwrap();
        let cmd = parse(&args(&["device", "delete", "abcdef012345"]));
        let Some(Ok(Command::Device(action))) = cmd else {
            panic!("{cmd:?}");
        };
        device(&repo, &action).unwrap();
        assert!(repo.devices().unwrap().is_empty());
        assert!(device(&repo, &action).is_err());
    }
}
