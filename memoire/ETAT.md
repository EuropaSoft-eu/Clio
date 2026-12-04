# État du projet — mis à jour le 2026-12-04

## Architecture constatée
- **Tauri 2** (`clio-tauri/src-tauri`) + front JS vanilla monofichier `clio-tauri/src/index.html` (~9 450 lignes).
- Cibles : bureau, Android (Google Play), PWA (GitHub Pages). Version 1.0.4. Format `.clio` 2.0.
- État vivant : IndexedDB `clio-livres` (repli localStorage), sérialisé d'un bloc (`saveBooks`, l. ~3506).
- **Sous Tauri, le `.clio` n'est jamais réécrit automatiquement** (`autoSaveClioIfLinked` exige `HAS_FSAPI`, l. 5914/6349).
- Globales : `books[]`, `currentBookIdx` (index, pas id), `currentChapIdx` (l. 3316). `uid()` l. 3324.
- Snapshots : IndexedDB `clio-fs`/`snapshots`, 10/livre, à l'ouverture, via aller-retour `.clio` (l. 8505-8565).
- Pas d'annulation. Saisie : `b.text = this.value` à chaque frappe (l. 4896).
- Personnages et lieux sans `id`. Manifeste `format` figé à "2.0" (l. 5999), non contrôlé en lecture.
- Lecture/écriture `.clio` : `bookToClioBlob` (~5994), `clioToBook` (~6171), `assainirLivreImporte` (~6096).
- Rust : `lib.rs` = 3 plugins (opener, dialog, fs), aucun serveur.

## Chantier : connecteur IA (MCP)
- Cahier des charges **v0.2** : `docs/connecteur-mcp/CAHIER-DES-CHARGES.md`. Décisions §12 validées le 2026-12-03 (L8 `.clio` vivant : non décidé).
- **Fait** :
  - L0 (Clio 1.0.5) : alerte à l'ouverture d'un `.clio` de format plus récent (`FORMAT_CLIO`, `formatPlusRecent`, `avertirFormatRecent` dans index.html). Norme §9 mise à jour.
  - L1 : crate `clio-tauri/src-tauri/pont` (clio-pont, sans Tauri, 15 tests) ; `src-tauri/src/ia.rs` (commandes `ia_disponible/activer/desactiver/attacher/reponse`) ; `lib.rs` : single-instance + pont, bureau uniquement (`#[cfg(desktop)]`, dépendances ciblées hors Android/iOS). Compile (Linux).
  - L1 côté JS : section « CONNECTEUR IA (MCP) » en fin d'index.html : 8 outils de lecture purs (`IA_OUTILS`, `iaExecuter`), file série, Channel Tauri ; réglage « Connecteur IA » (clé localStorage `clio-ia`, hors export des réglages). Tests : `tests/connecteur-ia.test.mjs`.
  - L2 : `clio-mcp/` (Node/TS, `@modelcontextprotocol/server` 2.4.0, `ws`) ; tests de bout en bout avec le vrai pont (`pont/examples/faux_clio.rs`).
- **Non vérifié** : Clio réel lancé avec webview (Channel JS ↔ Rust) — aucun écran ici. Windows/macOS non compilés.
- **Reste** : L3 annulation, L4 écriture, L5 format 2.1, L6 mémoire, L7 `.mcpb`. Version appli laissée à 1.0.5 (1.1 = L1 à L4).

## Points de vigilance
- Sécurité pont : `127.0.0.1:0`, authentification mutuelle HMAC, `Host` strict, refus `Origin`, interrupteur off = pas d'écoute, exclu d'Android à la compilation.
- Annulation conditionnée à l'empreinte de l'état après (ne jamais écraser une retouche de l'auteur).
- Rendu ciblé obligatoire (sinon la frappe suivante écrase l'écriture IA).
- Mémoire IA dans `book.aiMemoire` (sinon perdue par les snapshots).
- Clients : Le Chat et ChatGPT = MCP distant seulement → incompatibles avec l'architecture locale.
