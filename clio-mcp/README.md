# clio-mcp — connecteur IA de Clio

Serveur MCP local qui permet à une IA (Claude Desktop, Claude Code, LM Studio,
Mistral Vibe, GitHub Copilot…) de **lire** les livres ouverts dans Clio.
Version 0.2 : lecture, et **écriture si l'auteur l'autorise**. Dans Clio :
Réglages › Connecteur IA › *Lecture et écriture*. Désactivé par défaut.

Tout reste sur l'ordinateur : clio-mcp parle à Clio par un canal local
protégé (voir `docs/connecteur-mcp/CAHIER-DES-CHARGES.md`, §3).

## Prérequis

- Clio pour ordinateur (Windows, macOS, Linux) avec le connecteur, ouvert.
- Dans Clio : **Réglages › Connecteur IA › Lecture seule**.
- Node.js 20 ou plus récent (inutile pour une future extension `.mcpb` de Claude Desktop, qui embarque Node).

## Installation (développement)

```bash
cd clio-mcp
npm install
npm run build
```

## Déclaration dans Claude Desktop

Fichier `claude_desktop_config.json` (Claude Desktop › Réglages › Développeur › Modifier la configuration) :

```json
{
  "mcpServers": {
    "clio": {
      "command": "node",
      "args": ["/chemin/complet/vers/Clio/clio-mcp/dist/index.js"]
    }
  }
}
```

Sous Windows, écrire le chemin avec des `\\` : `"C:\\Users\\...\\clio-mcp\\dist\\index.js"`.
Redémarrer Claude Desktop.

## Déclaration dans Claude Code

```bash
claude mcp add clio -- node /chemin/complet/vers/Clio/clio-mcp/dist/index.js
```

## Installation par extension (.mcpb)

Fichier `clio-0.2.0.mcpb` : dans Claude Desktop, Réglages › Extensions › Installer depuis un fichier.
Pas besoin d'installer Node : Claude Desktop embarque le sien.

Fabrication : `npm run build`, puis copier `dist/`, `manifest.json` et les dépendances de production dans un dossier de travail (`npm install --omit=dev`), puis `npx @anthropic-ai/mcpb pack <dossier>`.

## Outils

Lecture :

| Outil | Rôle |
|---|---|
| `clio_etat` | Vue courante, livre et chapitre ouverts, mode du connecteur |
| `clio_lister_livres` | Bibliothèque |
| `clio_structure` | Arborescence d'un livre, sans le texte |
| `clio_lire_chapitre` / `clio_lire_scene` | Texte paginé |
| `clio_lire_bloc` | Un bloc |
| `clio_lire_entites` | Fiches personnages ou lieux |
| `clio_lire_memoire` | Mémoire de reprise du livre |
| `clio_rechercher` | Recherche sans accents ni majuscules |

Écriture (refusée si l'auteur n'a pas choisi « Lecture et écriture ») :

| Outil | Rôle |
|---|---|
| `clio_bloc_creer` | Nouveau bloc dans une scène |
| `clio_bloc_modifier` | Texte, titre, note, couleur d'un bloc |
| `clio_bloc_ajouter_texte` | Ajout en fin de bloc |
| `clio_bloc_remplacer_extrait` | Remplacement d'un passage unique |
| `clio_note_ia_ecrire` | Note IA sur livre, chapitre, scène ou bloc |
| `clio_memoire_ecrire` | Avancement, style, à faire, décision |
| `clio_annuler` | Annule les dernières actions de l'IA |

Chaque écriture exige la version lue (`versionAttendue`). Si l'auteur a modifié l'élément entre-temps, Clio refuse et renvoie le contenu actuel. L'annulation refuse de la même façon si l'élément a changé depuis l'action de l'IA.

## Fichier de connexion

Clio écrit `ia-pont.json` (port, pid, clé) dans son dossier de données à
l'activation, et l'efface à la désactivation ou à la fermeture :

| Système | Emplacement |
|---|---|
| Windows | `%APPDATA%\eu.europasoft.clio\ia-pont.json` |
| macOS | `~/Library/Application Support/eu.europasoft.clio/ia-pont.json` |
| Linux | `~/.local/share/eu.europasoft.clio/ia-pont.json` |

Variable `CLIO_PONT_FICHIER` : autre emplacement (tests).

## Tests

```bash
(cd ../clio-tauri/src-tauri/pont && cargo test && cargo build --example faux_clio)
npm test
```
