//! Pro accounts resolved on Riot and their recent games.

use std::collections::HashMap;

use rusqlite::params;

use super::{Repo, Result};

/// What is known of one listed account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProState {
    Resolved,
    /// Unknown to Riot, or a guessed account that is not Master or above.
    NotFound,
    /// Erased on request: never looked at again, never listed.
    Excluded,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProAccount {
    /// Riot ID, lowercased.
    pub name: String,
    pub tag: String,
    pub puuid: Option<String>,
    pub state: ProState,
    pub checked_at_ms: i64,
    pub polled_at_ms: i64,
}

impl ProState {
    fn code(self) -> i64 {
        match self {
            ProState::Resolved => 0,
            ProState::NotFound => 1,
            ProState::Excluded => 2,
        }
    }

    fn from_code(code: i64) -> ProState {
        match code {
            0 => ProState::Resolved,
            2 => ProState::Excluded,
            _ => ProState::NotFound,
        }
    }
}

/// One stored game of a pro account.
#[derive(Debug, Clone)]
pub struct ProGameRow<'a> {
    pub match_id: &'a str,
    pub puuid: &'a str,
    pub played_at_ms: i64,
    pub champion_id: u32,
    pub role: Option<&'a str>,
    /// `None` for a game not to show (remake, unreadable): only remembered.
    pub body: Option<String>,
}

impl Repo {
    pub fn pro_accounts(&self) -> Result<Vec<ProAccount>> {
        let conn = self.read();
        let mut st = conn
            .prepare("SELECT name, tag, puuid, state, checked_at, polled_at FROM pro_accounts")?;
        let rows = st.query_map([], |r| {
            Ok(ProAccount {
                name: r.get(0)?,
                tag: r.get(1)?,
                puuid: r.get(2)?,
                state: ProState::from_code(r.get(3)?),
                checked_at_ms: r.get(4)?,
                polled_at_ms: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn save_pro_account(&self, a: &ProAccount) -> Result<()> {
        self.lock().execute(
            "INSERT OR REPLACE INTO pro_accounts(name, tag, puuid, state, checked_at, polled_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6
             WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?3)",
            params![
                a.name,
                a.tag,
                a.puuid,
                a.state.code(),
                a.checked_at_ms,
                a.polled_at_ms
            ],
        )?;
        Ok(())
    }

    /// Forgets an account no longer listed, and the games only it had.
    pub fn delete_pro_account(&self, name: &str, tag: &str) -> Result<()> {
        let mut conn = self.lock();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM pro_accounts WHERE name = ?1 AND tag = ?2",
            [name, tag],
        )?;
        tx.execute(
            "DELETE FROM pro_games WHERE puuid NOT IN
               (SELECT puuid FROM pro_accounts WHERE puuid IS NOT NULL)",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn has_pro_game(&self, match_id: &str, puuid: &str) -> Result<bool> {
        let conn = self.read();
        let mut st = conn.prepare("SELECT 1 FROM pro_games WHERE match_id = ?1 AND puuid = ?2")?;
        Ok(st.exists([match_id, puuid])?)
    }

    pub fn save_pro_game(&self, g: &ProGameRow) -> Result<()> {
        self.lock().execute(
            "INSERT OR REPLACE INTO pro_games(match_id, puuid, played_at, champion_id, role, body)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6
             WHERE NOT EXISTS (SELECT 1 FROM forgotten_puuids WHERE puuid = ?2)",
            params![
                g.match_id,
                g.puuid,
                g.played_at_ms,
                g.champion_id,
                g.role,
                g.body
            ],
        )?;
        Ok(())
    }

    /// `(puuid, body)` of the shown games of a champion, newest first.
    pub fn pro_games_of(
        &self,
        champion_id: u32,
        role: Option<&str>,
        limit: usize,
    ) -> Result<Vec<(String, String)>> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT puuid, body FROM pro_games
             WHERE champion_id = ?1 AND body IS NOT NULL AND (?2 IS NULL OR role = ?2)
             ORDER BY played_at DESC LIMIT ?3",
        )?;
        let limit = i64::try_from(limit).unwrap_or(i64::MAX);
        let rows = st.query_map(params![champion_id, role, limit], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Shown games and the newest one, by puuid.
    pub fn pro_game_counts(&self) -> Result<HashMap<String, (u32, i64)>> {
        let conn = self.read();
        let mut st = conn.prepare(
            "SELECT puuid, COUNT(*), MAX(played_at) FROM pro_games
             WHERE body IS NOT NULL GROUP BY puuid",
        )?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn delete_pro_games_before(&self, ms: i64) -> Result<()> {
        self.lock()
            .execute("DELETE FROM pro_games WHERE played_at < ?1", [ms])?;
        Ok(())
    }

    /// Master or above: in one of the stored ladder lists.
    pub fn is_apex(&self, puuid: &str) -> Result<bool> {
        let conn = self.read();
        let mut st = conn.prepare("SELECT 1 FROM ladder_entries WHERE puuid = ?1")?;
        Ok(st.exists([puuid])?)
    }
}
