//! Référentiel : rôles, rangs (paliers) et tranches de rang.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const API_KEY_HEADER: &str = "x-hpl-key";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Role {
    Top,
    Jungle,
    Mid,
    Adc,
    Support,
}

pub const ROLES: [Role; 5] = [Role::Top, Role::Jungle, Role::Mid, Role::Adc, Role::Support];

impl Role {
    /// Valeurs `teamPosition` de Riot : TOP JUNGLE MIDDLE BOTTOM UTILITY.
    pub fn from_team_position(p: &str) -> Option<Role> {
        match p {
            "TOP" => Some(Role::Top),
            "JUNGLE" => Some(Role::Jungle),
            "MIDDLE" => Some(Role::Mid),
            "BOTTOM" => Some(Role::Adc),
            "UTILITY" => Some(Role::Support),
            _ => None,
        }
    }

    /// Valeurs `assignedPosition` du LCU : top jungle middle bottom utility.
    pub fn from_assigned_position(p: &str) -> Option<Role> {
        match p {
            "top" => Some(Role::Top),
            "jungle" => Some(Role::Jungle),
            "middle" => Some(Role::Mid),
            "bottom" => Some(Role::Adc),
            "utility" => Some(Role::Support),
            _ => None,
        }
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Role::Top => "Top",
            Role::Jungle => "Jungle",
            Role::Mid => "Mid",
            Role::Adc => "ADC",
            Role::Support => "Support",
        }
    }
}

/// Palier classé Riot (`tier` des endpoints league / ranked), du plus bas au
/// plus haut : l'ordre des variantes est l'ordre des rangs. En JSON, le nom
/// Riot (`"GOLD"`, `"GRANDMASTER"`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, TS)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Tier {
    Iron,
    Bronze,
    Silver,
    Gold,
    Platinum,
    Emerald,
    Diamond,
    Master,
    Grandmaster,
    Challenger,
}

/// Tous les paliers, du plus bas au plus haut (`TIERS[t.rank()] == t`).
pub const TIERS: [Tier; 10] = [
    Tier::Iron,
    Tier::Bronze,
    Tier::Silver,
    Tier::Gold,
    Tier::Platinum,
    Tier::Emerald,
    Tier::Diamond,
    Tier::Master,
    Tier::Grandmaster,
    Tier::Challenger,
];

impl Tier {
    /// `"DIAMOND"` → `Diamond` (casse ignorée). `None` pour une valeur
    /// inconnue, vide, `"NONE"` ou `"UNRANKED"` (joueur non classé).
    pub fn from_riot(s: &str) -> Option<Tier> {
        TIERS
            .iter()
            .copied()
            .find(|t| t.as_riot().eq_ignore_ascii_case(s))
    }

    /// Nom Riot : `"IRON"` … `"CHALLENGER"`.
    pub fn as_riot(self) -> &'static str {
        match self {
            Tier::Iron => "IRON",
            Tier::Bronze => "BRONZE",
            Tier::Silver => "SILVER",
            Tier::Gold => "GOLD",
            Tier::Platinum => "PLATINUM",
            Tier::Emerald => "EMERALD",
            Tier::Diamond => "DIAMOND",
            Tier::Master => "MASTER",
            Tier::Grandmaster => "GRANDMASTER",
            Tier::Challenger => "CHALLENGER",
        }
    }

    /// Rang 0 (fer) … 9 (challenger), stocké tel quel en base.
    pub fn rank(self) -> u8 {
        self as u8
    }

    pub fn from_rank(rank: u8) -> Option<Tier> {
        TIERS.get(usize::from(rank)).copied()
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Tier::Iron => "Fer",
            Tier::Bronze => "Bronze",
            Tier::Silver => "Argent",
            Tier::Gold => "Or",
            Tier::Platinum => "Platine",
            Tier::Emerald => "Émeraude",
            Tier::Diamond => "Diamant",
            Tier::Master => "Maître",
            Tier::Grandmaster => "Grand maître",
            Tier::Challenger => "Challenger",
        }
    }
}

/// Tranche de rang des stats : un palier minimum, « ce palier et au-dessus ».
/// `All` couvre tout, fer et bronze compris. Sans précision, le serveur sert
/// `Diamond` (les stats d'avant les tranches étaient toutes Diamant+).
#[derive(
    Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, TS,
)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Bracket {
    All,
    Silver,
    Gold,
    Platinum,
    Emerald,
    #[default]
    Diamond,
    Master,
}

