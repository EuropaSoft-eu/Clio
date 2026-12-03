# Clio — Connecteur IA (MCP) — Cahier des charges

**Version 0.1** · 2026-12-03 · Statut : à valider avant développement

Source : récapitulatif « Clio – Connecteur IA (MCP) », confronté au code de Clio 1.0.4
(`clio-tauri/`) et à la norme `FORMAT-CLIO.md` (format 2.0).

---

## 0. Corrections apportées au récapitulatif (vérifiées dans le code)

| Point du récapitulatif | Constat dans le dépôt | Conséquence |
|---|---|---|
| « Electron ou Tauri, à vérifier » | `clio-tauri/src-tauri/Cargo.toml` : **Tauri 2**, front en JS vanilla (`src/index.html`, ~9 400 lignes) | Tranché : **Tauri 2** |
| « Clio expose un WebSocket » | Une page web (webview) **ne peut pas écouter un port** | Le serveur WebSocket doit vivre **côté Rust** (`lib.rs`) et relayer vers la webview |
| « mise à jour … du fichier .clio » | L'état vivant est dans **IndexedDB** (`clio-livres`). Le `.clio` n'est écrit que si le livre est lié (`autoSaveClioIfLinked`) ou à l'export | Le connecteur modifie l'**état en mémoire** ; le `.clio` suit le mécanisme existant |
| « historique avec annulation » présenté comme garde-fou | **Aucune annulation n'existe** (pas de Ctrl+Z). Seuls existent 10 snapshots/livre, pris **à l'ouverture** du livre | Le journal d'annulation est un **développement à part entière**, prérequis bloquant |
| « notes humaines existantes » | Existent : `chapter.notes`, `scene.note`, `block.note`, `entity.note` | Les notes IA sont une **extension de format** (2.1) |
| Clio = application de bureau | Clio tourne aussi en **PWA** et sur **Android** | Le connecteur est **bureau uniquement** (Windows, macOS, Linux). Le code doit être désactivé ailleurs |

---

## 1. Objectif

Écrire un livre en dialoguant avec une IA ; chaque décision validée dans la conversation
est envoyée à Clio, qui l'applique et l'affiche immédiatement.

## 2. Architecture

```
IA (Claude Desktop / Claude Code / autre client MCP)
   │  stdio (JSON-RPC MCP)
   ▼
clio-mcp  (serveur MCP local, processus séparé)
   │  WebSocket ws://127.0.0.1:<port>  + jeton
   ▼
Clio — cœur Rust (Tauri)  ── événement Tauri ──►  webview (index.html)
                          ◄── invoke (réponse) ──     applique sur books[], journalise,
                                                       re-rend, sauvegarde IndexedDB
                                                       (+ .clio si lié)
```

### 2.1 Composants

| Composant | Langage | Rôle |
|---|---|---|
| `clio-mcp` | Node.js + TypeScript, SDK MCP officiel | Expose les outils MCP, valide les paramètres, transmet à Clio, renvoie la réponse |
| Pont Rust | Rust (`tokio-tungstenite`) dans `src-tauri` | Ouvre le WebSocket sur `127.0.0.1` uniquement, authentifie, relaie vers la webview |
| Module `ia-pont` | JS dans `index.html` | Seul endroit qui modifie le livre sur ordre de l'IA. Applique, journalise, rend la main |

Choix de Node pour `clio-mcp` : format `.mcpb` natif pour Claude Desktop, SDK MCP de référence.
Alternative à étudier : intégrer `clio-mcp` dans le binaire Rust (un seul exécutable, mais SDK MCP Rust moins mûr).

### 2.2 Clio fermé

Si Clio n'est pas lancé, chaque outil renvoie une erreur explicite :
« Clio n'est pas ouvert. Lancez Clio puis réessayez. » Pas d'écriture directe dans le `.clio`
en mode hors ligne (risque de conflit avec IndexedDB, qui fait foi).

## 3. Sécurité — exigences bloquantes

Un WebSocket sur `localhost` est **joignable par n'importe quelle page web** ouverte dans un
navigateur de la machine. Sans protection, un site malveillant pourrait réécrire un livre.

1. Écoute **exclusivement** sur `127.0.0.1` (jamais `0.0.0.0`).
2. **Jeton** aléatoire (256 bits) généré à chaque lancement de Clio, écrit dans le dossier de
   données de l'application (`app_data_dir/ia-pont.json` : port + jeton), droits fichier 600.
   `clio-mcp` le lit ; toute connexion sans jeton valide est fermée.
