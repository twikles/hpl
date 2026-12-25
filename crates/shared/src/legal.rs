//! Adresse du site qui porte les conditions d'utilisation et la
//! confidentialité.

/// Sans `/` final. Vide tant que l'adresse n'est pas fixée : l'application ne
/// montre alors aucun des deux liens.
pub const LEGAL_SITE: &str = "https://twikles.github.io/hpl";

/// `page` : `terms` ou `privacy`. `None` sans adresse.
pub fn legal_url(page: &str) -> Option<String> {
    (!LEGAL_SITE.is_empty()).then(|| format!("{LEGAL_SITE}/{page}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_is_unset_or_a_real_https_one() {
        assert!(!LEGAL_SITE.contains("example"), "adresse d'exemple");
        assert!(
            LEGAL_SITE.is_empty()
                || (LEGAL_SITE.starts_with("https://") && !LEGAL_SITE.ends_with('/'))
        );
        assert_eq!(legal_url("terms").is_none(), LEGAL_SITE.is_empty());
    }
}
