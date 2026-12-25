# Clio — Stockage des livres : cahier des charges (phase 1)

Statut : **Google Drive écrit en 1.1.0** pour le web et l'ordinateur, testé face à un faux Drive (`tests/espace-en-ligne.test.mjs`), puis essayé avec un vrai compte Google sur la version web en local (`http://localhost:8765`, 24 décembre 2026, constaté par l'utilisateur). La connexion de l'application Mac et l'envoi d'un livre depuis le Mac ont été constatés le même jour par l'utilisateur  ; ce livre a été retrouvé dans la version web locale, et un chapitre ajouté sur le web est revenu sur le Mac. La mise à jour automatique d'un Clio resté ouvert (§8.1) a été constatée ensuite par l'utilisateur. OneDrive et l'application Android ne sont pas faits.

Écarts avec ce document, qui reste la référence d'intention :
- le fichier porte le titre du livre (`Le Phare.clio`), lisible dans Drive ; l'identifiant est dans sa propriété `clioId` ;
- en cas de conflit, la version de cet appareil devient un livre à part, celle en ligne n'est pas touchée ;
- un livre local existant le reste ; il s'envoie par le bouton d'emplacement de sa carte (dossier ou logo du service) ;
- un livre en ligne n'écrit plus dans son ancien fichier `.clio` lié : un seul emplacement à la fois ;
- sur le web, le jeton d'accès (environ une heure, portée `drive.file`) est gardé dans `localStorage` pour survivre à une réouverture ; Google ne donne pas d'autorisation durable à une page sans serveur, il faut ensuite un clic ;
- pas de verrou léger ni d'avertissement « ouvert ailleurs » : la mise à jour automatique (§8.1) les remplace ;
- la liste du dossier s'affiche dans le panneau « Compte en ligne », pas au démarrage ; les livres en ligne déjà dans la bibliothèque sont, eux, vérifiés à chaque ouverture de Clio ;
- l'authentification sur ordinateur passe par un port local (loopback) sur les trois systèmes.

## 1. Contexte

Aujourd'hui, Clio est local : chaque livre est un fichier `.clio` sur l'appareil, et le stockage navigateur (IndexedDB) sert de copie de travail. Un livre commencé sur un appareil n'est pas visible sur un autre.

L'objectif est de permettre à l'auteur de travailler sur plusieurs appareils et systèmes (Mac, Windows, Linux, Android, web, PWA), en choisissant où chaque livre est stocké. Clio ne stocke aucune donnée de livre sur ses propres serveurs : le livre reste chez l'utilisateur, soit sur son appareil, soit dans son propre espace cloud.

## 2. Principes

1. **Le choix se fait par livre, à la création.** Il n'existe pas de réglage de stockage « par compte ».
2. **Deux options exclusives à la création** :
   - **Sur cet appareil seulement** : le livre n'existe que sur cet appareil. L'app affiche un avertissement : il n'apparaîtra pas sur les autres appareils.
   - **Sur un espace en ligne** : l'utilisateur choisit un fournisseur (Google Drive, Microsoft OneDrive en phase 1). Le livre est enregistré dans le dossier `Clio/` de ce fournisseur.
3. **Le fournisseur est un détail d'implémentation pour l'utilisateur.** L'app parle de « espace en ligne », nommé par le fournisseur choisi.
4. **Le choix est mémorisé par appareil** pour les créations suivantes, mais chaque livre garde son propre emplacement.
5. **Clio n'héberge rien.** Le client OAuth (identifiant de l'app) est enregistré par EuropaSoft chez chaque fournisseur ; les données vont dans l'espace de l'utilisateur.

## 3. Périmètre de la phase 1

**Inclus**
- Création d'un livre avec le choix « local » ou « Google Drive » / « OneDrive ».
- Connexion OAuth à Google Drive et Microsoft OneDrive, sur web / PWA, Mac, Windows, Linux et Android.
- Liste des livres présents dans le dossier `Clio/` du fournisseur connecté.
- Ouverture, édition et sauvegarde d'un livre cloud.
- Statut visible sur chaque livre (voir §6).
- Action « Envoyer vers le cloud » et « Garder seulement sur cet appareil » pour un livre existant.
- Copie locale comme cache et mode hors ligne.

**Hors périmètre (phases suivantes)**
- WebDAV (Infomaniak kDrive, Nextcloud, NAS) : phase 2.
- iCloud / Apple (réservé aux Mac, passe par CloudKit JS et un compte Apple Developer) : phase 3.
- Proton Drive : pas d'accès public stable à ce jour, à vérifier avant toute promesse.
- Fusion automatique de deux versions d'un même livre.
- Partage entre utilisateurs, collaboration en temps réel.

## 4. Modèle de données

