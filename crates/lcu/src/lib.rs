//! Core library of the HPL desktop app: League Client (LCU) access.

pub mod champselect;
pub mod client;
pub mod connection;
pub mod credentials;
pub mod importer;
pub mod tls;

pub use champselect::derive_selection;
pub use client::{LcuClient, LcuError};
pub use connection::{spawn_connection, Discover, LcuEvent};
pub use credentials::{discover_credentials, parse_lockfile, parse_process_args, LcuCredentials};
pub use importer::{import_all, import_item_set, import_runes, import_spells, page_title};
pub use tls::ensure_crypto_provider;
