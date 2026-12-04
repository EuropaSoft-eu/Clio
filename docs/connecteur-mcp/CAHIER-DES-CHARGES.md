# Clio — Connecteur IA (MCP) — Cahier des charges

**Version 0.2** · 2026-12-03 · Statut : validé le 2026-12-03 ; L0 à L7 réalisés le 2026-12-04, sauf points listés dans `memoire/ETAT.md` (voir §13 de ce fichier)

Sources : récapitulatif « Clio – Connecteur IA (MCP) » ; code de Clio 1.0.4 (`clio-tauri/`) ;
norme `FORMAT-CLIO.md` (2.0) ; revue critique du code (v0.1 → v0.2) ; vérification web au 2026-12-03 (§13).

Légende : **[F]** fait vérifié dans le code ou une source lue · **[H]** hypothèse à confirmer.

---

## 0. Constats sur l'existant

| Sujet | Constat | Preuve |
|---|---|---|
| Socle | **Tauri 2**, front JS vanilla monofichier (~9 450 lignes) | [F] `Cargo.toml`, `src/index.html` |
| Cibles | Bureau, Android, PWA | [F] |
| Canal réseau | Aucun. `lib.rs` : 3 plugins, ni `setup` ni commande | [F] `lib.rs` |
| Webview | Ne peut pas écouter un port → serveur WebSocket **côté Rust** | [F] |
| État vivant | IndexedDB `clio-livres` (repli localStorage), toute la bibliothèque sérialisée d'un bloc | [F] index.html ~3368-3506 |
| `.clio` sous Tauri | **Jamais réécrit automatiquement** : `autoSaveClioIfLinked` sort si `!HAS_FSAPI` ; sous Tauri, enregistrement = export ponctuel (`clioStatus='downloaded'`) | [F] l. 5914, 6268-6279, 6349 |
| Annulation | **Aucune** (pas de Ctrl+Z). 10 snapshots/livre, pris à l'ouverture, FIFO | [F] l. 3802, 8505-8565 |
| Notes humaines | `chapter.notes`, `scene.note`, `block.note`, `entity.note` | [F] norme §7 |
| Identifiants | Chapitres, scènes, blocs, images : `id` (`uid()`). **Personnages et lieux : pas d'id** | [F] l. 3324, norme §7.6 |
| Champs inconnus | Conservés par IndexedDB, l'écriture et la lecture `.clio` (non testé, lu dans le code). **Fichiers d'archive inconnus perdus** | [F] l. 3506, 6003-6012, 6171-6211 |
| Version de format | Écrite en dur `"2.0"`, jamais contrôlée à la lecture | [F] l. 5999, 6171 |
| Saisie | Le texte est recopié **depuis le champ** à chaque frappe (`b.text = this.value`) ; les re-rendus détruisent le champ actif | [F] l. 4896, 4501, 4922 |
| Livre « ouvert » | `currentBookIdx` est un index, jamais remis à -1, décalé par import (`unshift`) | [F] l. 3316, 3811, 6532 |

## 1. Objectif

Écrire un livre en dialoguant avec une IA ; chaque décision validée dans la conversation est
envoyée à Clio, qui l'applique et l'affiche immédiatement. **Pas de validation côté Clio,
mais tout est annulable.**

## 2. Architecture

```
Client MCP (Claude Desktop, LM Studio, Claude Code, …)
   │ stdio, JSON-RPC MCP (une ligne = un message ; journaux sur stderr)
   ▼
clio-mcp  ─ lit app_data_dir/ia-pont.json (port, pid, démarrage)
   │ WebSocket ws://127.0.0.1:<port choisi par l'OS>, authentification mutuelle
   ▼
Clio — cœur Rust (tokio + tokio-tungstenite, lancé dans setup())
   │ Channel Tauri (Rust → JS)          ▲ invoke('ia_reponse', {id, …})
   ▼                                    │
Module JS ia-pont : file d'attente série → applique sur books[] → journal → rendu ciblé
                    → saveBooks() (IndexedDB)
```

### 2.1 Composants

