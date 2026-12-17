# HPL

HPL est un compagnon pour League of Legends. Un serveur maison (Rust, axum) explore les parties classées Diamant+ sur EUW et publie les meilleures builds par champion et par rôle. Une application Windows (Tauri) détecte la sélection des champions et importe automatiquement runes, sorts d'invocateur et set d'objets dans le client.

## Organisation

- `crates/shared` : contrat de données (types serde, export TypeScript via ts-rs)
- `crates/server` : crawler, agrégation et API (à venir)
- `crates/lcu` : cœur de l'app, client LCU et client de stats (à venir)
- `app/src-tauri` : coque Tauri (à venir)
- `app/ui` : interface React + TypeScript (types générés dans `app/ui/src/generated`)
