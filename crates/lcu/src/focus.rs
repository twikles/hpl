//! When the window in front should change. Nothing here touches the game or
//! sends anything to the client.

use hpl_shared::{AppState, LcuState, Settings};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FocusMove {
    /// Champ select has just started: HPL's window comes forward.
    ShowHpl,
    /// My pick or ban is done: League comes back, if HPL is in front.
    BackToLeague,
}

/// What the change from `prev` to `next` asks of the windows.
pub fn focus_move(prev: &AppState, next: &AppState, settings: &Settings) -> Option<FocusMove> {
    if next.lcu != LcuState::ChampSelect {
        return None;
    }
    if prev.lcu != LcuState::ChampSelect {
        return settings.focus_on_select.then_some(FocusMove::ShowHpl);
    }
    let turn = |s: &AppState| s.draft.as_ref().and_then(|d| d.my_turn) == Some(true);
    (settings.focus_back_to_league && turn(prev) && !turn(next)).then_some(FocusMove::BackToLeague)
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, Draft};

    fn state(lcu: LcuState, my_turn: Option<bool>) -> AppState {
        let mut s: AppState = serde_json::from_value(serde_json::json!({
            "lcu": "connected", "phase": "idle", "selection": null, "role": null,
            "stats": null, "statsError": null, "statsCached": false, "labels": null,
            "patch": null, "lastImport": null, "loading": false,
            "bracket": Bracket::Diamond, "buildChoice": {"runes": 0, "core": 0, "page": 0}
        }))
        .unwrap();
        s.lcu = lcu;
        s.draft = (lcu == LcuState::ChampSelect).then(|| Draft {
            my_turn,
            ..Draft::default()
        });
        s
    }

    #[test]
    fn nothing_moves_by_default() {
        let s = Settings::default();
        let select = state(LcuState::ChampSelect, Some(true));
        assert_eq!(
            focus_move(&state(LcuState::Connected, None), &select, &s),
            None
        );
        assert_eq!(
            focus_move(&select, &state(LcuState::ChampSelect, None), &s),
            None
        );
    }

    #[test]
    fn hpl_comes_forward_once_when_champ_select_starts() {
        let s = Settings {
            focus_on_select: true,
            ..Settings::default()
        };
        let idle = state(LcuState::Connected, None);
        let select = state(LcuState::ChampSelect, None);
        assert_eq!(focus_move(&idle, &select, &s), Some(FocusMove::ShowHpl));
        assert_eq!(focus_move(&select, &select, &s), None);
    }

    #[test]
    fn league_comes_back_when_my_pick_or_ban_is_done() {
        let s = Settings {
            focus_back_to_league: true,
            ..Settings::default()
        };
        let mine = state(LcuState::ChampSelect, Some(true));
        let done = state(LcuState::ChampSelect, None);
        assert_eq!(focus_move(&mine, &done, &s), Some(FocusMove::BackToLeague));
        assert_eq!(focus_move(&done, &mine, &s), None);
        // A dodged champ select is not an action of mine.
        assert_eq!(
            focus_move(&mine, &state(LcuState::Connected, None), &s),
            None
        );
    }
}
