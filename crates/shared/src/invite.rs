//! Lien d'invitation `hpl://join?server=<adresse>&key=<clé>` : l'administrateur
//! fabrique (`hpl-server invite`), l'appli l'importe dans ses réglages.
//!
//! La clé d'accès ne doit apparaître ni dans les journaux ni dans les messages
//! d'erreur : [`Invite`] la masque dans `Debug` et [`InviteError`] ne porte
//! aucune donnée.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Settings;

const SCHEME: &str = "hpl://";
const HOST: &str = "join";
/// Longueurs maximales (caractères) : lien entier, adresse, clé.
pub const MAX_LINK_LEN: usize = 600;
pub const MAX_SERVER_LEN: usize = 200;
pub const MAX_KEY_LEN: usize = 128;

/// Pourquoi un lien est refusé. Aucune donnée du lien n'y figure.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum InviteError {
    /// Pas un lien `hpl://`.
    UnknownScheme,
    /// Lien mal formé (autre action que `join`, paramètre en double, encodage invalide…).
    Malformed,
    /// Adresse du serveur absente, trop longue ou qui n'est pas du http/https.
    BadServer,
    /// Clé absente, vide, trop longue ou avec des caractères interdits.
    BadKey,
    /// Lien trop long.
    TooLong,
    /// Lien valide mais l'enregistrement des réglages a échoué : rien n'a changé.
    SaveFailed,
}

impl std::fmt::Display for InviteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            InviteError::UnknownScheme => "ce n'est pas un lien d'invitation HPL",
            InviteError::Malformed => "lien d'invitation illisible",
            InviteError::BadServer => "adresse du serveur invalide",
            InviteError::BadKey => "clé d'accès invalide",
            InviteError::TooLong => "lien d'invitation trop long",
            InviteError::SaveFailed => "réglages non enregistrés",
        })
    }
}

impl std::error::Error for InviteError {}

/// Adresse du serveur et clé d'accès lues d'un lien.
#[derive(Clone, PartialEq, Eq)]
pub struct Invite {
    server_url: String,
    key: String,
}

impl std::fmt::Debug for Invite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Invite")
            .field("server_url", &self.server_url)
            .field("key", &"***")
            .finish()
    }
}

fn is_unreserved(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~')
}

fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if is_unreserved(b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode(s: &str) -> Result<String, InviteError> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or(InviteError::Malformed)?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| InviteError::Malformed)?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| InviteError::Malformed)
}

/// `http(s)://hôte[:port][/chemin]`, sans identifiants, requête ni fragment.
/// Renvoie l'adresse sans `/` final.
fn check_server(raw: &str) -> Result<String, InviteError> {
    let url = raw;
    if url.is_empty() || url.chars().count() > MAX_SERVER_LEN {
        return Err(InviteError::BadServer);
    }
    let rest = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))
        .ok_or(InviteError::BadServer)?;
    let (authority, path) = match rest.find('/') {
        Some(i) => rest.split_at(i),
        None => (rest, ""),
    };
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    let host_ok = !host.is_empty()
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    let port_ok = port.is_none_or(|p| {
        (1..=5).contains(&p.len())
            && p.bytes().all(|b| b.is_ascii_digit())
            && p.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n))
    });
    let path_ok = path
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'.' | b'_' | b'~'));
    let no_dots = path.split('/').all(|seg| seg != "." && seg != "..");
    if !(host_ok && port_ok && path_ok && no_dots) {
        return Err(InviteError::BadServer);
    }
    Ok(url.trim_end_matches('/').to_string())
}

/// 1 à 128 caractères ASCII imprimables, sans espace.
fn check_key(key: &str) -> Result<&str, InviteError> {
    if key.is_empty() || key.len() > MAX_KEY_LEN || !key.bytes().all(|b| (0x21..=0x7e).contains(&b))
    {
        return Err(InviteError::BadKey);
    }
    Ok(key)
}

