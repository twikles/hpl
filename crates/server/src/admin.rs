//! Administration sub-commands: `hpl-server forget <riot-id|puuid>` and
//! `hpl-server purge-all --yes`. They run against the database and exit,
//! without starting the server (stop the server first for `purge-all`).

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
