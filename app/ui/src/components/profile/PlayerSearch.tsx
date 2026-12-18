import { useState, type FormEvent } from "react";
import type { RiotId } from "../../generated/RiotId";
import { t } from "../../i18n";
import { parseRiotId } from "../../profile-format";

interface Props {
  /** Ami affiché (`null` : mon profil). */
  friend: RiotId | null;
  onSearch(id: RiotId): void;
  onBack(): void;
  /** Mon Riot ID est connu (sinon pas de retour possible). */
  canGoBack: boolean;
}

/** « Riot ID d'un ami » (Nom#TAG) et retour à mon profil. */
export default function PlayerSearch({ friend, onSearch, onBack, canGoBack }: Props) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const id = parseRiotId(text);
    if (!id) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSearch(id);
  };
  return (
    <form className="player-search" role="search" onSubmit={onSubmit}>
      {friend && canGoBack && (
        <button type="button" className="seg back" onClick={onBack}>
          {t("search.back")}
        </button>
      )}
      <label htmlFor="friend-id" className="sr-only">
        {t("search.label")}
      </label>
      <input
        id="friend-id"
        className="text-input"
        type="text"
        placeholder={t("search.placeholder")}
        spellCheck={false}
        autoComplete="off"
        value={text}
        aria-invalid={invalid}
        aria-describedby={invalid ? "friend-id-error" : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
      />
      <button type="submit" className="save">
        {t("search.submit")}
      </button>
      {invalid && (
        <span id="friend-id-error" className="reason" role="alert">
          {t("search.invalid")}
        </span>
      )}
    </form>
  );
}
