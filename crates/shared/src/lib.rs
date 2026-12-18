//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

mod catalog;
mod lcu_state;
mod profile;
mod settings;
mod stats;

pub use catalog::*;
pub use lcu_state::*;
pub use profile::*;
pub use settings::*;
pub use stats::*;
