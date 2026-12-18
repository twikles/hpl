//! Own solo/duo tier read from the (fake) League client.
mod support;

use hpl_lcu::{fetch_solo_tier, LcuClient};
use hpl_shared::Tier;
use serde_json::json;
use support::fake_lcu::FakeLcu;

#[tokio::test]
async fn reads_the_solo_queue_tier() {
    let fake = FakeLcu::start().await;
    fake.state.lock().unwrap().ranked_stats = Some(json!({
        "queueMap": {
            "RANKED_FLEX_SR": {"tier": "DIAMOND", "division": "I"},
            "RANKED_SOLO_5x5": {"tier": "GOLD", "division": "II"}
        }
    }));
    let client = LcuClient::new(&fake.creds);
    assert_eq!(fetch_solo_tier(&client).await.unwrap(), Some(Tier::Gold));
    fake.stop().await;
}

#[tokio::test]
async fn unavailable_is_an_error_and_unranked_is_none() {
    let fake = FakeLcu::start().await;
    let client = LcuClient::new(&fake.creds);
    // 404: the endpoint is not ready (client still loading). Not « unranked ».
    assert!(fetch_solo_tier(&client).await.is_err());
    fake.state.lock().unwrap().ranked_stats = Some(json!({
        "queueMap": {"RANKED_SOLO_5x5": {"tier": "", "division": "NA"}}
    }));
    assert_eq!(fetch_solo_tier(&client).await.unwrap(), None);
    fake.stop().await;
}
