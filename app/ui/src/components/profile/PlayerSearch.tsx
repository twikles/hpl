import { useState, type FormEvent } from "react";
import type { RiotId } from "../../generated/RiotId";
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
          ← Mon profil
        </button>
      )}
      <label htmlFor="friend-id" className="sr-only">
        Riot ID d'un ami
      </label>
      <input
        id="friend-id"
        className="text-input"
        type="text"
        placeholder="Riot ID d'un ami · Nom#TAG"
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
        Voir le profil
      </button>
      {invalid && (
        <span id="friend-id-error" className="reason" role="alert">
          Format attendu : Nom#TAG
        </span>
      )}
    </form>
  );
}
