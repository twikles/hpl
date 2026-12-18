use hpl_shared::{Role, Skill};

/// One participant's build in one match.
#[derive(Clone, Debug, PartialEq)]
pub struct BuildRow {
    pub match_id: String,
    pub patch: String,
    pub champion_id: u32,
    pub role: Role,
    pub win: bool,
    pub primary_style_id: u32,
    pub sub_style_id: u32,
    pub perk_ids: Vec<u32>,
    pub shard_ids: Vec<u32>,
    /// Sorted.
    pub spells: [u32; 2],
    /// Sorted, duplicates kept.
    pub start_items: Vec<u32>,
    /// At most 3, in purchase order.
    pub core_items: Vec<u32>,
    pub core_times_min: Vec<u32>,
    pub boots: Option<u32>,
    /// At most 11 entries.
    pub skill_path: Vec<Skill>,
    pub skill_max_order: [Skill; 3],
}
