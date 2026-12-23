//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

mod catalog;
mod champion;
mod collection;
mod counters;
mod details;
mod devices;
mod draft;
mod friends;
mod invite;
mod ladder;
mod language;
mod lcu_state;
mod live;
mod meta;
mod modes;
mod notes;
mod overlay;
mod postgame;
mod pro;
mod profile;
mod recap;
mod recording;
mod region;
mod season;
mod settings;
mod stats;
mod studio;

pub use catalog::*;
pub use champion::*;
pub use collection::*;
pub use counters::*;
pub use details::*;
pub use devices::*;
pub use draft::*;
pub use friends::*;
pub use invite::*;
pub use ladder::*;
pub use language::*;
pub use lcu_state::*;
pub use live::*;
pub use meta::*;
pub use modes::*;
pub use notes::*;
pub use overlay::*;
pub use postgame::*;
pub use pro::*;
pub use profile::*;
pub use recap::*;
pub use recording::*;
pub use region::*;
pub use season::*;
pub use settings::*;
pub use stats::*;
pub use studio::*;
