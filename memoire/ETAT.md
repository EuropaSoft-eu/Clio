# État du projet — mis à jour le 2026-12-03

## Architecture constatée
- Application : **Tauri 2** (`clio-tauri/src-tauri`, Rust) + front JS vanilla monofichier `clio-tauri/src/index.html` (~9 400 lignes).
- Cibles : bureau, Android (Google Play), PWA (GitHub Pages).
- Version appli : 1.0.4 (`Cargo.toml`). Format `.clio` : 2.0 (`FORMAT-CLIO.md`).
- État vivant des livres : IndexedDB `clio-livres` (repli localStorage). `.clio` écrit si livre lié (`autoSaveClioIfLinked`, l. ~6345) ou à l'export.
- Variable globale : `books[]`, `currentBookIdx`, `currentChapIdx` (l. ~3316). `uid()` l. ~3324.
- Snapshots : IndexedDB `clio-fs`/`snapshots`, 10 par livre, pris à l'ouverture (l. ~8505).
- **Pas d'annulation (Ctrl+Z) dans Clio.**
- Plugins Tauri : opener, dialog, fs. Aucun serveur réseau côté Rust.

## Chantier en cours : connecteur IA (MCP)
- Cahier des charges : `docs/connecteur-mcp/CAHIER-DES-CHARGES.md` (v0.1, à valider).
- Aucun code écrit.

## Points de vigilance
- WebSocket localhost joignable par les pages web : jeton + refus de `Origin` obligatoires.
- Extension format 2.1 : un Clio 2.0 qui réenregistre perd `ai/memoire.json`.
