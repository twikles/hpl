//! « Signaler un problème » : ce qui part de l'application vers le serveur HPL,
//! et le masquage des données sensibles (appliqué des deux côtés).

use serde::{Deserialize, Serialize};

/// Octets de la description, au plus.
pub const REPORT_DESCRIPTION_MAX: usize = 2_000;
/// Octets de journaux joints, au plus (les plus récents).
pub const REPORT_LOGS_MAX: usize = 32 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ReportKind {
    #[default]
    Manual,
    Auto,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Report {
    pub kind: ReportKind,
    pub version: String,
    pub description: String,
    pub logs: String,
}

/// Le début de `text`, `max` octets au plus, sans couper un caractère.
pub fn head(text: &str, max: usize) -> &str {
    let mut end = max.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// La fin de `text`, `max` octets au plus, sans couper un caractère.
pub fn tail(text: &str, max: usize) -> &str {
    let mut start = text.len().saturating_sub(max);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

const MASK: &str = "<masqué>";

/// Masque clés, jetons, mots de passe, nom d'utilisateur Windows, puuid et
/// Riot ID. `known` : valeurs sensibles connues de l'appelant. Dans le doute,
/// on masque trop.
pub fn scrub(text: &str, known: &[String]) -> String {
    let mut c: Vec<char> = text.chars().collect();
    let mut known: Vec<&String> = known
        .iter()
        .filter(|k| k.trim().chars().count() >= 3)
        .collect();
    // Le plus long d'abord : « Jean Dupont » avant « Jean ».
    known.sort_by_key(|k| std::cmp::Reverse(k.len()));
    for k in known {
        let needle: Vec<char> = k.trim().chars().map(lower).collect();
        replace_each(&mut c, |c, i| {
            starts(c, i, &needle).then(|| (i, i + needle.len(), MASK.into()))
        });
    }
    replace_each(&mut c, url_at);
    replace_each(&mut c, api_path_at);
    replace_each(&mut c, user_folder_at);
    replace_each(&mut c, field_at);
    replace_each(&mut c, long_token_at);
    replace_each(&mut c, riot_id_at);
    replace_each(&mut c, email_at);
    c.into_iter().collect()
}

fn lower(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}

fn starts(c: &[char], at: usize, needle: &[char]) -> bool {
    c.len() >= at + needle.len() && needle.iter().zip(&c[at..]).all(|(n, x)| lower(*x) == *n)
}

fn word(text: &str) -> Vec<char> {
    text.chars().collect()
}

/// Premier indice à partir de `from` dont le caractère vérifie `stop`.
fn until(c: &[char], from: usize, stop: impl Fn(char) -> bool) -> usize {
    (from..c.len()).find(|&i| stop(c[i])).unwrap_or(c.len())
}

/// Parcourt `c` ; `at` rend `(début, fin, remplacement)` pour ce qu'il masque.
fn replace_each(c: &mut Vec<char>, at: impl Fn(&[char], usize) -> Option<(usize, usize, String)>) {
    let mut i = 0;
    while i < c.len() {
        match at(c, i) {
            Some((start, end, with)) => {
                let with = word(&with);
                let next = start + with.len();
                c.splice(start..end, with);
                i = next.max(i + 1);
            }
            None => i += 1,
        }
    }
}

fn ends_link(x: char) -> bool {
    x.is_whitespace() || "\"'()<>,".contains(x)
}

/// Ce qui suit `/v1/<route>` peut nommer un joueur : retiré, comme la requête.
fn short_path(path: &str) -> String {
    let clean = path.split(['?', '#']).next().unwrap_or_default();
    let mut parts = clean.split('/').filter(|p| !p.is_empty());
    let kept: Vec<&str> = match parts.next() {
        Some("v1") => std::iter::once("v1").chain(parts.next()).collect(),
        Some("health") => vec!["health"],
        _ => Vec::new(),
    };
    let short = kept.iter().map(|p| format!("/{p}")).collect::<String>();
    let cut = short.len() < path.trim_end_matches('/').len();
    format!("{short}{}", if cut { "…" } else { "" })
}

/// Adresses : ni identifiants, ni hôte, ni paramètres. Un lien d'invitation
/// porte la clé : retiré en entier.
fn url_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    if !starts(c, i, &[':', '/', '/']) {
        return None;
    }
    let start = (0..i)
        .rev()
        .take_while(|&j| c[j].is_ascii_alphabetic())
        .last()?;
    let scheme: String = c[start..i].iter().map(|x| lower(*x)).collect();
    let end = until(c, i + 3, ends_link);
    if scheme == "hpl" {
        return Some((start, end, "<lien d'invitation>".into()));
    }
    let rest: String = c[i + 3..end].iter().collect();
    let path = rest.find('/').map_or("", |at| &rest[at..]);
    Some((start, end, format!("{scheme}://<hôte>{}", short_path(path))))
}

/// Un chemin `/v1/…` écrit sans adresse.
fn api_path_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    if !starts(c, i, &word("/v1/")) || (i > 0 && c[i - 1] == '>') {
        return None;
    }
    let end = until(c, i, ends_link);
    let path: String = c[i..end].iter().collect();
    let short = short_path(&path);
    (short != path).then_some((i, end, short))
}

/// `…\Users\<nom>\…` : le nom peut contenir des espaces.
fn user_folder_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    let sep = |x: char| x == '\\' || x == '/';
    if !sep(c[i]) {
        return None;
    }
    let folder = ["users", "home"]
        .into_iter()
        .find(|f| starts(c, i + 1, &word(f)))?;
    let after = i + 1 + folder.len();
    if !c.get(after).is_some_and(|x| sep(*x)) {
        return None;
    }
    let start = until(c, after, |x| !sep(x));
    let end = until(c, start, |x| sep(x) || "\"'<>|:\n\r".contains(x));
    (end > start).then(|| (start, end, "<utilisateur>".into()))
}

