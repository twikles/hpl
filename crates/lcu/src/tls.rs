//! Process-wide rustls crypto provider.

use std::sync::Once;

/// Installs the ring provider as rustls' process default, once.
///
/// The workspace dependency graph can enable both ring and aws-lc-rs, in which
/// case rustls cannot pick a provider by itself and panics. Safe to call
/// repeatedly; if another provider is already installed it is left alone.
pub fn ensure_crypto_provider() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        #[allow(deprecated)]
        let provider = rustls::crypto::ring::default_provider();
        // Err means a default is already installed, which is fine.
        let _ = provider.install_default();
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn calling_twice_does_not_panic() {
        super::ensure_crypto_provider();
        super::ensure_crypto_provider();
    }
}