/// Toutes les tranches, de la plus large à la plus haute.
pub const BRACKETS: [Bracket; 7] = [
    Bracket::All,
    Bracket::Silver,
    Bracket::Gold,
    Bracket::Platinum,
    Bracket::Emerald,
    Bracket::Diamond,
    Bracket::Master,
];

impl Bracket {
    /// Valeur du paramètre `tier=` (`"GOLD"`, casse ignorée) ; `None` si inconnue.
    pub fn parse(s: &str) -> Option<Bracket> {
        BRACKETS
            .iter()
            .copied()
            .find(|b| b.as_param().eq_ignore_ascii_case(s))
    }

    /// Forme envoyée dans `tier=` (identique au JSON).
    pub fn as_param(self) -> &'static str {
        match self {
            Bracket::All => "ALL",
            Bracket::Silver => "SILVER",
            Bracket::Gold => "GOLD",
            Bracket::Platinum => "PLATINUM",
            Bracket::Emerald => "EMERALD",
            Bracket::Diamond => "DIAMOND",
            Bracket::Master => "MASTER",
        }
    }

    /// Plus bas palier inclus.
    pub fn min_tier(self) -> Tier {
        match self {
            Bracket::All => Tier::Iron,
            Bracket::Silver => Tier::Silver,
            Bracket::Gold => Tier::Gold,
            Bracket::Platinum => Tier::Platinum,
            Bracket::Emerald => Tier::Emerald,
            Bracket::Diamond => Tier::Diamond,
            Bracket::Master => Tier::Master,
        }
    }

    pub fn contains(self, tier: Tier) -> bool {
        tier >= self.min_tier()
    }

    /// Tranche « mon palier et au-dessus » ; fer/bronze → `All`,
    /// grand maître/challenger → `Master`, non classé → `All`.
    pub fn for_own_tier(tier: Option<Tier>) -> Bracket {
        match tier {
            None | Some(Tier::Iron | Tier::Bronze) => Bracket::All,
            Some(Tier::Silver) => Bracket::Silver,
            Some(Tier::Gold) => Bracket::Gold,
            Some(Tier::Platinum) => Bracket::Platinum,
            Some(Tier::Emerald) => Bracket::Emerald,
            Some(Tier::Diamond) => Bracket::Diamond,
            Some(Tier::Master | Tier::Grandmaster | Tier::Challenger) => Bracket::Master,
        }
    }

    /// Tranche à demander : le choix des réglages, ou (`None` = Auto) celle
    /// du palier du joueur. Ne donne que le palier minimum : voir
    /// [`TierRange::resolve`] pour la tranche complète (Auto est bornée).
    pub fn resolve(setting: Option<Bracket>, own_tier: Option<Tier>) -> Bracket {
        setting.unwrap_or_else(|| Bracket::for_own_tier(own_tier))
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Bracket::All => "Tous",
            Bracket::Silver => "Argent+",
            Bracket::Gold => "Or+",
            Bracket::Platinum => "Platine+",
            Bracket::Emerald => "Émeraude+",
            Bracket::Diamond => "Diamant+",
            Bracket::Master => "Maître+",
        }
    }
}

/// Tranche réellement demandée : un palier minimum ([`Bracket`]) et,
/// facultatif, un palier maximum inclus. Sans maximum : « ce palier et
/// au-dessus » (les choix explicites des réglages). Auto borne la tranche au
/// palier du joueur et au palier juste au-dessus, pour que les stats
/// ressemblent à ses parties et pas à celles des rangs bien plus hauts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct TierRange {
    pub min: Bracket,
    pub max: Option<Tier>,
}

impl From<Bracket> for TierRange {
    fn from(min: Bracket) -> Self {
        TierRange { min, max: None }
    }
}

