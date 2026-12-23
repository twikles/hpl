//! Les deux régions servies : Europe de l'Ouest (par défaut) et Corée.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// En-tête par lequel un serveur dit que sa réponse vient bien de la région
/// demandée ; un serveur plus ancien ignore `region` et ne le met pas.
pub const REGION_HEADER: &str = "x-hpl-region";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Region {
    #[default]
    Euw,
    Kr,
}

impl Region {
    /// Valeur du paramètre `region` des routes.
    pub fn param(self) -> &'static str {
        match self {
            Region::Euw => "euw",
            Region::Kr => "kr",
        }
    }

    /// Lit `euw` (ou `euw1`) et `kr`, sans tenir compte de la casse.
    pub fn parse(s: &str) -> Option<Region> {
        match s.to_ascii_lowercase().as_str() {
            "euw" | "euw1" => Some(Region::Euw),
            "kr" => Some(Region::Kr),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Settings;

    #[test]
    fn the_two_regions_are_read_and_written() {
        for (text, region) in [
            ("euw", Region::Euw),
            ("EUW1", Region::Euw),
            ("kr", Region::Kr),
            ("KR", Region::Kr),
        ] {
            assert_eq!(Region::parse(text), Some(region), "{text}");
        }
        assert_eq!(Region::parse("na1"), None);
        assert_eq!(Region::parse(""), None);
        assert_eq!((Region::Euw.param(), Region::Kr.param()), ("euw", "kr"));
    }

    #[test]
    fn settings_saved_before_regions_stay_on_euw() {
        let old: Settings = serde_json::from_str("{}").unwrap_or_default();
        assert_eq!(old.region, Region::Euw);
        let mut json = serde_json::to_value(Settings::default()).unwrap();
        json.as_object_mut().unwrap().remove("region");
        assert_eq!(
            serde_json::from_value::<Settings>(json).unwrap().region,
            Region::Euw
        );
    }
}
