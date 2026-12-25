//! The devices that presented themselves (migration v19). Only the SHA-256 of
//! their secret is kept; its first characters are the code shown to people.

use hpl_shared::DeviceStatus;
use rusqlite::{params, OptionalExtension, Row};

use super::{Repo, Result};

/// Pending devices at most; beyond, one not seen for a day makes room.
pub const MAX_PENDING: usize = 50;
const STALE_PENDING: i64 = 24 * 3600;
/// `last_seen_at` is written again once this old: not at every request.
const SEEN_EVERY: i64 = 600;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    /// SHA-256 of the secret, in hexadecimal.
    pub hash: String,
    pub name: String,
    pub status: DeviceStatus,
    pub admin: bool,
    pub created_at: i64,
    pub last_seen_at: i64,
}

fn status_str(s: DeviceStatus) -> &'static str {
    match s {
        DeviceStatus::Pending => "pending",
        DeviceStatus::Approved => "approved",
        DeviceStatus::Revoked => "revoked",
    }
}

fn device(r: &Row<'_>) -> rusqlite::Result<Device> {
    Ok(Device {
        hash: r.get(0)?,
        name: r.get(1)?,
        // Anything unreadable stays out.
        status: match r.get::<_, String>(2)?.as_str() {
            "approved" => DeviceStatus::Approved,
            "revoked" => DeviceStatus::Revoked,
            _ => DeviceStatus::Pending,
        },
        admin: r.get(3)?,
        created_at: r.get(4)?,
        last_seen_at: r.get(5)?,
    })
}

const COLUMNS: &str = "hash, name, status, admin, created_at, last_seen_at";

impl Repo {
    pub fn device(&self, hash: &str) -> Result<Option<Device>> {
        Ok(self
            .read()
            .query_row(
                &format!("SELECT {COLUMNS} FROM devices WHERE hash = ?1"),
                [hash],
                device,
            )
            .optional()?)
    }

    /// Records that a known device was here.
    pub fn touch_device(&self, seen: &Device, name: &str, now: i64) -> Result<()> {
        if now - seen.last_seen_at < SEEN_EVERY {
            return Ok(());
        }
        self.lock().execute(
            "UPDATE devices SET last_seen_at = ?2,
               name = CASE WHEN ?3 = '' THEN name ELSE ?3 END WHERE hash = ?1",
            params![seen.hash, now, name],
        )?;
        Ok(())
    }

    /// A new pending device; `None` when the waiting list is full.
    pub fn add_device(&self, hash: &str, name: &str, now: i64) -> Result<Option<Device>> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        let pending = |tx: &rusqlite::Transaction<'_>| {
            tx.query_row(
                "SELECT COUNT(*) FROM devices WHERE status = 'pending'",
                [],
                |r| r.get::<_, usize>(0),
            )
        };
        if pending(&tx)? >= MAX_PENDING {
            tx.execute(
                "DELETE FROM devices WHERE status = 'pending' AND last_seen_at < ?1",
                [now - STALE_PENDING],
            )?;
            if pending(&tx)? >= MAX_PENDING {
                return Ok(None);
            }
        }
        tx.execute(
            "INSERT OR IGNORE INTO devices(hash, name, status, admin, created_at, last_seen_at)
             VALUES(?1, ?2, 'pending', 0, ?3, ?3)",
            params![hash, name, now],
        )?;
        let added = tx.query_row(
            &format!("SELECT {COLUMNS} FROM devices WHERE hash = ?1"),
            [hash],
            device,
        )?;
        tx.commit()?;
        Ok(Some(added))
    }

    /// Waiting first, then the most recently seen.
    pub fn devices(&self) -> Result<Vec<Device>> {
        let conn = self.read();
        let mut st = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM devices
             ORDER BY status <> 'pending', last_seen_at DESC, hash"
        ))?;
        let all = st
            .query_map([], device)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(all)
    }

    /// The one device whose hash starts with `code` (8 characters at least).
    fn device_by_code(&self, code: &str) -> Result<Option<Device>> {
        if code.len() < 8 || !code.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Ok(None);
        }
        let code = code.to_ascii_lowercase();
        let mut found = self.devices()?;
        found.retain(|d| d.hash.starts_with(&code));
        Ok(if found.len() == 1 { found.pop() } else { None })
    }

    /// Removes the device of `code` for good: it starts over if it comes back.
    pub fn delete_device(&self, code: &str) -> Result<Option<Device>> {
        let Some(one) = self.device_by_code(code)? else {
            return Ok(None);
        };
        self.lock()
            .execute("DELETE FROM devices WHERE hash = ?1", [&one.hash])?;
        Ok(Some(one))
    }

    /// Sets the status of the one device whose hash starts with `code`;
    /// `admin` is kept when `None`, and lost by a revocation. `None` when no
    /// device, or more than one, has that code.
    pub fn set_device(
        &self,
        code: &str,
        status: DeviceStatus,
        admin: Option<bool>,
    ) -> Result<Option<Device>> {
        let Some(one) = self.device_by_code(code)? else {
            return Ok(None);
        };
        let admin = status == DeviceStatus::Approved && admin.unwrap_or(one.admin);
        self.lock().execute(
            "UPDATE devices SET status = ?2, admin = ?3 WHERE hash = ?1",
            params![one.hash, status_str(status), admin],
        )?;
        self.device(&one.hash)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 24 * 3600;

    fn hash(i: usize) -> String {
        format!("{i:064x}")
    }

    #[test]
    fn the_waiting_list_is_bounded_and_stale_entries_make_room() {
        let r = Repo::open(":memory:").unwrap();
        for i in 0..MAX_PENDING {
            assert!(r.add_device(&hash(i), "pc", 0).unwrap().is_some());
        }
        assert!(r.add_device(&hash(999), "pc", 100).unwrap().is_none());
        assert!(r.add_device(&hash(999), "pc", DAY + 1).unwrap().is_some());
        assert_eq!(r.devices().unwrap().len(), 1);
    }

    #[test]
    fn approval_revocation_and_admin() {
        let r = Repo::open(":memory:").unwrap();
        let h = format!("abcdef0123{}", "0".repeat(54));
        r.add_device(&h, "pc", 5).unwrap();
        let set = |code: &str, s, a| r.set_device(code, s, a).unwrap();
        assert!(set("abc", DeviceStatus::Approved, None).is_none());
        assert!(set("ffffffffffff", DeviceStatus::Approved, None).is_none());
        let d = set("ABCDEF012300", DeviceStatus::Approved, Some(true)).unwrap();
        assert_eq!((d.status, d.admin), (DeviceStatus::Approved, true));
        assert!(
            set("abcdef012300", DeviceStatus::Approved, None)
                .unwrap()
                .admin
        );
        let d = set("abcdef012300", DeviceStatus::Revoked, None).unwrap();
        assert_eq!((d.status, d.admin), (DeviceStatus::Revoked, false));
    }

    #[test]
    fn last_seen_is_not_written_at_every_request() {
        let r = Repo::open(":memory:").unwrap();
        let d = r.add_device(&hash(1), "pc", 1000).unwrap().unwrap();
        r.touch_device(&d, "autre", 1000 + SEEN_EVERY - 1).unwrap();
        assert_eq!(r.device(&hash(1)).unwrap().unwrap(), d);
        r.touch_device(&d, "autre", 1000 + SEEN_EVERY).unwrap();
        let seen = r.device(&hash(1)).unwrap().unwrap();
        assert_eq!(
            (seen.name.as_str(), seen.last_seen_at),
            ("autre", 1000 + SEEN_EVERY)
        );
    }
}
