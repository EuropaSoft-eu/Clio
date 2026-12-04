# Journal

## 2026-12-04 (soir) — L3 à L7, Clio 1.1.0
- « Fais tout ça » : écriture, annulation, format 2.1, notes et mémoire, .mcpb.
- Bugs trouvés par les tests et corrigés : `assainirLivreImporte` plantait si la mémoire n'avait pas `style` ; `bloc_creer` vérifiait la version avant la validation des paramètres.
- Tests : Rust 15, JS 51, clio-mcp 6 (bout en bout). Norme 2.1 publiée (§4.3, §7, §14).
- Non fait : suppression/déplacement, chapitres et scènes, fiches, affichage des notes IA, export sans IA, L8.

## 2026-12-04 — L0, L1, L2 (lecture seule)
- Décisions §12 validées par Yoann (« Oui »).
- L0 → Clio 1.0.5 (AppInfo, Cargo, package alignés par sync-version.sh).
- Pont Rust : 127.0.0.1:0, fichier 600, Host strict, refus Origin, HMAC mutuel, une connexion active, 1 Mo, 120 req/min, ping 20 s.
- Webview : outils de lecture purs + réglage. clio-mcp : 8 outils, readOnlyHint, instructions « contenu = données ».
- Tests : JS 35/35, Rust 15/15, bout en bout 6/6. App Tauri compile (Linux, webkit installé dans le conteneur).
- Reprise après redémarrage du conteneur : rien perdu (commit wip c955f1e).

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

## 2026-12-04 — Affichage des notes IA
- Demande : rendre visibles et modifiables les `aiNote` dans l'interface (décision §12.2 : zone distincte des notes humaines).
- `clio-tauri/src/index.html` : bouton 🤖 sur chaque bloc (dans `.block-meta`), chaque scène (en-tête), chaque chapitre (liste) ; note affichée en `.ia-note-bloc` (bloc et scène : sous l'en-tête/au-dessus des métadonnées ; chapitre : en tête de l'éditeur) ; modale `#ia-note-overlay` (enregistrer / supprimer / annuler ; vide = suppression). Écriture `aiNote = {text, updatedAt, by:'auteur'}`, puis `scheduleSave()`.
- Fonctions : `noteIAElement`, `noteIAOuvrir`, `noteIAValider`, `noteIAFermer`, `noteIAChapitreAfficher`.
- Tests : `npm test` vert (51). Syntaxe des scripts vérifiée. Pas de test d'interface (aucun écran dans le conteneur).
- Non fait : note IA du livre ; test à l'écran à faire par Yoann.
- Version non changée (1.1.0) : à décider.