3. Refus de tout en-tête `Origin` présent (un client MCP n'en envoie pas ; un navigateur, si).
4. Une seule connexion à la fois (pas d'IA concurrentes sur un même livre).
5. Interrupteur dans les réglages : « Autoriser une IA à modifier mes livres » — **désactivé par défaut**.
6. Livre `locked: true` → toute écriture refusée (règle déjà posée par la norme §7.1).
7. Tout texte reçu de l'IA est traité comme texte (norme §12) ; aucune image acceptée en v1.

## 4. Principe de ciblage : par identifiant, jamais par position

Les objets portent déjà un `id` stable (`uid()`). Toute écriture cible un **id**, pas
« le chapitre 3 » : un déplacement fait entre deux appels décalerait les positions et l'IA
écrirait au mauvais endroit. Les outils de lecture renvoient toujours les `id`.

Chaque écriture porte aussi `bookId` ; si ce n'est pas le livre ouvert dans Clio, refus.

## 5. Outils MCP

### 5.1 Lecture

| Outil | Paramètres | Renvoie |
|---|---|---|
| `clio_etat` | — | Livre ouvert (id, titre), connexion, verrou, version de format |
| `clio_lister_livres` | — | id, titre, statut, nombre de mots |
| `clio_structure` | `bookId` | Arborescence chapitres > scènes > blocs : id, titre, type, mots, **sans le texte** |
| `clio_lire_chapitre` | `chapterId`, `avecTexte` (défaut vrai) | Chapitre complet + notes humaines + notes IA |
| `clio_lire_scene` | `sceneId` | Scène complète |
| `clio_lire_bloc` | `blockId` | Bloc complet |
| `clio_lire_entites` | `type` (`personnages` / `lieux`) | Fiches |
| `clio_lire_memoire` | — | Mémoire globale de reprise (§6) |
| `clio_rechercher` | `texte` | Occurrences (id du bloc + extrait), pour éviter de relire tout le livre |

`clio_structure` + `clio_lire_memoire` = contexte de démarrage d'une session. Le texte intégral
n'est jamais renvoyé en un seul appel.

### 5.2 Écriture

| Outil | Paramètres principaux |
|---|---|
| `clio_chapitre_creer` | `titre`, `sectionType`, `apres` (id ou début) |
| `clio_chapitre_modifier` | `chapterId`, champs à changer (`titre`, `notes`, `sectionType`) |
| `clio_chapitre_supprimer` | `chapterId` (vers la corbeille existante, jamais destruction) |
| `clio_chapitre_deplacer` | `chapterId`, `apres` |
| `clio_scene_creer / modifier / supprimer / deplacer` | idem ; `deplacer` accepte un `chapterId` cible |
| `clio_bloc_creer / modifier / supprimer / deplacer` | idem ; `modifier` accepte `texte`, `titre`, `note`, `accentIdx` |
| `clio_bloc_ajouter_texte` | `blockId`, `texte` — ajout en fin, sans réécrire l'existant |
| `clio_entite_creer / modifier` | `type`, `nom`, `fiche` |
| `clio_note_ia_ecrire` | cible (`book`/`chapter`/`scene`/`block` + id), `texte`, `mode` (`remplacer`/`ajouter`) |
| `clio_memoire_ecrire` | rubrique (§6), contenu |
| `clio_annuler` | `n` (défaut 1) — annule les dernières actions IA |

Règles communes :
- `supprimer` ne vide jamais un parent sous le minimum de la norme (≥ 1 chapitre, scène, bloc) : refus explicite.
- `modifier` exige `versionAttendue` (cf. §8) ; sinon refus.
- Renommer une entité **ne réécrit pas** les mentions `@`/`#` du texte (norme §8) : l'outil le signale à l'IA.

### 5.3 Réponse type

```json
{ "ok": true, "actionId": "a_m9x3...", "cible": "m9x2mn6op",
  "version": 42, "resume": "Bloc « Ouverture » modifié (+118 mots)" }
```
En erreur : `{ "ok": false, "code": "CONFLIT", "message": "…" }`. Codes : `CLIO_FERME`,
`DESACTIVE`, `LIVRE_VERROUILLE`, `MAUVAIS_LIVRE`, `INTROUVABLE`, `CONFLIT`, `INVARIANT`, `INVALIDE`.

## 6. Mémoire IA dans le format — proposition « format 2.1 »

### 6.1 Notes IA réparties

Nouveau champ facultatif `aiNote` (chaîne) sur le livre, le chapitre, la scène et le bloc,
**à côté** des notes humaines, jamais mélangé avec elles.

```jsonc
"aiNote": { "text": "…", "updatedAt": "2026-12-03T10:00:00Z", "by": "claude" }
```

### 6.2 Mémoire globale de reprise

Nouveau fichier d'archive `ai/memoire.json` :

```jsonc
{
  "formatMemoire": "1",
  "updatedAt": "…",
  "avancement": "",          // où en est le livre
  "decisions": [ { "date": "…", "texte": "…" } ],   // décisions narratives, ajout seul
  "style": "",               // voix, temps, personne, registre
  "aFaire": [ "…" ]
}
```

### 6.3 Compatibilité — point à vérifier avant de figer

- La norme §4 impose d'ignorer les entrées inconnues : un lecteur 2.0 ouvre un fichier 2.1. ✔
- **Risque** : un Clio 2.0 qui ouvre puis réenregistre un fichier 2.1 **perd** `ai/memoire.json`
  (non relu donc non réécrit). Les champs `aiNote` survivent probablement (objets conservés
  tels quels), à confirmer par test. Mesure : publier le support 2.1 en lecture/écriture
  **avant** d'activer le connecteur.
- La norme §13 exclut de l'archive ce qui relève de l'environnement de travail. La mémoire IA
  décrit **l'œuvre**, elle y a donc sa place — à acter explicitement dans la norme.

## 7. Journal d'annulation (prérequis)

- Chaque écriture IA enregistre l'état **avant** de l'objet touché (copie profonde de l'objet
  et de sa position), avec `actionId`, horodatage, outil, résumé.
- Annulation par l'IA (`clio_annuler`) et par l'auteur : panneau « Actions de l'IA » listant les
  actions, bouton « Annuler » sur chacune, et « Annuler toute la session IA ».
- Un snapshot complet (mécanisme existant `createSnapshot`) est pris **à la première écriture
  de chaque session IA**.
- Profondeur : 200 actions par livre, conservées dans IndexedDB (hors `.clio`, norme §13).
- Indication visuelle : surbrillance brève de l'élément modifié + bandeau « IA connectée ».

## 8. Conflits auteur / IA

Proposition : **versionnement optimiste par objet**.
- Chaque chapitre, scène, bloc porte un compteur `rev` (en mémoire, non écrit dans l'archive).
- L'IA lit (obtient `rev`), puis écrit avec `versionAttendue`. Si l'auteur a modifié l'objet
  entre-temps, Clio refuse (`CONFLIT`) et renvoie le texte actuel ; l'IA relit et repropose.
- Un bloc **en cours d'édition** par l'auteur (focus dans le champ) est refusé à l'écriture IA.

Aucune fusion automatique de texte : trop risqué sur de la prose.

## 9. Distribution

1. Étape 1 : `clio-mcp` lancé par `npx`/chemin local, déclaré à la main dans la config du client MCP.
2. Étape 2 : paquet `.mcpb` pour Claude Desktop.
3. Autres clients : tout client MCP stdio. Prise en charge de MCP par Mistral (Le Chat) et
   Microsoft Copilot **non vérifiée ici** ; GitHub Copilot dans VS Code accepte des serveurs MCP
   (à revérifier au moment du développement).

## 10. Lots de développement

| Lot | Contenu | Dépend de |
|---|---|---|
| L1 | Journal d'annulation + panneau « Actions de l'IA » (utile même sans IA) | — |
| L2 | Format 2.1 : `aiNote`, `ai/memoire.json`, lecture/écriture, mise à jour de `FORMAT-CLIO.md` | — |
| L3 | Pont Rust WebSocket + jeton + interrupteur réglages + module `ia-pont` (outils de lecture seuls) | — |
| L4 | `clio-mcp` : outils de lecture | L3 |
| L5 | Outils d'écriture + versionnement `rev` | L1, L3 |
| L6 | Notes IA et mémoire | L2, L5 |
| L7 | Paquet `.mcpb`, documentation utilisateur | L4–L6 |

Ordre conseillé : L3 → L4 (on voit tôt l'IA lire le livre, sans risque), puis L1 avant toute écriture.

## 11. Critères d'acceptation

- Clio fermé : erreur claire, aucun plantage du client MCP.
- Une page web locale tentant `new WebSocket('ws://127.0.0.1:<port>')` est rejetée.
- Une écriture IA est visible dans Clio en moins d'une seconde.
- Toute écriture IA est annulable ; l'annulation restaure l'état exact (test d'égalité JSON).
- Un livre verrouillé ne change pas, quel que soit l'outil.
- Un fichier 2.1 relu par Clio 2.1 conserve notes IA et mémoire ; relu par un lecteur 2.0, il reste ouvrable.
- `clio_structure` sur un livre de 150 000 mots renvoie moins de 10 000 jetons.

## 12. Décisions à prendre

| # | Question | Proposition |
|---|---|---|
| 1 | Electron ou Tauri | **Tranché : Tauri 2** |
| 2 | Notes IA visibles / modifiables par l'auteur ? | Visibles et modifiables, dans un onglet distinct des notes humaines (transparence, correction d'une mémoire fausse) |
| 3 | Contenu prioritaire de la mémoire | Les trois, structurés (§6.2) ; `decisions` en ajout seul |
| 4 | Mise à jour de la mémoire | À la demande de l'IA via outil, + consigne dans la description des outils : « mettre à jour la mémoire en fin de tâche » |
| 5 | Conflits | Versionnement optimiste + refus sur bloc en cours d'édition (§8) |
| 6 | Langage de `clio-mcp` | Node/TypeScript (à confirmer) |
