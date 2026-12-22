//! Callers without an access key (`OPEN_ACCESS=true`): the budgets all of
//! them share, and the mark that follows their request down to the Riot
//! client. Anything that runs outside [`scope`] (key holders, crawler,
//! background tasks) is not a guest.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use crate::config::AnonLimits;
use crate::live::players::CallBudget;

const RIOT_WINDOW: Duration = Duration::from_secs(120);
const DAY: Duration = Duration::from_secs(24 * 3600);

pub struct Guests {
    /// Riot calls made on behalf of all keyless requests together.
    pub riot: CallBudget,
    /// Players a keyless request may newly add to the LP tracking.
    pub tracking: CallBudget,
    /// Players whose season import a keyless request may newly ask for.
    pub seasons: CallBudget,
    /// Season imports keyless requests may cancel (it drops the games).
    pub cancels: CallBudget,
}

impl Guests {
    pub fn new(limits: AnonLimits) -> Self {
        let daily = |n: u32| CallBudget::new(DAY, n as usize);
        Self {
            riot: CallBudget::new(RIOT_WINDOW, limits.riot_per_2min as usize),
            tracking: daily(limits.new_tracked_per_day),
            seasons: daily(limits.new_seasons_per_day),
            cancels: daily(limits.cancels_per_day),
        }
    }
}

tokio::task_local! {
    static CURRENT: Arc<Guests>;
}

/// Runs `f`, the handling of a keyless request.
pub async fn scope<F: Future>(guests: Arc<Guests>, f: F) -> F::Output {
    CURRENT.scope(guests, f).await
}

/// The shared budgets when the current task serves a keyless request. Not
/// carried into spawned or blocking tasks: read it before leaving the task.
pub fn current() -> Option<Arc<Guests>> {
    CURRENT.try_with(Arc::clone).ok()
}
