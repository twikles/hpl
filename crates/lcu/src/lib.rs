//! Core library of the HPL desktop app: League Client (LCU) access.

pub mod builds;
pub mod champselect;
pub mod client;
pub mod collection;
pub mod connection;
pub mod counters;
pub mod credentials;
pub mod device;
pub mod end_of_game;
mod etags;
pub mod focus;
pub mod friends;
pub mod gameflow;
pub mod importer;
pub mod lanes;
pub mod live_game;
pub mod local_data;
pub mod mastery;
pub mod meta_client;
pub mod notes;
pub mod orchestrator;
pub mod overlay;
pub mod overlay_layout;
mod own_tier;
pub mod profile_client;
pub mod ranked;
mod region;
pub mod report;
pub mod static_data;
mod stats_cache;
pub mod stats_client;
pub mod summoner;
pub mod tags;
pub mod tls;
pub mod update;

pub use champselect::derive_selection;
pub use client::{LcuClient, LcuError};
pub use collection::{collection_view, fetch_chroma_skins, CollectionStore};
pub use connection::{spawn_connection, Discover, LcuEvent};
pub use credentials::{discover_credentials, parse_lockfile, parse_process_args, LcuCredentials};
pub use end_of_game::{run_recap, LcuRecapSource, RecapSource};
pub use friends::{FriendError, FriendStore};
pub use importer::{import_all, import_item_set, import_runes, import_spells, page_title};
pub use live_game::{LiveGame, LiveGameClient};
pub use mastery::champion_mastery;
pub use meta_client::MetaClient;
pub use notes::{NoteError, NoteStore};
pub use orchestrator::{
    chosen, spawn_orchestrator, Command, Importer, ImporterFactory, LcuImporter, LcuRank, OwnRank,
    RankSource,
};
pub use overlay::{
    add_icons, add_late_items, imported_for, overlay_state, remember, BuildMemo, Misses,
};
pub use profile_client::ProfileClient;
pub use ranked::fetch_solo_tier;
pub use static_data::StaticData;
pub use stats_client::{normalize_server_url, StatsClient, StatsError, StatsSource};
pub use summoner::{
    account_of, fetch_current_account, fetch_current_riot_id, resolve_my_riot_id, riot_id_of,
};
pub use tls::ensure_crypto_provider;
