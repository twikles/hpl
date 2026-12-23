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

/// Credentials of the client process they were read from: they only change
/// when it restarts, so PowerShell runs once per client.
#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Kept(Option<(u32, LcuCredentials)>);

#[cfg_attr(not(windows), allow(dead_code))]
impl Kept {
    /// `process`: the running client, `None` when it is closed.
    fn of(&mut self, process: Option<u32>) -> Option<LcuCredentials> {
        let same = matches!((&self.0, process), (Some((was, _)), Some(now)) if *was == now);
        if !same {
            self.0 = None;
        }
        self.0.as_ref().map(|(_, creds)| creds.clone())
    }

    fn keep(&mut self, process: u32, creds: LcuCredentials) {
        self.0 = Some((process, creds));
    }
}

/// Executable whose command line carries the LCU port and token.
const UX_PROCESS: &str = "LeagueClientUx.exe";

/// Name of a process entry (`szExeFile`, NUL-terminated UTF-16).
#[cfg_attr(not(windows), allow(dead_code))]
fn exe_name(raw: &[u16]) -> String {
    let len = raw.iter().position(|&c| c == 0).unwrap_or(raw.len());
    String::from_utf16_lossy(&raw[..len])
}

#[cfg_attr(not(windows), allow(dead_code))]
fn is_ux_process(name: &str) -> bool {
    name.eq_ignore_ascii_case(UX_PROCESS)
}

/// Cheap check (Toolhelp32 snapshot, no child process) that the League
/// client UI is running, so PowerShell only starts when it is.
#[cfg(windows)]
fn ux_process() -> Option<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    // SAFETY: plain Win32 calls; the snapshot handle is checked and always
    // closed, and `entry` is a zeroed POD struct with dwSize set as required.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            // Can't tell: let the full query decide (0 is never a client).
            return Some(0);
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = None;
        let mut ok = Process32FirstW(snapshot, &mut entry) != 0;
        while ok {
            if is_ux_process(&exe_name(&entry.szExeFile)) {
                found = Some(entry.th32ProcessID);
                break;
            }
            ok = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
        found
    }
}

/// Finds the credentials of a running client. Windows only; `None` elsewhere.
/// While League is closed this costs one process snapshot, no PowerShell; while
/// it runs, PowerShell is started once per client process.
#[cfg(windows)]
pub async fn discover_credentials() -> Option<LcuCredentials> {
    static KEPT: std::sync::Mutex<Kept> = std::sync::Mutex::new(Kept(None));
    let kept = || KEPT.lock().unwrap_or_else(|e| e.into_inner());
    let process = tokio::task::spawn_blocking(ux_process)
        .await
        .unwrap_or(Some(0));
    let known = kept().of(process);
    let process = process?;
    if known.is_some() {
        return known;
    }
    let (creds, from_process) = read_credentials().await?;
    // The lockfile fallback may be stale: read again next time.
    if from_process && process != 0 {
        kept().keep(process, creds.clone());
    }
    Some(creds)
}

/// A stuck WMI must not freeze the connection loop.
#[cfg(windows)]
const QUERY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// The credentials, and whether they come from the process itself.
#[cfg(windows)]
async fn read_credentials() -> Option<(LcuCredentials, bool)> {
    // CREATE_NO_WINDOW: avoid flashing a console window from the GUI process.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = tokio::process::Command::new("powershell");
    command
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .args([
            "-NoProfile",
            "-Command",
            "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\").CommandLine",
        ]);
    if let Ok(Ok(output)) = tokio::time::timeout(QUERY_TIMEOUT, command.output()).await {
        let text = String::from_utf8_lossy(&output.stdout);
        if let Some(creds) = parse_process_args(&text) {
            return Some((creds, true));
        }
    }
    let content = tokio::fs::read_to_string(r"C:\Riot Games\League of Legends\lockfile")
        .await
        .ok()?;
    parse_lockfile(&content).map(|creds| (creds, false))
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

    #[test]
    fn exe_name_stops_at_nul_and_matches_case_insensitively() {
        let mut raw = [0u16; 260];
        for (i, c) in "leagueclientux.EXE".encode_utf16().enumerate() {
            raw[i] = c;
        }
        let name = exe_name(&raw);
        assert_eq!(name, "leagueclientux.EXE");
        assert!(is_ux_process(&name));
        assert!(!is_ux_process("LeagueClient.exe"));
        assert!(!is_ux_process("LeagueClientUxRender.exe"));
        let full: Vec<u16> = "a.exe".encode_utf16().collect();
        assert_eq!(exe_name(&full), "a.exe", "no NUL: whole buffer");
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn discover_is_none_off_windows() {
        assert!(discover_credentials().await.is_none());
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;

    #[test]
    fn credentials_are_kept_for_the_same_client_process_only() {
        let creds = LcuCredentials {
            port: 5,
            password: "p".into(),
        };
        let mut kept = Kept::default();
        assert_eq!(kept.of(Some(10)), None);
        kept.keep(10, creds.clone());
        assert_eq!(kept.of(Some(10)), Some(creds.clone()));
        // Restarted client: new process, new port and token.
        assert_eq!(kept.of(Some(11)), None);
        kept.keep(11, creds.clone());
        // Closed: forgotten, even if the same number comes back.
        assert_eq!(kept.of(None), None);
        assert_eq!(kept.of(Some(11)), None);
    }
}
