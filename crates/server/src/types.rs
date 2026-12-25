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
    /// `None` when the game ended before the order showed.
    pub skill_max_order: Option<[Skill; 3]>,
    /// Match context and end-of-game figures kept for later features.
    pub extra: BuildExtra,
}

/// Columns added to `builds` by migration 4. `None` for rows stored before it
/// (except `team_id`, deduced from `win`) or when Riot's payload lacks the field.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BuildExtra {
    /// 100 (blue) or 200 (red).
    pub team_id: Option<u32>,
    pub duration_s: Option<u32>,
    pub queue_id: Option<u32>,
    /// Lowercase platform of the match id (`euw1`).
    pub platform: Option<String>,
    pub kills: Option<u32>,
    pub deaths: Option<u32>,
    pub assists: Option<u32>,
    /// Lane + jungle minions.
    pub cs: Option<u32>,
    pub gold: Option<u32>,
    /// Damage dealt to champions.
    pub damage: Option<u32>,
    pub vision_score: Option<u32>,
    pub damage_taken: Option<u32>,
}
