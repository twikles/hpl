mod support;

use hpl_lcu::{spawn_connection, Discover, LcuCredentials, LcuEvent};
use hpl_shared::GameflowPhase;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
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
    assert!(matches!(next(&mut rx).await, LcuEvent::Gameflow { .. }));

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

/// Margin on top of 2 poll cycles for the TLS + WebSocket handshake. Generous
/// for a loaded CI; it still proves the reconnect follows the poll delay (a
/// stuck or backed-off reconnect would take seconds more), and the hot-spin
/// bound above stays tied to elapsed time.
const HANDSHAKE_MARGIN: Duration = Duration::from_secs(2);

#[tokio::test]
async fn reconnects_after_client_restart_with_new_credentials() {
    let fake = FakeLcu::start().await;
    let old_creds = fake.creds.clone();
    let slot: Slot = Arc::new(Mutex::new(Some(old_creds.clone())));
    let calls = Arc::new(AtomicUsize::new(0));
    let discover: Discover = {
        let slot = slot.clone();
        let calls = calls.clone();
        Arc::new(move || {
            calls.fetch_add(1, Ordering::SeqCst);
            let c = slot.lock().unwrap().clone();
            Box::pin(async move { c })
        })
    };
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover, POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));

    // Client goes away but the stale credentials are still discoverable
    // (stale lockfile): the old port refuses connections.
    fake.stop().await;
    assert!(matches!(next(&mut rx).await, LcuEvent::Disconnected));

    // Several poll cycles with stale creds: no Connected, no hot spin.
    let before = calls.load(Ordering::SeqCst);
    let window = POLL * 10;
    let started = Instant::now();
    assert!(tokio::time::timeout(window, rx.recv()).await.is_err());
    let made = calls.load(Ordering::SeqCst) - before;
    let max = (started.elapsed().as_millis() / POLL.as_millis()) as usize + 2;
    assert!(made <= max, "discover called {made} times, max {max}");

    // Client comes back with a new port and password.
    let fake2 = FakeLcu::start().await;
    assert_ne!(fake2.creds, old_creds);
    *slot.lock().unwrap() = Some(fake2.creds.clone());
    let swapped = Instant::now();
    let LcuEvent::Connected(client) = next(&mut rx).await else {
        panic!("expected Connected");
    };
    let took = swapped.elapsed();
    assert!(
        took <= POLL * 2 + HANDSHAKE_MARGIN,
        "reconnect took {took:?}"
    );
    assert_eq!(client.credentials(), &fake2.creds);
    cancel.cancel();
    fake2.stop().await;
}

/// Waits until the task has dropped its clone of `slot` (it owns `discover`).
async fn wait_task_ended(slot: &Slot) {
    tokio::time::timeout(WAIT, async {
        while Arc::strong_count(slot) > 1 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("task did not stop");
}

#[tokio::test]
async fn cancel_stops_the_task_and_closes_the_channel() {
    let slot: Slot = Arc::new(Mutex::new(None));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot.clone()), POLL, cancel.clone());
    cancel.cancel();
    let r = tokio::time::timeout(WAIT, rx.recv())
        .await
        .expect("timeout");
    assert!(r.is_none());
    wait_task_ended(&slot).await;
}

#[tokio::test]
async fn dropping_the_receiver_while_polling_stops_the_task() {
    let slot: Slot = Arc::new(Mutex::new(None));
    let cancel = CancellationToken::new();
    let rx = spawn_connection(discover_from(slot.clone()), POLL, cancel);
    drop(rx);
    wait_task_ended(&slot).await;
}

#[tokio::test]
async fn dropping_the_receiver_after_connected_stops_the_task() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot.clone()), POLL, cancel);
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));
    // The task is now parked in the read loop.
    drop(rx);
    wait_task_ended(&slot).await;
    fake.stop().await;
}

