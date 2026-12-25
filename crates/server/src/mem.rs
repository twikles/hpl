//! Memory: glibc gives every busy thread its own arena and keeps what was
//! freed in it. With the large answers built here, the process settled around
//! 1.3 GB under load; two arenas keep it under 300 MB.

/// Arenas allowed, unless `MALLOC_ARENA_MAX` says otherwise.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
const ARENAS: libc::c_int = 2;

/// To call before any thread is started. `false`: nothing was changed.
pub fn limit_arenas() -> bool {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    if std::env::var_os("MALLOC_ARENA_MAX").is_none() {
        // SAFETY: sets an allocator parameter, no pointer involved.
        return unsafe { libc::mallopt(libc::M_ARENA_MAX, ARENAS) } == 1;
    }
    false
}

#[cfg(test)]
mod tests {
    #[test]
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    fn glibc_accepts_the_arena_limit() {
        let chosen = std::env::var_os("MALLOC_ARENA_MAX").is_some();
        assert_eq!(super::limit_arenas(), !chosen);
    }
}
