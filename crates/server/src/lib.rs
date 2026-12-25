pub mod admin;
pub mod aggregate;
pub mod averages;
pub mod config;
pub mod crawler;
pub mod db;
pub mod ddragon;
pub mod details;
pub mod flights;
pub mod guest;
pub mod home;
pub mod http;
pub mod ladder;
pub mod live;
pub mod matchups;
pub mod mem;
pub mod modes;
pub mod ops;
pub mod otp;
pub mod patch_diff;
pub mod player;
pub mod pros;
pub mod reports;
pub mod riot;
pub mod rotation;
pub mod season;
pub mod serve;
pub mod shutdown;
pub mod studio;
pub mod tierlist;
mod time;
pub mod trend;
pub mod types;

/// `e` followed by each of its causes, joined by ` : `, so a log line shows the
/// real reason (DNS, TLS, timeout…) instead of a bare "error sending request".
pub fn error_chain(e: &(dyn std::error::Error + 'static)) -> String {
    let mut out = e.to_string();
    let mut cur = e.source();
    while let Some(c) = cur {
        let s = c.to_string();
        if !out.ends_with(&s) {
            out.push_str(" : ");
            out.push_str(&s);
        }
        cur = c.source();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::error_chain;

    #[derive(Debug)]
    struct Outer(std::io::Error);
    impl std::fmt::Display for Outer {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("error sending request")
        }
    }
    impl std::error::Error for Outer {
        fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
            Some(&self.0)
        }
    }

    #[test]
    fn error_chain_includes_every_cause() {
        let e = Outer(std::io::Error::other("dns error: no such host"));
        assert_eq!(
            error_chain(&e),
            "error sending request : dns error: no such host"
        );
    }
}