impl TierRange {
    /// Tranche Auto pour le palier du joueur : son palier et celui juste
    /// au-dessus. Fer/bronze → fer–argent, argent → argent–or, …,
    /// émeraude → émeraude–diamant ; diamant → Diamant+ et maître ou plus →
    /// Maître+ (non bornés) ; non classé → tous.
    pub fn for_own_tier(tier: Option<Tier>) -> TierRange {
        let min = Bracket::for_own_tier(tier);
        let max = match tier {
            None => None,
            Some(Tier::Iron | Tier::Bronze) => Some(Tier::Silver),
            Some(Tier::Silver) => Some(Tier::Gold),
            Some(Tier::Gold) => Some(Tier::Platinum),
            Some(Tier::Platinum) => Some(Tier::Emerald),
            Some(Tier::Emerald) => Some(Tier::Diamond),
            Some(_) => None,
        };
        TierRange { min, max }
    }

    /// Le choix des réglages (« X et au-dessus »), ou (`None` = Auto) la
    /// tranche bornée du palier du joueur.
    pub fn resolve(setting: Option<Bracket>, own_tier: Option<Tier>) -> TierRange {
        match setting {
            Some(b) => b.into(),
            None => TierRange::for_own_tier(own_tier),
        }
    }

    /// Rang maximum inclus (9 = challenger sans borne).
    pub fn max_rank(self) -> u8 {
        self.max.unwrap_or(Tier::Challenger).rank()
    }

    pub fn contains(self, tier: Tier) -> bool {
        self.min.contains(tier) && tier.rank() <= self.max_rank()
    }