impl Invite {
    /// Lit un lien `hpl://join?server=…&key=…`.
    pub fn parse(link: &str) -> Result<Invite, InviteError> {
        let link = link.trim();
        if link.chars().count() > MAX_LINK_LEN {
            return Err(InviteError::TooLong);
        }
        if link.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(InviteError::Malformed);
        }
        let scheme_ok = link
            .get(..SCHEME.len())
            .is_some_and(|s| s.eq_ignore_ascii_case(SCHEME));
        if !scheme_ok {
            return Err(InviteError::UnknownScheme);
        }
        let rest = &link[SCHEME.len()..];
        let query = rest
            .strip_prefix(HOST)
            .and_then(|r| r.strip_prefix('?'))
            .ok_or(InviteError::Malformed)?;
        let (mut server, mut key) = (None, None);
        for pair in query.split('&').filter(|p| !p.is_empty()) {
            let (name, value) = pair.split_once('=').ok_or(InviteError::Malformed)?;
            let slot = match name {
                "server" => &mut server,
                "key" => &mut key,
                _ => continue,
            };
            if slot.replace(decode(value)?).is_some() {
                return Err(InviteError::Malformed);
            }
        }
        let server_url = check_server(&server.ok_or(InviteError::BadServer)?)?;
        let key = key.ok_or(InviteError::BadKey)?;
        check_key(&key)?;
        Ok(Invite { server_url, key })
    }

    /// Fabrique le lien d'une adresse et d'une clé (validées comme à la lecture).
    pub fn build(server_url: &str, key: &str) -> Result<String, InviteError> {
        let server_url = check_server(server_url)?;
        let key = check_key(key)?;
        Ok(format!(
            "{SCHEME}{HOST}?server={}&key={}",
            encode(&server_url),
            encode(key)
        ))
    }

    pub fn server_url(&self) -> &str {
        &self.server_url
    }

    pub fn key(&self) -> &str {
        &self.key
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum InviteStatus {
    /// Adresse et clé enregistrées.
    Imported,
    /// Des réglages différents existent déjà : rien n'a changé, il faut confirmer.
    NeedsConfirmation,
}

/// Résultat de `import_invite`. Ne contient jamais la clé.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct InviteResult {
    pub status: InviteStatus,
    pub server_url: String,
}

