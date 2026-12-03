# Journal

## 2026-12-03 — Cahier des charges v0.2
- Deux agents en parallèle : revue critique du code (Plan) + vérification web (MCP, Tauri, sécurité).
- P1 revérifié à la main : sous Tauri, pas de réécriture auto du `.clio`.
- v0.2 : modèle de menace, authentification mutuelle, relais Channel/invoke spécifié, versions par empreinte,
  annulation conditionnelle, rendu ciblé, mémoire dans `book.aiMemoire`, id d'entités, lots renumérotés (L0-L8, LT),
  tableau des clients compatibles.
- En attente : validation décisions §12 (dont L8 et langage de clio-mcp).

## 2026-12-03 — Cahier des charges du connecteur MCP
- Lu : `FORMAT-CLIO.md`, `Cargo.toml`, `lib.rs`, capacités Tauri, extraits de `index.html` (état, stockage, snapshots, `.clio`).
- Tranché : Tauri 2.
- Corrigé dans le récapitulatif : WebSocket côté Rust (pas webview), IndexedDB fait foi (pas le `.clio`), annulation inexistante à construire.
- Produit : `docs/connecteur-mcp/CAHIER-DES-CHARGES.md`, dossier `memoire/`.
- En attente : validation des décisions §12.