/// Noms de champs dont la valeur est masquée.
const FIELDS: [&str; 24] = [
    "x-hpl-key",
    "authorization",
    "password",
    "passwd",
    "mot de passe",
    "token",
    "secret",
    "api_key",
    "apikey",
    "access_key",
    "accesskey",
    "access key",
    "gamename",
    "game_name",
    "tagline",
    "tag_line",
    "puuid",
    "summonername",
    "summoner_name",
    "displayname",
    "display_name",
    "key",
    "basic",
    "bearer",
];

/// `champ: valeur`, `champ="valeur"`, `"champ":"valeur"`, `Basic valeur`.
fn field_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    let field = FIELDS.into_iter().find(|f| starts(c, i, &word(f)))?;
    let spaced = matches!(field, "basic" | "bearer" | "puuid");
    // « key » seul : seulement en mot entier (pas « hotkey »).
    if matches!(field, "key" | "basic" | "bearer") && i > 0 && c[i - 1].is_alphanumeric() {
        return None;
    }
    let mut at = i + field.chars().count();
    let mut assigned = false;
    while let Some(&x) = c.get(at) {
        match x {
            ':' | '=' => assigned = true,
            ' ' | '"' | '\'' | '\\' => {}
            _ => break,
        }
        at += 1;
    }
    if !(assigned || (spaced && at > i + field.len())) {
        return None;
    }
    let quoted = at > 0 && matches!(c[at - 1], '"' | '\'');
    let mut end = if quoted {
        until(c, at, |x| matches!(x, '"' | '\'' | '\\' | '\n'))
    } else {
        until(c, at, |x| x.is_whitespace() || "\"'&,;)}]".contains(x))
    };
    // `Authorization: Basic xxx` : le mot d'après est la valeur.
    let value: String = c[at..end].iter().map(|x| lower(*x)).collect();
    if value == "basic" || value == "bearer" {
        end = until(c, end + 1, |x| x.is_whitespace() || "\"'".contains(x));
    }
    let done = c[at..end].iter().collect::<String>() == MASK;
    (end > at && !done).then(|| (at, end, MASK.into()))
}

/// puuid, clés Riot, jetons : longues suites sans espace.
fn long_token_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    let part = |x: char| x.is_ascii_alphanumeric() || x == '-' || x == '_';
    if !part(c[i]) || (i > 0 && part(c[i - 1])) {
        return None;
    }
    let end = until(c, i, |x| !part(x));
    let run = &c[i..end];
    let mixed = run.iter().any(char::is_ascii_lowercase)
        && run.iter().any(char::is_ascii_uppercase)
        && run.iter().any(char::is_ascii_digit);
    let secret = run.len() >= 32 || (run.len() >= 16 && mixed) || starts(c, i, &word("rgapi-"));
    secret.then(|| (i, end, MASK.into()))
}

/// `Nom#TAG` (aussi `%23`) : le tag et jusqu'à 16 caractères de nom avant.
fn riot_id_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    let hash = if c[i] == '#' {
        1
    } else if starts(c, i, &word("%23")) {
        3
    } else {
        return None;
    };
    let tag = i + hash;
    let end = until(c, tag, |x| !x.is_alphanumeric());
    if !(2..=5).contains(&(end - tag)) {
        return None;
    }
    let name = |x: char| x.is_alphanumeric() || " ._".contains(x);
    let length = (0..i).rev().take(16).take_while(|&j| name(c[j])).count();
    (length > 0).then(|| (i - length, end, MASK.into()))
}

