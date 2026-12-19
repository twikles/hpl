//! Administration sub-commands: `hpl-server forget <riot-id|puuid>` and
//! `hpl-server purge-all --yes`. They run against the database and exit,
//! without starting the server. The server and these commands exclude each
//! other through [`lock_db`], so they refuse to run while the server is up.
//!
//! `forget` erases the player and records the puuid in `forgotten_puuids`
//! (migration v7): the crawler (league seeding), the ladder task (public apex
//! lists) and `purge-all` keep it out of the base afterwards. Not covered: a
//! profile that someone asks for again in the app is fetched from Riot and
//! cached like any other (that is the player's own request).

use std::fs::File;

use hpl_shared::RiotId;

use crate::db::{ForgetReport, Repo};
use crate::riot::client::{PlayerApi, RiotError};

#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    Forget(Target),
    PurgeAll,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    Puuid(String),
    RiotId(RiotId),
}

pub const USAGE: &str = "usage : hpl-server forget <Nom#TAG|puuid> | hpl-server purge-all --yes";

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
}