| Composant | Choix | Note |
|---|---|---|
| `clio-mcp` | Node.js + TypeScript, `@modelcontextprotocol/server` (ligne v2) | [F] Claude Desktop embarque Node pour les `.mcpb`. Autres clients : Node requis sur la machine. Alternative : binaire Rust (`rmcp`) livré avec Clio — [H] maturité non vérifiée |
| Pont Rust | `tokio::net::TcpListener` + `tokio_tungstenite::accept_hdr_async` | [F] aucun plugin Tauri de serveur WebSocket ; `tauri-plugin-websocket` est client seulement |
| Relais vers la webview | `tauri::ipc::Channel` ouvert par la webview | [F] la doc Tauri déconseille les événements pour ce type d'échange |
| Module `ia-pont` | JS dans `index.html` | Seul point d'entrée des écritures IA |

### 2.2 Relais Rust ↔ webview (spécification)

1. La webview appelle `ia_attacher(channel)` **après** `LIVRES_PRETS` : c'est le signal « prêt ».
   Avant ce signal, toute requête reçoit `CLIO_PAS_PRET`.
2. Chaque requête porte un `id` ; Rust tient `Mutex<HashMap<id, oneshot::Sender>>`.
3. Réponse par `invoke('ia_reponse', {id, …})` ; délai `tokio::time::timeout` de 10 s → `DELAI`,
   entrée nettoyée, réponse tardive ignorée.