fn email_at(c: &[char], i: usize) -> Option<(usize, usize, String)> {
    if c[i] != '@' {
        return None;
    }
    let part = |x: char| x.is_alphanumeric() || "._+-".contains(x);
    let start = i - (0..i).rev().take_while(|&j| part(c[j])).count();
    let end = until(c, i + 1, |x| !part(x));
    (start < i && c[i + 1..end].contains(&'.')).then(|| (start, end, MASK.into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gone(input: &str, secrets: &[&str]) -> String {
        let out = scrub(input, &[]);
        for s in secrets {
            assert!(
                !out.to_lowercase().contains(&s.to_lowercase()),
                "{s:?} reste dans {out:?} (depuis {input:?})"
            );
        }
        out
    }

    #[test]
    fn windows_user_folders_are_masked() {
        for input in [
            r"C:\Users\Jean Dupont\AppData\Roaming\x.json illisible",
            r#"chemin: "C:\\Users\\Jean Dupont\\AppData""#,
            "c:/users/Jean Dupont/Downloads/a.log",
            r"D:\USERS\Jean Dupont",
            r"\\?\C:\Users\Jean Dupont\Videos",
            "/home/jean dupont/x",
        ] {
            let out = gone(input, &["jean", "dupont"]);
            assert!(out.contains("<utilisateur>"), "{out}");
        }
        assert!(scrub(r"C:\Users\Bob\AppData\a.json", &[]).ends_with(r"\AppData\a.json"));
    }

    #[test]
    fn keys_tokens_and_passwords_are_masked() {
        gone(
            "RGAPI-12345678-abcd-abcd-abcd-1234567890ab",
            &["12345678", "1234567890ab"],
        );
        gone("x-hpl-key: hunter2", &["hunter2"]);
        gone("--remoting-auth-token=Ab3xyz", &["Ab3xyz"]);
        gone(r#"password: "p4ss""#, &["p4ss"]);
        gone("mot de passe = p4ss", &["p4ss"]);
        gone("Authorization: Basic cmlvdDpwYXNz", &["cmlvdDpwYXNz"]);
        gone(r#"{"accessKey":"abc123"}"#, &["abc123"]);
        gone("access_key=abc123&x=1", &["abc123"]);
        gone("jeton aB3dE6gH9jK2mN5pQ8 expiré", &["aB3dE6gH9jK2mN5pQ8"]);
        gone(
            "hpl://join?server=http%3A%2F%2Fx&key=sesame",
            &["sesame", "server="],
        );
    }

    #[test]
    fn puuids_and_riot_ids_are_masked() {
        let puuid = "a".repeat(30) + "-_" + &"Z".repeat(46);
        gone(&format!("puuid {puuid} introuvable"), &[&puuid]);
        gone(r#"{"puuid":"court-puuid"}"#, &["court-puuid"]);
        gone(
            "ami Hide on bush#KR1 en partie",
            &["hide on bush", "bush", "KR1"],
        );
        gone("Élodie#ÉUW", &["lodie", "ÉUW"]);
        gone("name%23EUW", &["name", "EUW"]);
        gone(
            r#"RiotId { game_name: "Faker", tag_line: "T1" }"#,
            &["faker", "\"T1\""],
        );
        gone(
            r#"{"gameName":"Faker","tagLine":"KR","summonerName":"Vieux Nom"}"#,
            &["faker", "vieux"],
        );
        gone(
            "error sending request for url (http://100.1.2.3:8787/v1/profile/Hide%20on%20bush/KR1?x=1)",
            &["hide", "bush", "KR1", "100.1.2.3"],
        );
        gone("GET /v1/live/abc-def-puuid/loading", &["abc-def"]);
        gone("wss://riot:s3cret@127.0.0.1:5000/", &["s3cret"]);
        gone("contact jean.d@exemple.fr", &["jean.d", "exemple.fr"]);
    }

    #[test]
    fn known_values_are_masked_whatever_the_case() {
        let out = scrub(
            "PC-DE-JEAN : sesame",
            &["pc-de-jean".into(), "SESAME".into(), "a".into()],
        );
        assert_eq!(out, "<masqué> : <masqué>");
    }

    #[test]
    fn ordinary_log_lines_stay_readable() {
        for line in [
            "2026-12-23T10:00:00.123456Z ERROR hpl_lcu::connection: lcu websocket connect timed out",
            "2026-12-23T10:00:00Z  WARN hpl_app: import runes failed: 500 Internal Server Error",
            "HPL 0.58.0 démarre",
            "Data Dragon 16.24.1 chargé",
        ] {
            assert_eq!(scrub(line, &[]), line);
        }
        let out = scrub("for url (http://srv:8787/v1/home?tier=ALL)", &[]);
        assert_eq!(out, "for url (http://<hôte>/v1/home…)");
    }

    #[test]
    fn head_and_tail_never_cut_a_character() {
        assert_eq!(head("éé", 3), "é");
        assert_eq!(tail("éé", 3), "é");
        assert_eq!(head("ab", 9), "ab");
        assert_eq!(tail("ab", 9), "ab");
    }
}