- Chaque livre a un **identifiant unique** (UUID), écrit dans le fichier `.clio`. Le titre n'est jamais utilisé comme identifiant.
- Le fichier `.clio` reste le format d'export et de sauvegarde manuelle (voir `FORMAT-CLIO.md`).
- L'app tient, par appareil, une table `livres` : UUID, titre, emplacement (`local` ou identifiant du fournisseur), date de dernière synchro, état de synchro.
- **L'emplacement d'un livre est propre à l'appareil** : le même livre peut être `local` sur le téléphone et `Google Drive` sur le Mac, si l'utilisateur l'a décidé ainsi. Le cas normal est un seul emplacement cloud pour un livre partagé.

## 5. Dossier cloud `Clio/`

- **Google Drive** : dossier `Clio/` à la racine de « Mon Drive », créé par l'app. Périmètre OAuth `drive.file` : l'app ne voit que les fichiers qu'elle a créés ou ouverts. Le dossier est visible dans l'interface Drive.
- **OneDrive** : dossier d'application visible (Applications/Clio), accès par `Files.ReadWrite.AppFolder`.
- **Nom de fichier** : `Clio/<uuid>.clio`. Le titre est lu dans le fichier, pas dans le nom.
- **Import automatique**, quel que soit le fournisseur : à la connexion, au démarrage et à chaque vérification (§8.1), tous les livres du dossier absents de l'appareil sont importés et reliés, sans rien à cocher, puis annoncés. Exceptions :
  - un livre mis à la corbeille sur cet appareil n'y revient pas seul ; il reste dans la fenêtre « Compte en ligne » avec « Ajouter ». Se déconnecter oublie cette exception ;
  - un livre remis « Sur cet appareil seulement » le reste ;
  - le même livre déjà présent sans lien est relié s'il est identique ; sinon les deux versions sont gardées.
- **Limite Google Drive** : avec `drive.file`, Clio ne voit pas un `.clio` déposé à la main dans le dossier. Il faut l'ouvrir avec « Ouvrir un .clio », puis choisir Google Drive.
- **Livre introuvable** (supprimé ou déplacé dans le fournisseur) : l'app affiche « Livre introuvable dans l'espace en ligne » et propose de le retirer de la liste ou de le réenregistrer depuis la copie locale si elle existe. Elle ne supprime jamais la copie locale automatiquement.

## 6. Connexion et stockage

- **Connexion** : OAuth 2.0 avec PKCE, sans secret côté app. Le navigateur système ouvre la fenêtre de connexion ; l'app reçoit le jeton par redirection (lien profond sur Android et desktop, loopback sur Linux et Windows à valider).
- **Jetons** : stockés par le système quand il le permet (trousseau macOS, Credential Manager Windows, Secret Service Linux, stockage chiffré Android). Sur le web, jeton de session court, sans stockage durable en clair.
- **Déconnexion** : retire le jeton de l'appareil. Ne supprime rien chez le fournisseur.

## 7. Statut des livres

Chaque livre affiche un statut, lisible d'un coup d'œil :

| Statut | Sens |
|---|---|
| **Sur cet appareil** | Local seulement. Visible uniquement ici. |
| **Synchronisé** | Cloud, à jour. Date de dernière synchro. |
| **En attente** | Modifié hors ligne, synchro à faire au retour du réseau. |
| **Conflit** | Deux versions divergentes. Action demandée à l'utilisateur. |
| **Introuvable** | Le fichier a disparu côté fournisseur. |
| **Compte absent** | Livre dans un espace dont cet appareil n'est pas connecté. |

## 8. Synchronisation et conflits

- **Lecture** : à l'ouverture, la version cloud est comparée à la copie locale (date et identifiant de version).
- **Écriture** : chaque sauvegarde écrit la copie locale immédiatement, puis tente l'envoi au cloud. Si le réseau manque, le livre passe en « En attente ».
- **Politique de conflit (phase 1)** : ne jamais écraser silencieusement. Si deux versions divergent, l'app garde les deux, crée une copie « (conflit <date> <appareil>) » et signale le problème. La fusion automatique est reportée.
- **Verrou léger** : si le livre est ouvert sur un autre appareil connecté, un avertissement s'affiche. L'édition reste possible.

### 8.1 Modifications concurrentes

**Le cas à couvrir.** Clio reste ouvert à la maison. L'auteur écrit au travail, sur le web. À son retour, Clio doit avoir la dernière version et le dire, avant qu'il n'écrive.

**Ce que font les autres**

| Outil | Méthode | Limite |
|---|---|---|
| Scrivener + Dropbox | Demande de fermer le projet sur un appareil avant de l'ouvrir sur l'autre | Repose sur la mémoire de l'auteur ; un oubli crée des copies en conflit |
| Obsidian Sync | Fusionne automatiquement, ou crée une copie en conflit, au choix | La fusion peut dupliquer du texte |

**Choix de Clio : éviter le conflit, puis ne rien perdre s'il arrive.**

