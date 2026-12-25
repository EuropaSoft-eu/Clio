/* Espace en ligne : le vrai code d'index.html face à un faux Google Drive en
   mémoire. Deux « appareils » (deux contextes) partagent le même Drive.
   La connexion Google elle-même n'est pas testée ici : le jeton est fourni. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargerCloud, fauxLocalStorage } from './charger-index.mjs';

function fauxDrive() {
  const fichiers = new Map(), envois = new Map(), appels = [];
  let n = 0, panne = false;
  const json = (o, statut = 200, headers = {}) => new Response(JSON.stringify(o), { status: statut, headers });
  const vue = f => ({ id: f.id, name: f.name, headRevisionId: f.rev, modifiedTime: '2026-12-23T20:00:00Z', trashed: !!f.trashed, properties: f.properties });
  async function fetch(url, o = {}) {
    if (panne) throw new TypeError('Failed to fetch');
    const u = new URL(url), m = o.method || 'GET', id = decodeURIComponent(u.pathname.split('/files/')[1] || '');
    appels.push(`${m} ${u.pathname}`);
    assert.match(o.headers.Authorization, /^Bearer /);
    if (u.pathname.startsWith('/envoi/')) {
      const e = envois.get(u.pathname), f = e.id ? fichiers.get(e.id) : { id: 'f' + ++n };
      Object.assign(f, e.meta, { rev: 'r' + ++n, blob: o.body });
      fichiers.set(f.id, f);
      return json(vue(f));
    }
    if (u.pathname.startsWith('/upload/')) {
      if (id && !fichiers.has(id)) return json({}, 404);
      const lieu = '/envoi/' + ++n;
      envois.set(lieu, { id, meta: JSON.parse(o.body) });
      return json({}, 200, { Location: 'https://www.googleapis.com' + lieu });
    }
    if (m === 'POST') { const f = { id: 'd' + ++n, ...JSON.parse(o.body) }; fichiers.set(f.id, f); return json({ id: f.id }); }
    if (id) {
      const f = fichiers.get(id);
      if (!f) return json({}, 404);
      return u.searchParams.get('alt') ? new Response(f.blob) : json(vue(f));
    }
    const q = u.searchParams.get('q');
    const clioId = (q.match(/value='([^']*)'/) || [])[1];
    return json({ files: [...fichiers.values()].filter(f => !f.trashed && (
      q.startsWith("name='Clio'") ? /folder/.test(f.mimeType) :
      clioId ? f.properties && f.properties.clioId === clioId :
      f.parents && q.includes(`'${f.parents[0]}' in parents`))).map(vue) });
  }
  return { fetch, appels, fichiers, livres: () => [...fichiers.values()].filter(f => f.blob), couper: v => { panne = v; } };
}

const livre = (texte = 'Il était une fois') => ({
  id: 'livre1', title: 'Le Phare', stockage: 'cloud', genre: 'Roman', updatedAt: '2026-12-23T10:00:00Z',
  chapters: [{ id: 'c1', title: 'Chapitre 1', notes: '', scenes: [{ id: 's1', title: '', note: '',
    blocks: [{ id: 'b1', title: '', text: texte, note: '', accentIdx: 0 }] }] }],
});
const bloc = b => b.chapters[0].scenes[0].blocks[0];
const envoyer = (a, id = 'livre1') => a.exporte.synchroniserLivre(id, 'envoyer');

/* Appareil A avec un livre envoyé, appareil B qui l'a ouvert depuis Drive. */
async function deuxAppareils() {
  const d = fauxDrive(), a = chargerCloud(d), b = chargerCloud(d);
  a.exporte.books.push(livre());
  await envoyer(a);
  const [f] = await b.exporte.chercherDansDrive("properties has { key='clioId' and value='livre1' }");
  await b.exporte.ouvrirDepuisDrive(f);
  return { d, a, b, la: a.exporte.books[0], lb: b.exporte.books[0] };
}

test('un livre envoyé se retrouve sur un second appareil, et suit ses modifications', async () => {
  const { d, a, b, lb } = await deuxAppareils();
  assert.equal(d.livres()[0].name, 'Le Phare.clio');
  assert.equal(b.exporte.books.length, 1);
  assert.equal(bloc(lb).text, 'Il était une fois');
  bloc(lb).text = 'suite écrite ailleurs';
  await envoyer(b);
  await a.exporte.synchroniserLivre('livre1', 'ouvrir');
  assert.equal(bloc(a.exporte.books[0]).text, 'suite écrite ailleurs');
  assert.equal(a.exporte.books.length, 1);
  assert.equal(d.livres().length, 1);
});