    /// « Argent–Or », ou le libellé de la tranche sans borne (« Diamant+ »).
    pub fn label_fr(self) -> String {
        match self.max {
            Some(max) => format!("{}–{}", self.min.min_tier().label_fr(), max.label_fr()),
            None => self.min.label_fr().to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_from_positions() {
        assert_eq!(Role::from_team_position("MIDDLE"), Some(Role::Mid));
        assert_eq!(Role::from_team_position("UTILITY"), Some(Role::Support));
        assert_eq!(Role::from_team_position(""), None);
        assert_eq!(Role::from_assigned_position("bottom"), Some(Role::Adc));
        assert_eq!(Role::from_assigned_position(""), None);
    }

    #[test]
    fn tiers_parse_and_order() {
        assert_eq!(Tier::from_riot("IRON"), Some(Tier::Iron));
        assert_eq!(Tier::from_riot("emerald"), Some(Tier::Emerald));
        assert_eq!(Tier::from_riot("CHALLENGER"), Some(Tier::Challenger));
        assert_eq!(Tier::from_riot(""), None);
        assert_eq!(Tier::from_riot("NONE"), None);
        assert_eq!(Tier::from_riot("UNRANKED"), None);
        assert!(Tier::Iron < Tier::Bronze && Tier::Master < Tier::Challenger);
        assert_eq!(TIERS.len(), 10);
        for (i, t) in TIERS.iter().enumerate() {
            assert_eq!(usize::from(t.rank()), i);
            assert_eq!(Tier::from_rank(t.rank()), Some(*t));
            assert_eq!(Tier::from_riot(t.as_riot()), Some(*t));
        }
        assert_eq!(Tier::from_rank(10), None);
    }

    #[test]
    fn bracket_wire_format_and_default() {
        assert_eq!(Bracket::default(), Bracket::Diamond);
        assert_eq!(serde_json::to_string(&Bracket::All).unwrap(), "\"ALL\"");
        assert_eq!(
            serde_json::to_string(&Bracket::Emerald).unwrap(),
            "\"EMERALD\""
        );
        let b: Bracket = serde_json::from_str("\"GOLD\"").unwrap();
        assert_eq!(b, Bracket::Gold);
        assert_eq!(Bracket::parse("PLATINUM"), Some(Bracket::Platinum));
        assert_eq!(Bracket::parse("master"), Some(Bracket::Master));
        assert_eq!(Bracket::parse("GRANDMASTER"), None);
        assert_eq!(Bracket::parse("IRON"), None);
        assert_eq!(Bracket::parse(""), None);
        assert_eq!(BRACKETS.len(), 7);
    }

    #[test]
    fn bracket_contains_its_tier_and_above() {
        assert_eq!(Bracket::All.min_tier(), Tier::Iron);
        assert_eq!(Bracket::Gold.min_tier(), Tier::Gold);
        assert!(Bracket::Gold.contains(Tier::Platinum));
        assert!(Bracket::Gold.contains(Tier::Gold));
        assert!(!Bracket::Gold.contains(Tier::Silver));
        assert!(Bracket::All.contains(Tier::Iron));
        assert!(Bracket::Master.contains(Tier::Challenger));
        assert!(!Bracket::Master.contains(Tier::Diamond));
    }

    #[test]
    fn own_tier_maps_to_bracket() {
        use Bracket as B;
        let cases = [
            (None, B::All),
            (Some(Tier::Iron), B::All),
            (Some(Tier::Bronze), B::All),
            (Some(Tier::Silver), B::Silver),
            (Some(Tier::Gold), B::Gold),
            (Some(Tier::Platinum), B::Platinum),
            (Some(Tier::Emerald), B::Emerald),
            (Some(Tier::Diamond), B::Diamond),
            (Some(Tier::Master), B::Master),
            (Some(Tier::Grandmaster), B::Master),
            (Some(Tier::Challenger), B::Master),
        ];
        for (tier, want) in cases {
            assert_eq!(Bracket::for_own_tier(tier), want, "{tier:?}");
        }
        // A fixed choice wins over the player's own tier; `None` is « Auto ».
        assert_eq!(
            Bracket::resolve(Some(B::Gold), Some(Tier::Diamond)),
            B::Gold
        );
        assert_eq!(Bracket::resolve(None, Some(Tier::Diamond)), B::Diamond);
        assert_eq!(Bracket::resolve(None, None), B::All);
    }

    #[test]
    fn tier_wire_format() {
        assert_eq!(serde_json::to_string(&Tier::Gold).unwrap(), "\"GOLD\"");
        assert_eq!(
            serde_json::to_string(&Tier::Grandmaster).unwrap(),
            "\"GRANDMASTER\""
        );
        for t in TIERS {
            let json = serde_json::to_string(&t).unwrap();
            assert_eq!(json, format!("\"{}\"", t.as_riot()));
        }
    }

    #[test]
    fn auto_range_is_own_tier_and_the_one_above() {
        use Bracket as B;
        let r = |min, max| TierRange { min, max };
        let cases = [
            (None, r(B::All, None)),
            (Some(Tier::Iron), r(B::All, Some(Tier::Silver))),
            (Some(Tier::Bronze), r(B::All, Some(Tier::Silver))),
            (Some(Tier::Silver), r(B::Silver, Some(Tier::Gold))),
            (Some(Tier::Gold), r(B::Gold, Some(Tier::Platinum))),
            (Some(Tier::Platinum), r(B::Platinum, Some(Tier::Emerald))),
            (Some(Tier::Emerald), r(B::Emerald, Some(Tier::Diamond))),
            (Some(Tier::Diamond), r(B::Diamond, None)),
            (Some(Tier::Master), r(B::Master, None)),
            (Some(Tier::Grandmaster), r(B::Master, None)),
            (Some(Tier::Challenger), r(B::Master, None)),
        ];
        for (tier, want) in cases {
            assert_eq!(TierRange::resolve(None, tier), want, "{tier:?}");
        }
        // An explicit choice stays « X and above ».
        assert_eq!(
            TierRange::resolve(Some(B::Silver), Some(Tier::Silver)),
            r(B::Silver, None)
        );
        let silver = TierRange::for_own_tier(Some(Tier::Silver));
        assert!(silver.contains(Tier::Silver) && silver.contains(Tier::Gold));
        assert!(!silver.contains(Tier::Platinum) && !silver.contains(Tier::Bronze));
        assert_eq!(silver.max_rank(), Tier::Gold.rank());
        assert_eq!(TierRange::from(B::Gold).max_rank(), Tier::Challenger.rank());
        assert_eq!(silver.label_fr(), "Argent–Or");
        assert_eq!(
            TierRange::for_own_tier(Some(Tier::Iron)).label_fr(),
            "Fer–Argent"
        );
        assert_eq!(TierRange::from(B::Diamond).label_fr(), "Diamant+");
    }

    #[test]
    fn bracket_labels_fr() {
        let labels: Vec<_> = BRACKETS.iter().map(|b| b.label_fr()).collect();
        assert_eq!(
            labels,
            [
                "Tous",
                "Argent+",
                "Or+",
                "Platine+",
                "Émeraude+",
                "Diamant+",
                "Maître+"
            ]
        );
    }
}
