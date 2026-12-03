# État du projet — mis à jour le 2026-12-03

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
- Cahier des charges **v0.2** : `docs/connecteur-mcp/CAHIER-DES-CHARGES.md` (intègre revue critique + vérif web).
- Aucun code écrit. Décisions §12 en attente de validation.

## Points de vigilance
- Sécurité pont : `127.0.0.1:0`, authentification mutuelle HMAC, `Host` strict, refus `Origin`, interrupteur off = pas d'écoute, exclu d'Android à la compilation.
- Annulation conditionnée à l'empreinte de l'état après (ne jamais écraser une retouche de l'auteur).
- Rendu ciblé obligatoire (sinon la frappe suivante écrase l'écriture IA).
- Mémoire IA dans `book.aiMemoire` (sinon perdue par les snapshots).
- Clients : Le Chat et ChatGPT = MCP distant seulement → incompatibles avec l'architecture locale.