test('deux versions divergentes : les deux sont gardées, celle en ligne est intacte', async () => {
  const { d, a, b, la, lb } = await deuxAppareils();
  bloc(la).text = 'version A'; bloc(lb).text = 'version B';
  await envoyer(b);
  await envoyer(a);
  const textes = a.exporte.books.map(l => bloc(l).text).sort();
  assert.deepEqual([...textes], ['version A', 'version B']);
  assert.equal(new Set(a.exporte.books.map(l => l.id)).size, 2);
  assert.equal(d.livres().length, 2);
  const enLigne = await a.exporte.clioToBook(d.livres()[0].blob);
  assert.equal(bloc(enLigne).text, 'version B');
  assert.equal(a.alertes.length, 1);
  await envoyer(a, a.exporte.books[0].id); await envoyer(a);
  assert.equal(d.livres().length, 2, 'le conflit ne se répète pas');
});

test('hors ligne : le livre reste à envoyer, puis part au retour du réseau', async () => {
  const { d, a, la } = await deuxAppareils();
  bloc(la).text = 'écrit dans le train';
  d.couper(true);
  await assert.rejects(envoyer(a));
  assert.equal(la.cloudStatut, 'attente');
  assert.equal(bloc(la).text, 'écrit dans le train');
  d.couper(false);
  await a.exporte.synchroniserLivre('livre1', 'auto');
  assert.equal(la.cloudStatut, 'ok');
  assert.equal(bloc(await a.exporte.clioToBook(d.livres()[0].blob)).text, 'écrit dans le train');
});

test('fichier supprimé dans Drive : signalé, copie locale intacte', async () => {
  const { d, a, la } = await deuxAppareils();
  d.livres()[0].trashed = true;
  bloc(la).text = 'toujours là';
  await assert.rejects(envoyer(a), e => e.code === 'introuvable');
  assert.equal(la.cloudStatut, 'introuvable');
  assert.equal(bloc(la).text, 'toujours là');
});

test('rien ne part vers Google pour un livre local, ni pour un livre inchangé', async () => {
  const { d, a, la } = await deuxAppareils();
  const avant = d.appels.length;
  await a.exporte.synchroniserLivre('livre1', 'auto');
  la.stockage = 'local'; bloc(la).text = 'secret';
  await envoyer(a);
  assert.equal(d.appels.length, avant);
});

test('envois simultanés : un seul fichier créé', async () => {
  const d = fauxDrive(), a = chargerCloud(d);
  a.exporte.books.push(livre());
  await Promise.all([envoyer(a), envoyer(a), envoyer(a)]);
  assert.equal(d.livres().length, 1);
  assert.equal(a.exporte.books.length, 1);
});

test("le lien en ligne n'entre pas dans le .clio, et un .clio piégé ne peut pas en imposer un", async () => {
  const { a, la } = await deuxAppareils();
  const zip = await a.exporte.JSZip.loadAsync(await a.exporte.bookToClioBlob(la));
  const meta = JSON.parse(await zip.file('book.json').async('string'));
  for (const k of ['stockage', 'cloud', 'cloudStatut']) assert.equal(k in meta, false, k);
  zip.file('book.json', JSON.stringify({ ...meta, stockage: 'cloud', cloud: { fileId: 'autre' } }));
  const lu = await a.exporte.clioToBook(await zip.generateAsync({ type: 'blob' }));
  assert.equal(lu.cloud, undefined);
  assert.equal(lu.stockage, undefined);
});

const jetonRecu = e => ({ scope: e.GOOGLE_PORTEE, access_token: 'j', expires_in: 3600 });
const bouton = e => e.elements['btn-cloud'].innerHTML + e.elements['btn-cloud'].title;

test('web : la connexion survit à la réouverture, puis un clic suffit, puis elle s’oublie', async () => {
  const localStorage = fauxLocalStorage(), ouvrir = () => chargerCloud({ ...fauxDrive(), localStorage, jeton: false }).exporte;
  let e = ouvrir();
  await e.reprendreCompte();
  assert.match(bouton(e), /icone-nuage-barre.*Aucun compte en ligne/);
  e.retenirJeton(jetonRecu(e));

  e = ouvrir();
  await e.reprendreCompte();
  assert.equal(await e.jetonGoogle(false), 'j');
  assert.match(bouton(e), /icone-google-drive.*Connecté à Google Drive/);

  localStorage.setItem('clio-compte-jeton', JSON.stringify({ valeur: 'j', expire: Date.now() - 1 }));
  e = ouvrir();
  await e.reprendreCompte();
  assert.match(bouton(e), /icone-google-drive.*Se reconnecter/);

  await e.deconnecterGoogle();
  assert.match(bouton(e), /icone-nuage-barre/);
  assert.deepEqual([...localStorage._map.keys()], []);
});

