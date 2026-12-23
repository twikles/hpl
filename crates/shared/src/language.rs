//! Langue de l'application, et les textes affichés hors de l'interface web
//! (zone de notification, notifications du système, mises à jour). Ils sont
//! ici pour être vérifiés sans Windows ; `app/src-tauri` les affiche tels quels.

use serde::{Deserialize, Deserializer, Serialize};
use ts_rs::TS;

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Language {
    #[default]
    Fr,
    En,
}

/// Toute valeur inconnue vaut le français : un fichier de réglages écrit par
/// une version plus récente ne doit pas être rejeté en entier.
impl<'de> Deserialize<'de> for Language {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(match String::deserialize(d)?.as_str() {
            "en" => Language::En,
            _ => Language::Fr,
        })
    }
}

macro_rules! native_texts {
    ($($name:ident => $fr:literal, $en:literal;)*) => {
        /// Textes affichés par le processus natif.
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub enum NativeText { $($name),* }

        impl NativeText {
            pub const ALL: &'static [NativeText] = &[$(NativeText::$name),*];
        }

        impl Language {
            pub fn text(self, text: NativeText) -> &'static str {
                match (text, self) {
                    $((NativeText::$name, Language::Fr) => $fr,
                    (NativeText::$name, Language::En) => $en,)*
                }
            }
        }
    };
}

native_texts! {
    TrayOpen => "Ouvrir HPL", "Open HPL";
    TrayAutoImport => "Import automatique", "Auto import";
    TrayQuit => "Quitter", "Quit";
    ReadyTitle => "Partie trouvée", "Match found";
    ReadyBody => "Ouvre le client League pour accepter.", "Open the League client to accept.";
    ImportTitle => "Import fait", "Import done";
    ImportBody => "Runes, sorts et objets sont prêts dans le client.", "Runes, spells and items are ready in the client.";
    AramImportBody => "Sorts et objets ARAM prêts dans le client, runes non importées.", "ARAM spells and items are ready in the client, runes are not imported.";
    PartialTitle => "Import partiel", "Partial import";
    PartialBody => "Vérifie dans le client.", "Check in the client.";
    UpdateInGame => "Partie en cours : la mise à jour s'installera après.", "A game is in progress: update once it is over.";
    UpdateUnreachable => "Impossible de joindre le serveur de mises à jour.", "The update server cannot be reached.";
    UpdateSignature => "La signature de la mise à jour est invalide.", "The update signature is invalid.";
    UpdateFailed => "La mise à jour a échoué.", "The update failed.";
    UpdateCurrent => "HPL est déjà à jour.", "HPL is already up to date.";
    UpdateFound => "Une nouvelle version de HPL est disponible.", "A new version of HPL is available.";
    LoadingTitle => "HPL : chargement", "HPL: loading";
}

impl Language {
    /// Langue des fichiers Data Dragon (noms des champions, objets, runes).
    pub fn ddragon_locale(self) -> &'static str {
        match self {
            Language::Fr => "fr_FR",
            Language::En => "en_US",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Settings;

    #[test]
    fn french_by_default_and_when_the_value_is_unknown() {
        assert_eq!(Settings::default().language, Language::Fr);
        let old: Settings = serde_json::from_str(
            r#"{"serverUrl":"u","accessKey":"k","autoImport":true,"flashKey":"F","launchAtStartup":true}"#,
        )
        .unwrap();
        assert_eq!(old.language, Language::Fr);
        // Une langue inconnue ne doit pas faire perdre les réglages.
        assert_eq!(
            serde_json::from_str::<Language>(r#""de""#).unwrap(),
            Language::Fr
        );
        assert_eq!(
            serde_json::from_str::<Language>(r#""en""#).unwrap(),
            Language::En
        );
        assert_eq!(serde_json::to_string(&Language::En).unwrap(), r#""en""#);
    }

    #[test]
    fn the_import_follows_the_language() {
        let s = Settings {
            language: Language::En,
            ..Settings::default()
        };
        assert_eq!(s.import_parts().language, Language::En);
    }

    #[test]
    fn every_native_text_exists_in_both_languages() {
        for &text in NativeText::ALL {
            let (fr, en) = (Language::Fr.text(text), Language::En.text(text));
            assert!(!fr.is_empty() && !en.is_empty(), "{text:?}");
            assert_ne!(fr, en, "{text:?}");
        }
        assert_eq!(Language::En.text(NativeText::TrayQuit), "Quit");
        assert_eq!(Language::Fr.text(NativeText::TrayQuit), "Quitter");
        assert_eq!(Language::En.ddragon_locale(), "en_US");
        assert_eq!(Language::Fr.ddragon_locale(), "fr_FR");
    }
}
