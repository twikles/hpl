//! « Signaler un problème » : contenu filtré, remontée limitée, envoi.

use hpl_lcu::report::{build, previous_crash, recent_logs, secrets, with_crash, ErrorWatch};
use hpl_lcu::MetaClient;
use hpl_shared::{
    LinkedAccount, ProfileErrorKind, Report, ReportKind, RiotId, Settings, API_KEY_HEADER,
};
use std::sync::{Arc, RwLock};
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn settings() -> Settings {
    let id = RiotId {
        game_name: "Lavande".into(),
        tag_line: "EUW".into(),
    };
    Settings {
        access_key: "sesame".into(),
        my_riot_id: "Autre Compte#1234".into(),
        accounts: vec![LinkedAccount {
            riot_id: id,
            puuid: "puuid-de-lavande".into(),
            region: "EUW1".into(),
            profile_icon_id: 1,
            summoner_level: 1,
            last_used_ms: 0,
            origin: hpl_shared::AccountOrigin::Manual,
        }],
        ..Settings::default()
    }
}

#[test]
fn what_leaves_holds_none_of_the_machine_secrets() {
    let known = secrets(&settings(), &["Jeannot".into(), "PC-JEANNOT".into()]);
    let text = "Lavande puuid-de-lavande Autre Compte sesame jeannot pc-jeannot";
    let report = build(ReportKind::Manual, "0.58.0", text, text, &known);
    for part in [&report.description, &report.logs] {
        for secret in ["avande", "compte", "sesame", "eannot"] {
            assert!(!part.to_lowercase().contains(secret), "{part}");
        }
    }
    assert_eq!(report.version, "0.58.0");
    assert_eq!(report.kind, ReportKind::Manual);
}

#[test]
fn the_report_is_bounded_and_keeps_the_newest_lines() {
    let logs = format!("{}dernière ligne\n", "vieille ligne\n".repeat(10_000));
    let report = build(ReportKind::Auto, "1", &"é ".repeat(5_000), &logs, &[]);
    assert!(report.description.len() <= 2_000);
    assert!(report.logs.len() <= 32 * 1024);
    assert!(report.logs.ends_with("dernière ligne\n"));
    assert!(report.logs.starts_with("vieille ligne\n"), "whole lines");
}

#[test]
fn recent_logs_reads_the_newest_files_only() {
    let dir = std::env::temp_dir().join(format!("hpl-report-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for (name, text) in [
        ("hpl.2026-12-21.log", "avant-hier\n"),
        ("hpl.2026-12-22.log", "hier\n"),
        ("hpl.2026-12-23.log", "aujourd'hui\n"),
        ("autre.txt", "non\n"),
    ] {
        std::fs::write(dir.join(name), text).unwrap();
    }
    let text = recent_logs(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(text, "hier\naujourd'hui\n");
    assert_eq!(recent_logs(&dir), "");
}

fn line(at: &str, level: &str, message: &str) -> String {
    format!("2026-12-23T10:{at}.000000Z {level} hpl_app: {message}\n")
}

#[test]
fn only_new_errors_are_sent_and_not_too_often() {
    let mut logs = line("00:00", "ERROR", "d'une autre fois");
    let mut watch = ErrorWatch::new(&logs);
    assert_eq!(watch.pending(&logs, 0), None);
    logs += &line("01:00", " WARN", "rien de grave");
    assert_eq!(watch.pending(&logs, 10), None);
    logs += &line("02:00", "ERROR", "boum");
    let sent = watch.pending(&logs, 20).unwrap();
    assert!(sent.contains("boum") && !sent.contains("autre fois") && !sent.contains("grave"));
    assert_eq!(watch.pending(&logs, 30), None, "already sent");

    // The same error again never leaves twice.
    logs += &line("03:00", "ERROR", "boum");
    assert_eq!(watch.pending(&logs, 10_000), None);

    // A new one waits for its turn, then leaves.
    logs += &line("04:00", "ERROR", "crac");
    assert!(watch.pending(&logs, 10_010).is_some());
    logs += &line("05:00", "ERROR", "plouf");
    assert_eq!(watch.pending(&logs, 10_100), None, "15 minutes apart");
    assert!(watch.pending(&logs, 11_000).unwrap().contains("plouf"));
}

#[test]
fn at_most_five_automatic_reports_a_day() {
    let mut logs = String::new();
    let mut watch = ErrorWatch::new(&logs);
    let mut sent = 0;
    for i in 0..10u64 {
        logs += &line(&format!("{i:02}:00"), "ERROR", &format!("erreur {i}"));
        sent += u32::from(watch.pending(&logs, 1_000 * (i + 1)).is_some());
    }
    assert_eq!(sent, 5);
    assert!(watch.pending(&logs, 100_000).is_some(), "the next day");
}

fn client(url: &str) -> MetaClient {
    MetaClient::new(Arc::new(RwLock::new(Settings {
        server_url: url.into(),
        access_key: "sesame".into(),
        ..Settings::default()
    })))
}

#[tokio::test]
async fn a_report_is_posted_with_the_key() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/reports"))
        .and(header(API_KEY_HEADER, "sesame"))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let report = Report {
        description: "x".into(),
        ..Report::default()
    };
    client(&server.uri()).send_report(&report).await.unwrap();
}

#[tokio::test]
async fn refusals_say_why() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let c = client(&server.uri());
    assert_eq!(
        c.send_report(&Report::default()).await,
        Err(ProfileErrorKind::NotFound),
        "older server"
    );
    assert_eq!(
        client("http://127.0.0.1:1")
            .send_report(&Report::default())
            .await,
        Err(ProfileErrorKind::Unreachable)
    );
}

const START: &str = "2026-12-23T10:00:00.1Z  INFO hpl: HPL 0.67.0 démarre\n";
const PANIC: &str =
    "2026-12-23T10:05:00.1Z ERROR hpl::commands::report: panique : panicked at src/a.rs:1:2: boum\n";

#[test]
fn a_panic_of_the_previous_run_is_found() {
    let logs = format!("{START}{PANIC}{START}");
    assert_eq!(previous_crash(&logs).as_deref(), Some(PANIC.trim_end()));
    // Its start line may be further back than what was read.
    assert!(previous_crash(&format!("{PANIC}{START}")).is_some());
}

#[test]
fn older_crashes_and_the_running_one_are_not() {
    for logs in [
        String::new(),
        START.to_string(),
        PANIC.to_string(),
        format!("{START}{PANIC}{START}{START}"),
        format!("{START}{START}{PANIC}"),
        // An ordinary error is not a crash.
        format!("{START}2026-12-23T10:05:00Z ERROR hpl: interface : panique : boum\n{START}"),
    ] {
        assert_eq!(previous_crash(&logs), None, "{logs}");
    }
}

#[test]
fn an_attached_crash_leaves_scrubbed_and_survives_the_size_limit() {
    let logs = "une ligne\n".repeat(10_000);
    let crash = "panique : C:\\Users\\Jeannot\\x Lavande";
    let known = vec!["Lavande".to_string()];
    let report = build(
        ReportKind::Manual,
        "1",
        "d",
        &with_crash(&logs, crash),
        &known,
    );
    assert!(report.logs.contains("panique : "), "kept at the end");
    assert!(!report.logs.contains("Jeannot") && !report.logs.contains("Lavande"));
}