1. **Pas de verrou.** Un Clio oublié ouvert ne doit jamais empêcher d'écrire ailleurs.
2. **Envoi rapide** : 10 secondes après une pause, et quand Clio passe à l'arrière-plan.
3. **Vérification avant d'écrire** : au retour sur la fenêtre, à la première frappe après une veille, au retour du réseau, et toutes les 2 minutes. Pour le retour, la première frappe et le réseau, l'écriture attend la réponse, 5 secondes au plus ; la frappe qui a déclenché la vérification est à refaire.
4. **Mise à jour automatique** : si ce Clio n'a rien de non envoyé, il prend la dernière version, reste dans le même chapitre et affiche « Mise à jour : « … » a été modifié sur un autre appareil ».
5. **Si les deux côtés ont vraiment changé** (écriture hors ligne, par exemple) : les deux versions sont gardées et signalées.

**Limites connues**
- Hors ligne, ou si Google met plus de 5 secondes à répondre, l'auteur peut écrire sur une version ancienne : on retombe sur le point 5.
- Sur le web, la connexion Google expire après une heure environ. Un message propose alors de se reconnecter ; d'ici là, rien n'est envoyé ni vérifié.
- Deux envois dans la même seconde : le dernier remplace l'autre, qui reste dans l'historique du fichier Drive.

**Étape suivante proposée : la fusion par chapitre.** Garder la dernière version commune. Si les deux appareils ont touché des chapitres différents, assembler tout seul ; si c'est le même chapitre, garder les deux versions de ce chapitre côte à côte, au lieu de dupliquer tout le livre. L'écriture simultanée à plusieurs (type Google Docs) demande un serveur : hors périmètre.

## 9. Hors ligne et copie locale

- La copie locale (IndexedDB ou fichier selon la plateforme) est toujours tenue à jour pour les livres cloud. Elle permet de travailler sans réseau, par exemple en dictée sur le téléphone.
- Un livre local seul n'a pas de sauvegarde distante. Il faut l'expliquer dans l'interface et dans l'aide.
- La copie locale peut disparaître si l'utilisateur vide le stockage du navigateur ou désinstalle l'app. L'aide doit le dire.

## 10. Plateformes

| Plateforme | Connexion | Stockage local | Build |
|---|---|---|---|
| Web / PWA | Navigateur, PKCE | IndexedDB | `build-web.sh` |
| Mac | Navigateur système, lien profond | Système de fichiers | `npx tauri build` sur le Mac |
| Windows | Navigateur système, loopback à valider | Système de fichiers | CI GitHub (`windows-latest`) |
| Linux | Navigateur système, loopback à valider | Système de fichiers | CI GitHub (`ubuntu-latest`) |
| Android | Navigateur système, lien profond | Stockage de l'app | `build-android.sh` |

Tauri ne compile pas pour Linux ou Windows depuis un Mac : voir `docs/PLATEFORMES.md`. La CI GitHub est la voie retenue.

## 11. Critères d'acceptation (phase 1)

1. À la création, l'utilisateur choisit « local » ou un fournisseur ; le choix est enregistré pour l'appareil.
2. Un livre créé sur Google Drive depuis la tablette apparaît dans `Clio/` du Drive, et s'ouvre depuis un Mac connecté au même compte.
3. Un livre local seul n'apparaît pas sur un autre appareil, et l'interface l'indique.
4. Une modification faite hors ligne est conservée et envoyée au retour du réseau.
5. Deux versions divergentes ne s'écrasent jamais ; un conflit est signalé et les deux versions sont conservées.
6. Un Clio resté ouvert et sans modification locale récupère la dernière version au retour de l'auteur, l'annonce, et ne crée pas de seconde copie.
7. À la connexion d'un compte, tous les livres du dossier apparaissent dans la bibliothèque sans autre action, une seule fois.
8. Un livre supprimé côté fournisseur est signalé « Introuvable », sans suppression de la copie locale.
9. La déconnexion supprime le jeton de l'appareil et rien d'autre.
10. Les deux chemins (web et app Tauri) sont testés sur chaque plateforme du §10 avant livraison. Les étapes non testées sont signalées comme telles.

## 12. Décisions à valider

1. **Politique de conflit** : garder les deux versions (recommandé) ou demander à chaque fois ?
2. **Livre local déjà existant à la première connexion** : proposer de l'envoyer vers le cloud, ou le laisser local ?
3. **Nom du dossier** : `Clio/` (recommandé) ou un nom plus long ?
4. **Phase 1 limitée à Google Drive**, avec OneDrive en seconde étape, ou les deux d'un coup ?

## 13. Risques

- **Vérification Google** : les scopes sont non sensibles, mais une vérification d'app reste à prévoir avant ouverture à un large public.
- **Drive ou OneDrive supprimé par l'utilisateur** : perte possible si la copie locale a disparu. L'aide doit l'expliquer.
- **Taille des livres** (1 à 2 Go visés) : un Drive gratuit de 15 Go limite le nombre de livres. Le découpage en blocs est à étudier après la phase 1.
- **Redirection OAuth sur Linux et Windows** : à valider sur machine réelle, pas seulement en CI.
- **RGPD** : les livres sont dans l'espace de l'utilisateur, Clio n'en est pas hébergeur. La politique de confidentialité (`confidentialite.html`) doit le dire clairement.
