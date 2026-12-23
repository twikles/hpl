//! `champion_mastery` against the fake League client.

mod support;

use hpl_lcu::{champion_mastery, LcuClient};
use serde_json::json;
use support::fake_lcu::FakeLcu;

#[tokio::test]
async fn mastery_is_read_from_the_local_client_and_empty_when_it_cannot_be() {
    let fake = FakeLcu::start().await;
    let client = LcuClient::new(&fake.creds);
    // A client without the endpoint: nothing, no error.
    assert!(champion_mastery(&client).await.is_empty());
    fake.state.lock().unwrap().mastery = Some(json!([
        {"championId": 103, "championLevel": 12, "championPoints": 250000}
    ]));
    let read = champion_mastery(&client).await;
    assert_eq!(read.len(), 1);
    assert_eq!(
        (read[0].champion_id, read[0].level, read[0].points),
        (103, 12, 250_000)
    );
    fake.stop().await;
}
