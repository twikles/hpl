//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

mod catalog;
mod invite;
mod lcu_state;
mod meta;
mod profile;
mod settings;
mod stats;

pub use catalog::*;
pub use invite::*;
pub use lcu_state::*;
pub use meta::*;
pub use profile::*;
pub use settings::*;
pub use stats::*;
