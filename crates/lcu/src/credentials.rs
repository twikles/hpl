//! Discovery of the League Client port and password.

/// Port and auth token of a running League Client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LcuCredentials {
    pub port: u16,
    pub password: String,
}

/// Parses a lockfile: `LeagueClient:pid:port:password:https`.
pub fn parse_lockfile(content: &str) -> Option<LcuCredentials> {
    let parts: Vec<&str> = content.trim().split(':').collect();
    if parts.len() < 5 {
        return None;
    }
    let port = parts[2].parse::<u16>().ok()?;
    let password = parts[3];
    if port == 0 || password.is_empty() {
        return None;
    }
    Some(LcuCredentials {
        port,
        password: password.to_string(),
    })
}

/// Parses a `LeagueClientUx` command line (`--app-port=N --remoting-auth-token=T`,
/// each argument optionally wrapped in double quotes).
pub fn parse_process_args(cmdline: &str) -> Option<LcuCredentials> {
    let mut port = None;
    let mut token = None;
    for raw in cmdline.split_whitespace() {
        let arg = raw.trim_matches('"');
        if let Some(v) = arg.strip_prefix("--app-port=") {
            port = v.trim_matches('"').parse::<u16>().ok();
        } else if let Some(v) = arg.strip_prefix("--remoting-auth-token=") {
            let v = v.trim_matches('"');
            if !v.is_empty() {
                token = Some(v.to_string());
            }
        }
    }
    match (port, token) {
        (Some(port), Some(password)) if port != 0 => Some(LcuCredentials { port, password }),
        _ => None,
    }
}

/// Finds the credentials of a running client. Windows only; `None` elsewhere.
#[cfg(windows)]
pub async fn discover_credentials() -> Option<LcuCredentials> {
    // CREATE_NO_WINDOW: avoid flashing a console window from the GUI process.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = tokio::process::Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-Command",
            "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\").CommandLine",
        ])
        .output()
        .await
        .ok();
    if let Some(output) = output {
        let text = String::from_utf8_lossy(&output.stdout);
        if let Some(creds) = parse_process_args(&text) {
            return Some(creds);
        }
    }
    let content = tokio::fs::read_to_string(r"C:\Riot Games\League of Legends\lockfile")
        .await
        .ok()?;
    parse_lockfile(&content)
}

/// Finds the credentials of a running client. Windows only; `None` elsewhere.
#[cfg(not(windows))]
pub async fn discover_credentials() -> Option<LcuCredentials> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lockfile_ok() {
        let c = parse_lockfile("LeagueClient:1234:54321:abc:https").unwrap();
        assert_eq!(c.port, 54321);
        assert_eq!(c.password, "abc");
    }

    #[test]
    fn lockfile_malformed() {
        assert!(parse_lockfile("").is_none());
        assert!(parse_lockfile("LeagueClient:1:notaport:abc:https").is_none());
        assert!(parse_lockfile("LeagueClient:1:2:3").is_none());
        assert!(parse_lockfile("LeagueClient:1:2::https").is_none());
    }

    #[test]
    fn process_args_quoted_windows() {
        let cmd = r#""C:\Riot Games\League of Legends\LeagueClientUx.exe" "--riotclient-auth-token=zzz" "--riotclient-app-port=50000" "--app-port=61234" "--remoting-auth-token=abc" "--region=EUW""#;
        let c = parse_process_args(cmd).unwrap();
        assert_eq!(c.port, 61234);
        assert_eq!(c.password, "abc");
    }

    #[test]
    fn process_args_unquoted_with_dash_and_underscore() {
        let c = parse_process_args(
            "LeagueClientUx.exe --app-port=5000 --remoting-auth-token=Ab-c_D-9_x",
        )
        .unwrap();
        assert_eq!(c.port, 5000);
        assert_eq!(c.password, "Ab-c_D-9_x");
    }

    #[test]
    fn process_args_quoted_with_dash_and_underscore() {
        let c = parse_process_args(r#""--app-port=7" "--remoting-auth-token=a-b_c""#).unwrap();
        assert_eq!(c.password, "a-b_c");
    }

    #[test]
    fn process_args_malformed() {
        assert!(parse_process_args("").is_none());
        assert!(parse_process_args("--app-port=12").is_none());
        assert!(parse_process_args("--remoting-auth-token=abc").is_none());
        assert!(parse_process_args("--app-port=x --remoting-auth-token=abc").is_none());
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn discover_is_none_off_windows() {
        assert!(discover_credentials().await.is_none());
    }
}
