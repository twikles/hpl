mod support;

use hpl_lcu::{spawn_connection, Discover, LcuCredentials, LcuEvent};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use support::fake_lcu::FakeLcu;
use tokio::sync::mpsc::Receiver;
use tokio_util::sync::CancellationToken;

const POLL: Duration = Duration::from_millis(50);
const WAIT: Duration = Duration::from_secs(5);

type Slot = Arc<Mutex<Option<LcuCredentials>>>;

fn discover_from(slot: Slot) -> Discover {
    Arc::new(move || {
        let c = slot.lock().unwrap().clone();
        Box::pin(async move { c })
    })
}

async fn next(rx: &mut Receiver<LcuEvent>) -> LcuEvent {
    tokio::time::timeout(WAIT, rx.recv())
        .await
        .expect("timed out waiting for event")
        .expect("channel closed")
}

#[tokio::test]
async fn connects_and_forwards_pushed_update() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot), POLL, cancel.clone());

    let LcuEvent::Connected(client) = next(&mut rx).await else {
        panic!("expected Connected");
    };
    assert_eq!(client.credentials(), &fake.creds);
    // No session on the fake: initial GET is 404.
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));

    // Connected is emitted right after the subscribe frame is sent, so the fake
    // may not have registered it yet: retry the push (bounded) until it arrives.
    let data = json!({"localPlayerCellId": 3});
    let mut got = None;
    for _ in 0..50 {
        fake.push("/lol-champ-select/v1/session", "Update", data.clone());
        if let Ok(Some(ev)) = tokio::time::timeout(Duration::from_millis(100), rx.recv()).await {
            got = Some(ev);
            break;
        }
    }
    match got {
        Some(LcuEvent::Session(Some(v))) => assert_eq!(v, data),
        other => panic!("unexpected {other:?}"),
    }

    fake.push("/lol-champ-select/v1/session", "Delete", Value::Null);
    loop {
        match next(&mut rx).await {
            LcuEvent::Session(None) => break,
            LcuEvent::Session(Some(_)) => {} // duplicate of a retried push
            other => panic!("unexpected {other:?}"),
        }
    }
    cancel.cancel();
    fake.stop().await;
}

#[tokio::test]
async fn initial_session_is_emitted_when_present() {
    let fake = FakeLcu::start().await;
    let session = json!({"gameId": 5});
    fake.state.lock().unwrap().session = Some(session.clone());
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot), POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    match next(&mut rx).await {
        LcuEvent::Session(Some(v)) => assert_eq!(v, session),
        other => panic!("unexpected {other:?}"),
    }
    cancel.cancel();
    fake.stop().await;
}

#[tokio::test]
async fn reconnects_after_client_restart_with_new_credentials() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot.clone()), POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));

    let old_creds = fake.creds.clone();
    // Client goes away: nothing to discover.
    *slot.lock().unwrap() = None;
    fake.stop().await;
    assert!(matches!(next(&mut rx).await, LcuEvent::Disconnected));

    // Client comes back with a new port and password.
    let fake2 = FakeLcu::start().await;
    assert_ne!(fake2.creds, old_creds);
    *slot.lock().unwrap() = Some(fake2.creds.clone());
    let LcuEvent::Connected(client) = next(&mut rx).await else {
        panic!("expected Connected");
    };
    assert_eq!(client.credentials(), &fake2.creds);
    cancel.cancel();
    fake2.stop().await;
}

#[tokio::test]
async fn cancel_stops_the_task_and_closes_the_channel() {
    let slot: Slot = Arc::new(Mutex::new(None));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot), POLL, cancel.clone());
    cancel.cancel();
    let r = tokio::time::timeout(WAIT, rx.recv())
        .await
        .expect("timeout");
    assert!(r.is_none());
}

#[tokio::test]
async fn dropping_the_receiver_stops_the_task() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let rx = spawn_connection(discover_from(slot), POLL, cancel.clone());
    drop(rx);
    // Not observable directly; the task must not panic or hang the runtime.
    tokio::time::sleep(Duration::from_millis(200)).await;
    fake.stop().await;
}