4. Côté JS, requêtes traitées **une par une** (file d'attente) : deux écritures ne se croisent jamais.
5. Fenêtre unique `main` ; `tauri-plugin-single-instance` pour interdire deux Clio simultanés
   (sinon deux instances réécrivent la même IndexedDB et se disputent le port).

### 2.3 Livre ouvert

« Ouvert » = page atelier active **et** `books[currentBookIdx].id === bookId`. Toujours comparer
les `id`, jamais l'index. `clio_etat` renvoie la vue courante (bibliothèque, atelier, lecture).

### 2.4 Le `.clio`

Les écritures IA vont dans **IndexedDB**, comme une saisie de l'auteur. Le `.clio` n'est mis à
jour qu'à l'export manuel. Lot optionnel L8 : sauvegarde liée sous Tauri (mémoriser le chemin,
réécrire via `plugin:fs`).

### 2.5 Clio fermé

Erreur `CLIO_FERME` : « Clio n'est pas ouvert. Lancez Clio puis réessayez. » Aucune écriture
directe dans un `.clio`.

## 3. Sécurité

### 3.1 Modèle de menace

| Protégé contre | Non protégé contre |
|---|---|
| Pages web ouvertes dans un navigateur (CSWSH, DNS rebinding) | Processus du **même compte** utilisateur (ils peuvent déjà écrire dans IndexedDB) |
| Autres comptes de la machine | |
| Autres applications Android (connecteur absent sur mobile) | |
| Contenu piégé dans un `.clio` reçu (injection de consignes) | |

### 3.2 Exigences

1. **Interrupteur** « Autoriser une IA à modifier mes livres », **désactivé par défaut**. Éteint =
   le serveur **n'écoute pas** (commandes `ia_activer` / `ia_desactiver`).
2. Écoute sur `127.0.0.1:0` (port choisi par l'OS). `ia-pont.json` écrit **après** l'écoute réussie :
   port, pid, heure de démarrage. Supprimé à la sortie. Droits : 600 (Unix), ACL propriétaire seul (Windows).
3. Jeton aléatoire 256 bits, régénéré à chaque activation, stocké dans `ia-pont.json`.
4. **Authentification mutuelle** par défi-réponse (HMAC-SHA256 de nonces avec le jeton) : le jeton
   ne circule jamais ; `clio-mcp` vérifie aussi qu'il parle bien à Clio. Comparaison en temps constant.
   Jamais de jeton dans l'URL.
5. Poignée de main : `Host` exactement `127.0.0.1:<port>` ; tout en-tête `Origin` présent → refus 403.
6. Authentification exigée sous 2 s. Seule une connexion authentifiée compte ; une nouvelle
   connexion authentifiée remplace l'ancienne. Ping/pong.
7. Trame maximale 1 Mo ; débit limité (ordre de grandeur : 100 messages/min).
8. Code du pont compilé **uniquement sur bureau** (`#[cfg(desktop)]`, dépendances ciblées hors
   Android/iOS). Côté JS, disponibilité testée par la commande `ia_disponible`.
9. Livre `locked: true` → toute écriture refusée.
10. Textes reçus traités comme du texte (norme §12) ; aucune image en v1.
11. Notes IA et mémoire présentées à l'IA **comme des données, jamais comme des consignes**, avec
    leur provenance (écrites dans cette installation ou importées d'un fichier).

Références : spécification MCP 2025-11-25 (validation `Origin`, écoute localhost) ; OWASP WebSocket
Cheat Sheet ; CVE-2025-49596 (MCP Inspector), CVE-2025-66414 (SDK TS, `Host`). Le transport stdio
entre client et `clio-mcp` n'est pas exposé au DNS rebinding.

## 4. Ciblage et versions

- Toute écriture cible un **id** et porte `bookId`. Jamais de position.
- Personnages et lieux : format 2.1 leur ajoute un `id` (§6.3). En attendant, ciblage par `nom`
  exact, refus si ambigu ; une entité au format hérité (chaîne) est convertie en objet avant écriture.
- **Version = empreinte du contenu** (hachage SHA-256 du JSON canonique de l'objet, sans `open`).
  Rien à instrumenter dans Clio, rien d'écrit dans le fichier, survit au rechargement.
- Toute lecture renvoie `version`. `modifier`, `supprimer`, `deplacer` exigent `versionAttendue` ;
  `creer` et `deplacer` exigent la version du parent.
- Chapitre encore au format 1.0 en mémoire (`blocks` sans `scenes`) : normalisé avant toute écriture.
- Identifiants des créations IA : `crypto.randomUUID()` filtré `[A-Za-z0-9_-]`, unicité contrôlée.

## 5. Outils MCP

### 5.1 Lecture

| Outil | Paramètres | Renvoie |
|---|---|---|
| `clio_etat` | — | Livre ouvert (id, titre), vue, chapitre affiché, verrou, version de format |
| `clio_lister_livres` | — | id, titre, statut, mots |
| `clio_structure` | `bookId` | Arborescence sans texte : id, titre, type, mots, version |
| `clio_lire_chapitre` | `chapterId`, `debut`, `limite` | Chapitre paginé, notes humaines + IA, versions |
| `clio_lire_scene` | `sceneId` | Scène complète |
| `clio_lire_bloc` | `blockId` | Bloc complet |
| `clio_lire_entites` | `type` | Fiches personnages ou lieux |
| `clio_lire_memoire` | — | Mémoire globale (§6.2) |
| `clio_rechercher` | `texte`, `max` (défaut 20) | id du bloc + extrait |

### 5.2 Écriture

| Outil | Paramètres principaux |
|---|---|
| `clio_livre_modifier` | titre, résumé, genre, objectif |
| `clio_chapitre_creer / modifier / supprimer / deplacer` | `chapterId`, `apres`, `titre`, `notes`, `sectionType` |
| `clio_scene_creer / modifier / supprimer / deplacer` | `deplacer` accepte un chapitre cible |
| `clio_bloc_creer / modifier / supprimer / deplacer` | `texte`, `titre`, `note`, `accentIdx` |
| `clio_bloc_ajouter_texte` | ajout en fin de bloc |
| `clio_bloc_remplacer_extrait` | `ancien` (doit être unique dans le bloc) → `nouveau` |
| `clio_entite_creer / modifier / supprimer` | `type`, `nom`, `fiche` |
| `clio_note_ia_ecrire` | cible (livre, chapitre, scène, bloc), `texte`, `mode` |
| `clio_memoire_ecrire` | rubrique, contenu |
| `clio_annuler` | `n` (défaut 1) |

Règles :
- Suppression = corbeille existante ; jamais sous les minimums de la norme (≥ 1 chapitre, scène, bloc).
- Sections dynamiques (glossaire, index, répertoire, registre, sommaire) : **hors périmètre v1**,
  création et modification refusées.
- Renommer une entité ne réécrit pas les `@`/`#` du texte (norme §8) : l'outil le signale.
- Écriture refusée (`EN_EDITION`) si le bloc ciblé a le focus, ou si les notes du chapitre affiché
  sont en cours de saisie.
- **Rendu ciblé** : `ia-pont` met à jour le nœud concerné (valeur du champ, compteurs), sans
  re-rendu global quand un champ a le focus. Sinon la frappe suivante de l'auteur écraserait
  l'écriture IA, ou le re-rendu ferait perdre curseur et saisie à l'auteur.

### 5.3 Réponses et erreurs

```json
{ "ok": true, "actionId": "a_…", "bookId": "…", "cible": "…", "version": "sha256:…",
  "resume": "Bloc « Ouverture » modifié (+118 mots)" }
```
Codes : `CLIO_FERME`, `CLIO_PAS_PRET`, `DESACTIVE`, `DELAI`, `LIVRE_VERROUILLE`, `MAUVAIS_LIVRE`,
`INTROUVABLE`, `CONFLIT` (renvoie le contenu actuel), `EN_EDITION`, `INVARIANT`, `INVALIDE`, `HORS_PERIMETRE`.

## 6. Mémoire IA — format 2.1

### 6.1 Notes IA réparties

Champ facultatif `aiNote` sur le livre, le chapitre, la scène et le bloc. **Type : objet.**

```jsonc
"aiNote": { "text": "…", "updatedAt": "2026-12-03T10:00:00Z", "by": "claude" }
```
`text` ≤ 20 000 caractères, `updatedAt` ISO 8601, `by` chaîne ≤ 40 caractères.

### 6.2 Mémoire globale

- **En mémoire et dans IndexedDB** : `book.aiMemoire` (survit donc aux snapshots et restaurations).
- **Dans l'archive** : fichier `ai/memoire.json`, sorti par `bookToClioBlob`, relu par `clioToBook`.

```jsonc
{
  "formatMemoire": "1",
  "updatedAt": "…",
  "avancement": "",
  "decisions": [ { "date": "…", "texte": "…" } ],   // ajout seul
  "style": "",
  "aFaire": [ "…" ]
}
```

### 6.3 Modifications de la norme (`FORMAT-CLIO.md`)

- §4 : nouvelle entrée `ai/memoire.json`.
- §5 : `format` vaut `"2.1"` ; l'écrire réellement (aujourd'hui figé à `"2.0"`).
- §7 : `aiNote` (objet) ; `id` facultatif sur les entités.
- §9.8 : assainissement de `aiNote` et de la mémoire dans `assainirLivreImporte`.
- §13 : la mémoire IA décrit l'œuvre et entre dans l'archive ; export possible « sans données IA »
  (confidentialité : un `.clio` transmis à un éditeur emporterait sinon les notes IA).
- §14 : ligne 2.1.

### 6.4 Compatibilité

- Lecteur 2.0 → ouvre un fichier 2.1 ; conserve `aiNote` ; **perd `ai/memoire.json`** au réenregistrement.
- Mesure : version 1.0.5 qui **avertit** à l'ouverture d'un fichier de format supérieur à celui
  qu'elle connaît, publiée avant le support 2.1.

## 7. Journal d'annulation

- Chaque action IA stocke : `actionId`, horodatage, outil, résumé, **état avant** (copie de
  l'objet sans les données d'image, images référencées par id), **empreinte de l'état après**,
  position en (id du parent, id du frère précédent).
- **Annuler n'est possible que si l'état présent correspond à l'empreinte de l'état après.**
  Sinon `CONFLIT` : l'auteur a retouché l'objet ; Clio lui propose de choisir.
- Ordre inverse (LIFO) par défaut. Annulation isolée seulement si aucune action postérieure ne
  touche le même sous-arbre.
- Annuler une suppression retire aussi l'élément de la corbeille (sinon doublon d'id).
- Panneau « Actions de l'IA » : liste, annulation unitaire, « annuler la session IA ».
- Snapshot complet à la première écriture de chaque session IA, dans une **file séparée** des
  snapshots de l'auteur (la FIFO de 10 évincerait sinon les siens).
- Stockage : IndexedDB, hors `.clio`. Plafond : 200 actions **et** un plafond en octets [H] 20 Mo.
- Repère visuel : surbrillance brève de l'élément modifié, bandeau « IA connectée ».

## 8. Conflits auteur / IA

Versionnement optimiste par empreinte (§4) + refus `EN_EDITION` (§5.2). Pas de fusion automatique
de prose. En cas de `CONFLIT`, l'IA relit et repropose.

## 9. Clients compatibles (vérification au 2026-12-03)

| Client | MCP local stdio | Utilisable avec Clio |
|---|---|---|
| Claude Desktop | Oui, config JSON ou extension `.mcpb` (Node embarqué) | **Oui — cible principale** |
| Claude Code | Oui | Oui |
| LM Studio ≥ 0.3.17 | Oui (`~/.lmstudio/mcp.json`) | Oui (modèles locaux) |
| Mistral Vibe CLI | Oui (`~/.vibe/config.toml`) | Oui |
| Mistral Le Chat (web) | Non : serveurs distants seulement | **Non** |
| Mistral Vibe Desktop | Non vérifié | ? |
| GitHub Copilot (VS Code, Visual Studio, CLI) | Oui | Oui (outil de développeur) |
| Microsoft Copilot grand public | Non confirmé | **Non** en l'état |
| Microsoft 365 Copilot, Copilot Studio | Distant seulement | **Non** |
| ChatGPT | Distant seulement (mode développeur web) | **Non** |

Conséquence : l'architecture locale sert Claude, LM Studio, Mistral Vibe et Copilot pour
développeurs. Le Chat et ChatGPT exigeraient un serveur **distant**, contraire au choix
« aucun serveur externe » : hors périmètre.

Distribution `.mcpb` : manifeste `@anthropic-ai/mcpb` (`server.type: "node"`), installation
manuelle par l'utilisateur. [F] Le répertoire officiel de Claude n'accepte plus de soumissions MCPB.

## 10. Lots de développement

| Lot | Contenu | Dépend de | Livré dans |
|---|---|---|---|
| L0 | Avertissement « format plus récent » à l'ouverture d'un `.clio` | — | 1.0.5 |
| L1 | Pont Rust : serveur, sécurité §3, `single-instance`, relais §2.2, interrupteur ; `ia-pont` en **lecture seule** ; exclusion Android | — | 1.1 |
| L2 | `clio-mcp` : outils de lecture, empreintes de version | L1 | 1.1 |
| L3 | Journal d'annulation + panneau « Actions de l'IA » | — | 1.1 |
| L4 | Outils d'écriture, rendu ciblé, `EN_EDITION` | L2, L3 | 1.1 |
| L5 | Format 2.1 : `aiNote`, `aiMemoire`, id d'entités, assainissement, norme | L0 | 1.2 |
| L6 | Outils notes IA et mémoire | L4, L5 | 1.2 |
| L7 | Paquet `.mcpb`, guide utilisateur | L2-L6 | 1.2 |
| L8 | (option) `.clio` lié et réécrit automatiquement sous Tauri | — | à décider |
| LT | Banc de tests continu : client WebSocket hostile, `Host`/`Origin` forgés, égalité JSON après annulation, livre de 150 000 mots, compilation bureau **et** APK | — | chaque lot |

## 11. Critères d'acceptation

- Interrupteur éteint : aucun port ouvert.
- Clio fermé : `CLIO_FERME`, aucun plantage du client MCP.
- Rejet : page web (`Origin`), `Host` forgé, client sans jeton, client qui n'authentifie pas Clio.
- L'APK Android compile et ne contient pas le pont.
- Écriture IA visible dans Clio en moins d'une seconde, fenêtre au premier plan. [H] Comportement
  fenêtre réduite à mesurer (WebView2, WKWebView).
- L'auteur tape dans le bloc A pendant que l'IA écrit le bloc B : rien n'est perdu, curseur conservé.
- Annulation sans retouche de l'auteur : égalité JSON exacte avec l'état avant.
- Annulation après retouche : `CONFLIT`, rien d'écrasé.
- Livre verrouillé : inchangé quel que soit l'outil.
- Fichier 2.1 : notes et mémoire conservées par Clio 2.1, y compris après snapshot/restauration ;
  ouvrable par un lecteur 2.0.
- `clio_structure` sur 150 000 mots : moins de 10 000 jetons.

## 12. Décisions

| # | Question | Statut |
|---|---|---|
| 1 | Electron ou Tauri | **Tranché : Tauri 2** |
| 2 | Notes IA visibles / modifiables | Proposé : visibles et modifiables, onglet distinct |
| 3 | Contenu de la mémoire | Proposé : avancement, décisions (ajout seul), style, à faire |
| 4 | Mise à jour de la mémoire | Proposé : outil appelé par l'IA en fin de tâche |
| 5 | Conflits | Proposé : empreinte + `EN_EDITION` + annulation conditionnelle |
| 6 | Langage de `clio-mcp` | Proposé : Node/TS (Node embarqué dans Claude Desktop) ; réévaluer Rust/`rmcp` |
| 7 | `.clio` vivant sous Tauri (L8) | À décider |
| 8 | Le Chat / ChatGPT (serveur distant) | Proposé : hors périmètre |

## 13. Sources externes (consultées le 2026-12-03)

- MCP, spécification 2025-11-25, transports : github.com/modelcontextprotocol/modelcontextprotocol (docs/specification/2025-11-25/basic/transports.mdx)
- MCP, révision 2026-07-28 : blog.modelcontextprotocol.io/posts/2026-07-28/
- SDK TypeScript : github.com/modelcontextprotocol/typescript-sdk ; npm `@modelcontextprotocol/server` 2.4.0
- MCPB : github.com/modelcontextprotocol/mcpb (MANIFEST.md, CLI.md) ; npm `@anthropic-ai/mcpb` 2.1.2
- Claude Desktop, serveurs locaux : support.claude.com/en/articles/10949351 ; claude.com/docs/connectors/building/mcpb
- Tauri 2 : tauri-docs (calling-frontend, calling-rust, capabilities) ; plugins-workspace (websocket = client)
- Mistral : docs.mistral.ai (le-chat … mcp-connectors ; vibe/code/cli/mcp-servers) — extraits seulement
- Microsoft : learn.microsoft.com (windows/ai/mcp ; plugins/build-mcp-plugins ; copilot-studio) — extraits seulement
- LM Studio : lmstudio.ai/docs/app/mcp
- Sécurité : OWASP WebSocket Security Cheat Sheet ; NVD CVE-2025-49596, CVE-2025-66414

Plusieurs pages (Mistral, Microsoft, VS Code, OWASP MCP) n'ont été lues qu'en extrait de moteur
de recherche : à relire avant développement.

## 14. Réalisation (2026-12-04)

| Élément | État |
|---|---|
| L0 — avertissement format plus récent | Fait (Clio 1.0.5) |
| L1 — pont sécurisé, lecture | Fait (crate `clio-pont`, 15 tests Rust ; module JS, 51 tests) |
| L2 — clio-mcp, lecture | Fait (6 tests bout en bout avec le vrai pont) |
| L3 — journal et annulation | Fait : état avant + empreinte après ; annulation LIFO ; refus si retouche ; journal dans IndexedDB (`clio-fs` v3, magasin `ia`), 100 actions max |
| L4 — écriture | Partiel : création, modification, ajout, remplacement de passage. **Non fait** : suppression et déplacement de blocs, création et déplacement de chapitres et scènes, écriture des fiches personnages et lieux (pas d'identifiant) |
| L5 — format 2.1 | Fait : `aiNote`, `ai/memoire.json`, assainissement, norme `FORMAT-CLIO.md` §4.3, §7, §14 |
| L6 — notes et mémoire | Fait : outils ; affichage et édition des notes IA dans l'interface (bloc, scène, chapitre ; zone distincte des notes humaines, §12.2). Non fait : note du livre (fiche) |
| L7 — paquet .mcpb | Fait (`clio-mcp/clio-0.2.0.mcpb`, validé) |
| L8 — `.clio` vivant sous Tauri | Non décidé, non fait |
| Export « sans données IA » | Non fait |
| Annulation isolée (hors ordre) | Non fait : LIFO seulement |

Points non vérifiés sur machine réelle : l'interface Clio lancée avec la webview (liaison `Channel`), Windows, macOS, Android (compilation).