#[tokio::test]
async fn cancel_is_prompt_while_blocked_on_a_full_channel() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot.clone()), POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));

    // Never consume again: push until the channel (capacity 32) is full and
    // the task is blocked sending (pushes before the subscription lands are lost).
    let deadline = Instant::now() + WAIT;
    while rx.len() < 32 {
        assert!(Instant::now() < deadline, "channel never filled");
        for _ in 0..20 {
            fake.push("/lol-champ-select/v1/session", "Update", json!({"n": 1}));
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // Let the task pick up one more frame and block on send.
    for _ in 0..5 {
        fake.push("/lol-champ-select/v1/session", "Update", json!({"n": 2}));
    }
    tokio::time::sleep(Duration::from_millis(100)).await;

    cancel.cancel();
    wait_task_ended(&slot).await;
    fake.stop().await;
}

fn gameflow_session(queue_id: u32) -> Value {
    json!({"phase": "ChampSelect", "gameData": {"queue": {"id": queue_id}}})
}

/// Pushes `event` until a `Gameflow` event with `phase` shows up (the push can
/// race the subscribe frame, so retry, bounded).
async fn push_phase_until_seen(
    fake: &FakeLcu,
    rx: &mut Receiver<LcuEvent>,
    phase: &str,
) -> LcuEvent {
    for _ in 0..50 {
        fake.push("/lol-gameflow/v1/gameflow-phase", "Update", json!(phase));
        if let Ok(Some(ev)) = tokio::time::timeout(Duration::from_millis(100), rx.recv()).await {
            return ev;
        }
    }
    panic!("no event for phase {phase}");
}

#[tokio::test]
async fn initial_gameflow_phase_and_queue_are_emitted() {
    let fake = FakeLcu::start().await;
    {
        let mut st = fake.state.lock().unwrap();
        st.gameflow_phase = Some("Lobby".into());
        st.gameflow_session = Some(gameflow_session(450));
    }
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot), POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));
    match next(&mut rx).await {
        LcuEvent::Gameflow { phase, queue_id } => {
            assert_eq!(phase, GameflowPhase::Lobby);
            assert_eq!(queue_id, Some(450));
        }
        other => panic!("unexpected {other:?}"),
    }
    cancel.cancel();
    fake.stop().await;
}

#[tokio::test]
async fn pushed_phases_arrive_in_order_with_the_queue_and_unknown_ones_do_not_panic() {
    let fake = FakeLcu::start().await;
    let slot: Slot = Arc::new(Mutex::new(Some(fake.creds.clone())));
    let cancel = CancellationToken::new();
    let mut rx = spawn_connection(discover_from(slot), POLL, cancel.clone());
    assert!(matches!(next(&mut rx).await, LcuEvent::Connected(_)));
    assert!(matches!(next(&mut rx).await, LcuEvent::Session(None)));
    // No gameflow session on the fake: initial phase is "None", queue unknown.
    assert!(matches!(
        next(&mut rx).await,
        LcuEvent::Gameflow {
            phase: GameflowPhase::Idle,
            queue_id: None
        }
    ));

    fake.state.lock().unwrap().gameflow_session = Some(gameflow_session(420));
    match push_phase_until_seen(&fake, &mut rx, "ReadyCheck").await {
        LcuEvent::Gameflow { phase, queue_id } => {
            assert_eq!(phase, GameflowPhase::ReadyCheck);
            assert_eq!(queue_id, Some(420));
        }
        other => panic!("unexpected {other:?}"),
    }
    fake.push(
        "/lol-gameflow/v1/gameflow-phase",
        "Update",
        json!("GameStart"),
    );
    // Skip duplicates of the retried ReadyCheck push.
    loop {
        match next(&mut rx).await {
            LcuEvent::Gameflow {
                phase: GameflowPhase::ReadyCheck,
                ..
            } => {}
            LcuEvent::Gameflow { phase, .. } => {
                assert_eq!(phase, GameflowPhase::Other("GameStart".into()));
                break;
            }
            other => panic!("unexpected {other:?}"),
        }
    }
    fake.push("/lol-gameflow/v1/gameflow-phase", "Update", json!("None"));
    match next(&mut rx).await {
        LcuEvent::Gameflow { phase, queue_id } => {
            assert_eq!(phase, GameflowPhase::Idle);
            assert_eq!(queue_id, None);
        }
        other => panic!("unexpected {other:?}"),
    }
    cancel.cancel();
    fake.stop().await;
}