test('ordinateur : reconnexion par le trousseau, jeton jamais dans localStorage, hors ligne reste relié', async () => {
  const localStorage = fauxLocalStorage({ 'clio-compte-en-ligne': 'google' });
  const tauriInvoke = async c => ({ jeton_lire: 'durable', google_secret: 'cle' })[c];
  const ouvrir = fetch => chargerCloud({ fetch, localStorage, tauriInvoke, jeton: false }).exporte;
  let e, demande;
  e = ouvrir(async (u, o) => { if (/token$/.test(u)) demande = o.body; return new Response(JSON.stringify(jetonRecu(e))); });
  await e.reprendreCompte();
  assert.equal(demande.get('refresh_token'), 'durable');
  assert.match(bouton(e), /Connecté à/);
  assert.equal(localStorage.getItem('clio-compte-jeton'), null);

  e = ouvrir(async () => { throw new TypeError('Failed to fetch'); });
  await e.reprendreCompte();
  assert.match(bouton(e), /Connecté à/);

  e = ouvrir(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
  await e.reprendreCompte();
  assert.match(bouton(e), /Se reconnecter/);
});

test('version publique sans clé Google : le bouton disparaît, rien ne part', async () => {
  const d = fauxDrive(), localStorage = fauxLocalStorage({ 'clio-compte-en-ligne': 'google' });
  const e = chargerCloud({ ...d, localStorage, tauriInvoke: async () => null, jeton: false }).exporte;
  await e.reprendreCompte();
  await e.surveillerLivres(false);
  assert.equal(e.elements['btn-cloud'].style.display, 'none');
  assert.equal(d.appels.length, 0);
});

test('à l’ouverture de Clio, les changements faits ailleurs arrivent sans ouvrir le livre', async () => {
  const { d, a, b, lb } = await deuxAppareils();
  const autre = { ...livre('second'), id: 'livre2', title: 'Autre' };
  a.exporte.books.push(autre);
  await envoyer(a, 'livre2');
  bloc(lb).text = 'chapitre ajouté sur le web';
  await envoyer(b);
  a.exporte.retenirJeton(jetonRecu(a.exporte));
  await a.exporte.reprendreCompte();
  assert.equal(bloc(a.exporte.books[0]).text, 'chapitre ajouté sur le web');
  assert.equal(bloc(a.exporte.books[1]).text, 'second');
  assert.equal(a.exporte.books.length, 2);
  assert.equal(d.livres().length, 2);
});

test('la carte ne dit « Enregistré » que si Google a la dernière version', async () => {
  const { a, la } = await deuxAppareils();
  const { libelleCloud, marquerAEnvoyer, synchroniserLivre } = a.exporte;
  assert.match(libelleCloud(la), /Enregistré dans Google Drive le \d/);
  bloc(la).text = 'une phrase de plus';
  marquerAEnvoyer(la);
  assert.match(libelleCloud(la), /À envoyer/);
  await synchroniserLivre('livre1', 'auto');
  assert.match(libelleCloud(la), /Enregistré/);
  marquerAEnvoyer(la);                      // enregistrement sans changement réel
  await synchroniserLivre('livre1', 'auto');
  assert.match(libelleCloud(la), /Enregistré/);
  la.stockage = 'local';
  assert.equal(libelleCloud(la), 'Sur cet appareil seulement');
});

test('Clio resté ouvert : reçoit la version écrite ailleurs, l’annonce et garde le chapitre ouvert', async () => {
  const { a, b, lb } = await deuxAppareils(), e = a.exporte;
  e.retenirJeton(jetonRecu(e));
  e.openBook(0);
  lb.chapters.unshift({ id: 'c0', title: 'Prologue', notes: '', scenes: [] });
  await envoyer(b);

  const verif = e.surveillerLivres(true), page = e.elements['page-workspace'];
  assert.equal(page.inert, true, 'l’écriture attend la vérification');
  await verif;
  assert.equal(page.inert, false);
  assert.equal(e.books.length, 1);
  assert.equal(e.books[0].chapters.length, 2);
  assert.equal(e.chapitre(), 1, 'toujours dans « Chapitre 1 »');
  assert.match(e.elements['avis-cloud-texte'].textContent, /Le Phare.*autre appareil/);
  assert.equal(e.elements['avis-cloud'].hidden, false);
});

test('après une veille, la première frappe attend la vérification ; ensuite elle passe', async () => {
  const { a } = await deuxAppareils(), e = a.exporte;
  e.retenirJeton(jetonRecu(e));
  e.openBook(0);
  let retenues = 0;
  const frappe = { preventDefault() { retenues++; } };
  e.avantFrappe(frappe);
  assert.equal(retenues, 0);
  e.vieillir(8 * 3600000);
  e.avantFrappe(frappe);
  e.avantFrappe(frappe);
  assert.equal(retenues, 1);
});

test('hors ligne, la vérification rend la main et ne touche à rien', async () => {
  const { d, a, la } = await deuxAppareils(), e = a.exporte;
  e.retenirJeton(jetonRecu(e));
  e.openBook(0);
  d.couper(true);
  await e.surveillerLivres(true);
  assert.equal(e.elements['page-workspace'].inert, false);
  assert.equal(e.books[0], la);
});

/* Un Drive qui contient déjà deux livres, et un appareil neuf. */
async function driveRempli() {
  const d = fauxDrive(), a = chargerCloud(d);
  a.exporte.books.push(livre(), { ...livre('second'), id: 'livre2', title: 'Autre' });
  await envoyer(a); await envoyer(a, 'livre2');
  return { d, a, neuf: chargerCloud(d) };
}
const titres = x => [...x.exporte.books.map(b => b.title)].sort();

test('à la connexion, tous les livres du dossier arrivent, reliés et une seule fois', async () => {
  const { d, neuf } = await driveRempli(), e = neuf.exporte;
  await Promise.all([e.importerLivresEnLigne(), e.importerLivresEnLigne()]);
  await e.importerLivresEnLigne();
  assert.deepEqual(titres(neuf), ['Autre', 'Le Phare']);
  assert.ok(e.books.every(b => b.stockage === 'cloud' && b.cloudStatut === 'ok' && b.cloud.fileId));
  assert.match(e.elements['avis-cloud-texte'].textContent, /2 livres ajoutés/);
  assert.equal(neuf.alertes.length, 0);
  await e.synchroniserLivre('livre1', 'auto');
  assert.equal(d.livres().length, 2, 'rien n’est renvoyé en double');
});

test('un livre créé ailleurs arrive dans un Clio déjà connecté, même vide', async () => {
  const d = fauxDrive(), a = chargerCloud(d), b = chargerCloud(d);
  b.exporte.retenirJeton(jetonRecu(b.exporte));
  await b.exporte.surveillerLivres(false);
  assert.equal(b.exporte.books.length, 0);
  a.exporte.books.push(livre());
  await envoyer(a);
  await b.exporte.surveillerLivres(false);
  assert.deepEqual(titres(b), ['Le Phare']);
});

test('un livre mis à la corbeille ne revient pas seul, mais revient sur demande', async () => {
  const { d, neuf } = await driveRempli(), e = neuf.exporte;
  await e.importerLivresEnLigne();
  const i = e.books.findIndex(b => b.id === 'livre1');
  e.retenirRetrait(e.books[i]); e.books.splice(i, 1);
  const f = (await e.importerLivresEnLigne()).find(f => f.name === 'Le Phare.clio');
  assert.deepEqual(titres(neuf), ['Autre']);
  await e.ouvrirDepuisDrive(f);
  assert.deepEqual(titres(neuf), ['Autre', 'Le Phare']);
  assert.equal(d.livres().length, 2);
});

test('même livre déjà ici sans lien : identique, il est relié ; différent, les deux sont gardés', async () => {
  const { neuf } = await driveRempli(), e = neuf.exporte;
  e.books.push({ ...livre(), stockage: 'local' }, { ...livre('écrit ici'), id: 'livre2', title: 'Autre', stockage: 'local' });
  await e.importerLivresEnLigne();
  assert.equal(e.books.length, 3);
  assert.equal(e.books[0].stockage, 'cloud');
  assert.equal(e.books[0].title, 'Le Phare');
  assert.deepEqual([...e.books.slice(1).map(b => bloc(b).text)].sort(), ['second', 'écrit ici']);
  assert.equal(neuf.alertes.length, 1);
});

test('un livre remis « sur cet appareil » le reste, et un fichier illisible n’arrête pas les autres', async () => {
  const { d, a, neuf } = await driveRempli();
  a.exporte.books[0].stockage = 'local';
  await a.exporte.importerLivresEnLigne();
  assert.equal(a.exporte.books.length, 2);
  assert.equal(a.exporte.books[0].stockage, 'local');
  d.livres()[0].blob = new Blob(['abîmé']);
  await neuf.exporte.importerLivresEnLigne();
  assert.deepEqual(titres(neuf), ['Autre']);
});
