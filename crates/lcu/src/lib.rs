//! Core library of the HPL desktop app: League Client (LCU) access.

pub mod client;
pub mod credentials;

pub use client::{LcuClient, LcuError};
pub use credentials::{discover_credentials, parse_lockfile, parse_process_args, LcuCredentials};