/// Réglages après l'invitation, ou `None` s'il faut d'abord confirmer. Des
/// réglages existants (clé ou adresse déjà changées) qui diffèrent de
/// l'invitation demandent une confirmation ; le reste des réglages est gardé.
pub fn apply_invite(current: &Settings, invite: &Invite, confirmed: bool) -> Option<Settings> {
    let configured =
        !current.access_key.is_empty() || current.server_url != Settings::default().server_url;
    let differs = current.server_url != invite.server_url || current.access_key != invite.key;
    if configured && differs && !confirmed {
        return None;
    }
    Some(Settings {
        server_url: invite.server_url.clone(),
        access_key: invite.key.clone(),
        ..current.clone()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINK: &str = "hpl://join?server=http%3A%2F%2F192.168.1.20%3A8787&key=Cle-Secrete_42";

    #[test]
    fn valid_link_is_read() {
        let i = Invite::parse(LINK).unwrap();
        assert_eq!(i.server_url(), "http://192.168.1.20:8787");
        assert_eq!(i.key(), "Cle-Secrete_42");
        // Unencoded, upper-case scheme, trailing slash, surrounding blanks.
        let i = Invite::parse("  HPL://join?key=k1&server=https://hpl.example.org/  ").unwrap();
        assert_eq!(i.server_url(), "https://hpl.example.org");
    }

    #[test]
    fn build_then_parse_round_trips_awkward_keys() {
        let link = Invite::build("http://nas:8787/", "a&b=c%d#e+f").unwrap();
        let i = Invite::parse(&link).unwrap();
        assert_eq!(i.server_url(), "http://nas:8787");
        assert_eq!(i.key(), "a&b=c%d#e+f");
    }

    #[test]
    fn invalid_links_are_refused() {
        let err = |s: &str| Invite::parse(s).unwrap_err();
        assert_eq!(err("https://example.org"), InviteError::UnknownScheme);
        assert_eq!(
            err("hplx://join?server=http://a&key=k"),
            InviteError::UnknownScheme
        );
        assert_eq!(err(""), InviteError::UnknownScheme);
        assert_eq!(
            err("hpl://open?server=http://a.b&key=k"),
            InviteError::Malformed
        );
        assert_eq!(err("hpl://join"), InviteError::Malformed);
        assert_eq!(err("hpl://join?server=http://a.b"), InviteError::BadKey);
        assert_eq!(
            err("hpl://join?server=http://a.b&key="),
            InviteError::BadKey
        );
        assert_eq!(err("hpl://join?key=k"), InviteError::BadServer);
        assert_eq!(
            err("hpl://join?server=ftp://a.b&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=javascript:alert(1)&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://a.b:99999&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://u:p@a.b&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://a.b/x?y=1&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://a.b&key=k&key=k2"),
            InviteError::Malformed
        );
        assert_eq!(
            err("hpl://join?server=http://a.b&key=%ZZ"),
            InviteError::Malformed
        );
        assert_eq!(
            err("hpl://join?server=http://a.b&key=%FF"),
            InviteError::Malformed
        );
    }

    #[test]
    fn injection_attempts_are_refused() {
        let err = |s: &str| Invite::parse(s).unwrap_err();
        // Control characters, newlines and spaces, raw or percent-encoded.
        assert_eq!(
            err("hpl://join?server=http://a.b&key=k\nX: 1"),
            InviteError::Malformed
        );
        assert_eq!(
            err("hpl://join?server=http://a.b&key=k%0D%0Ax"),
            InviteError::BadKey
        );
        assert_eq!(
            err("hpl://join?server=http://a.b&key=k%20x"),
            InviteError::BadKey
        );
        assert_eq!(
            err("hpl://join?server=http://a.b%0A&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://a.b/%2e%2e&key=k"),
            InviteError::BadServer
        );
        assert_eq!(
            err("hpl://join?server=http://a.b%2F..%2F&key=k"),
            InviteError::BadServer
        );
    }

    #[test]
    fn lengths_are_bounded() {
        let long_key = "k".repeat(MAX_KEY_LEN + 1);
        assert_eq!(
            Invite::parse(&format!("hpl://join?server=http://a.b&key={long_key}")),
            Err(InviteError::BadKey)
        );
        let ok_key = "k".repeat(MAX_KEY_LEN);
        assert!(Invite::parse(&format!("hpl://join?server=http://a.b&key={ok_key}")).is_ok());
        let long_host = "a".repeat(MAX_SERVER_LEN);
        assert_eq!(
            Invite::parse(&format!("hpl://join?server=http://{long_host}&key=k")),
            Err(InviteError::BadServer)
        );
        let huge = format!(
            "hpl://join?server=http://a.b&key=k&x={}",
            "y".repeat(MAX_LINK_LEN)
        );
        assert_eq!(Invite::parse(&huge), Err(InviteError::TooLong));
    }

    #[test]
    fn the_key_never_shows_in_debug_or_errors() {
        let i = Invite::parse(LINK).unwrap();
        assert!(!format!("{i:?}").contains("Cle-Secrete_42"));
        for e in [
            InviteError::UnknownScheme,
            InviteError::Malformed,
            InviteError::BadServer,
            InviteError::BadKey,
            InviteError::TooLong,
            InviteError::SaveFailed,
        ] {
            assert!(!format!("{e} {e:?}").contains("Secrete"));
        }
    }

    #[test]
    fn existing_settings_need_confirmation_before_being_replaced() {
        let invite = Invite::parse(LINK).unwrap();
        // Fresh install: applied at once, other settings kept.
        let fresh = Settings {
            auto_import: false,
            ..Settings::default()
        };
        let applied = apply_invite(&fresh, &invite, false).unwrap();
        assert_eq!(applied.server_url, "http://192.168.1.20:8787");
        assert_eq!(applied.access_key, "Cle-Secrete_42");
        assert!(!applied.auto_import);
        // Already configured with something else: refused until confirmed.
        let other = Settings {
            server_url: "http://nas:8787".into(),
            access_key: "ancienne".into(),
            ..Settings::default()
        };
        assert_eq!(apply_invite(&other, &invite, false), None);
        let forced = apply_invite(&other, &invite, true).unwrap();
        assert_eq!(forced.access_key, "Cle-Secrete_42");
        // Same server and key: nothing to confirm.
        assert!(apply_invite(&applied, &invite, false).is_some());
    }
}
