//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

mod catalog;
mod champion;
mod invite;
mod ladder;
mod lcu_state;
mod live;
mod meta;
mod profile;
mod recap;
mod settings;
mod stats;

pub use catalog::*;
pub use champion::*;
pub use invite::*;
pub use ladder::*;
pub use lcu_state::*;
pub use live::*;
pub use meta::*;
pub use profile::*;
pub use recap::*;
pub use settings::*;
pub use stats::*;
