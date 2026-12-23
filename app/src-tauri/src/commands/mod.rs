//! Commandes Tauri appelées par l'UI, regroupées par domaine.
//! Les noms des commandes (get_state, set_role…) sont le contrat avec
//! `app/ui/src/bridge/*.ts` : ne pas les renommer.

pub mod meta;
pub mod player;
pub mod recap;
pub mod report;
pub mod selection;
pub mod settings;
