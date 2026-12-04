/* Connecteur IA (lot L1, lecture seule) : les outils exécutés avec le vrai
   code d'index.html, sur une bibliothèque en mémoire. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { evaluer, extraireLigne, extraireEntre } from './charger-index.mjs';

function charger() {
  const code = [
    extraireLigne('const countW='),
    extraireEntre('/* ═══════════════════ CONNECTEUR IA (MCP) ═══════════════════',
                  '/* ═══ fin CONNECTEUR IA — logique des outils ═══ */'),
    `({ iaExecuter, iaEmpreinte, iaCanonique, IA_OUTILS })`,
  ].join('\n');
  return evaluer(code, { crypto: webcrypto, TextEncoder }).exporte;
}
const ia = charger();
const donnees = o => JSON.parse(JSON.stringify(o));

function bibliotheque() {
  return [
    { id: 'L1', title: 'Le Clocher', author: 'Y. C.', genre: 'Roman', desc: 'Résumé', goal: 80000,
      locked: false, status: 'encours', updatedAt: '2026-12-01T00:00:00.000Z',
      characters: [{ name: 'Camille', note: 'Fiche C', open: true }, 'Ancien'],
      places: [{ name: 'Le champ', note: '', open: false }],
      chapters: [
        { id: 'c1', title: 'Chapitre I', notes: 'notes ch', sectionType: 'chapter', scenes: [
          { id: 's1', title: 'Ouverture', note: 'n s1', blocks: [
            { id: 'b1', title: 'B1', text: '@Camille attendait près du #Le champ. Été brûlant.', note: 'nb1', accentIdx: 2,
              images: [{ id: 'i1', data: 'data:image/png;base64,AAAA', mime: 'image/png', name: 'p.png', caption: 'légende' }] },
            { id: 'b2', title: '', text: 'x'.repeat(30000), note: '', accentIdx: 0 },
          ] },
          { id: 's2', title: '', note: '', blocks: [{ id: 'b3', title: '', text: 'y'.repeat(30000), note: '' }] },
        ] },
        { id: 'c0', title: 'Ancien', notes: '', blocks: [{ id: 'b9', title: '', text: 'ete ancien', note: '' }] },
      ] },
    { id: 'L2', title: 'Fini', locked: true, status: 'encours', chapters: [], characters: [], places: [] },
  ];
}
let compteur = 0;
const ctx = (extra = {}) => ({ books: bibliotheque(), currentBookIdx: 0, currentChapIdx: 0, vue: 'atelier',
                               version: '1.1.0', format: '2.1', mode: 'lecture', ecriture: false,
                               journal: [], nouvelId: () => 'n' + (++compteur), ...extra });
const appel = async (outil, params, c = ctx()) => donnees(await ia.iaExecuter({ outil, params }, c));

test('clio_etat : livre ouvert seulement dans l\'atelier ou en lecture', async () => {
  let r = await appel('clio_etat', {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.livreOuvert, { id: 'L1', titre: 'Le Clocher', verrouille: false });
  assert.equal(r.chapitreAffiche.id, 'c1');
  assert.equal(r.connecteur.mode, 'lecture');
  assert.equal(r.connecteur.ecriture, false);
  r = await appel('clio_etat', {}, ctx({ vue: 'bibliotheque' }));
  assert.equal(r.livreOuvert, null);
});

test('clio_lister_livres : statut, verrou, mots', async () => {
  const r = await appel('clio_lister_livres', {});
  assert.equal(r.livres.length, 2);
  assert.equal(r.livres[1].statut, 'termine');
  assert.equal(r.livres[0].mots, 8 + 1 + 1 + 2);
});

test('clio_structure : sans texte, avec id et versions, format ancien signalé', async () => {
  const r = await appel('clio_structure', { bookId: 'L1' });
  const s = JSON.stringify(r);
  assert.ok(!s.includes('xxxxx') && !s.includes('attendait'), 'aucun texte dans la structure');
  assert.equal(r.chapitres[0].scenes[0].blocs[0].id, 'b1');
  assert.match(r.chapitres[0].version, /^sha256:[0-9a-f]{64}$/);
  assert.equal(r.chapitres[1].formatAncien, true);
  assert.equal(r.chapitres[1].scenes[0].id, null);
  assert.deepEqual(r.personnages, ['Camille', 'Ancien']);
});

test('clio_lire_chapitre : pagination par taille, toujours au moins un bloc', async () => {
  const p1 = await appel('clio_lire_chapitre', { bookId: 'L1', chapterId: 'c1' });
  assert.equal(p1.totalBlocs, 3);
  assert.deepEqual(p1.scenes.flatMap(s => s.blocs.map(b => b.id)), ['b1', 'b2']);
  assert.equal(p1.suite, 2);
  const p2 = await appel('clio_lire_chapitre', { bookId: 'L1', chapterId: 'c1', debut: 2 });
  assert.deepEqual(p2.scenes.map(s => s.id), ['s2']);
  assert.equal(p2.suite, null);
  // Page minuscule : un bloc trop gros passe quand même, seul.
  const p3 = await appel('clio_lire_chapitre', { bookId: 'L1', chapterId: 'c1', debut: 1, maxCaracteres: 1000 });
  assert.deepEqual(p3.scenes.flatMap(s => s.blocs.map(b => b.id)), ['b2']);
  assert.equal(p3.suite, 2);
  assert.equal(p1.chapitre.notes, 'notes ch');
});

test('clio_lire_bloc : texte, note, images sans leurs données', async () => {
  const r = await appel('clio_lire_bloc', { bookId: 'L1', blockId: 'b1' });
  assert.equal(r.sceneId, 's1');
  assert.equal(r.bloc.texte.startsWith('@Camille'), true);
  assert.equal(r.bloc.accent, 2);
  assert.deepEqual(r.bloc.images, [{ id: 'i1', nom: 'p.png', legende: 'légende', type: 'image/png' }]);
  assert.ok(!JSON.stringify(r).includes('base64'));
});

test('clio_lire_scene et clio_lire_entites', async () => {
  const s = await appel('clio_lire_scene', { bookId: 'L1', sceneId: 's2' });
  assert.equal(s.chapterId, 'c1');
  assert.equal(s.scene.blocs[0].id, 'b3');
  const e = await appel('clio_lire_entites', { bookId: 'L1', type: 'personnages' });
  assert.deepEqual(e.entites.map(x => [x.nom, x.fiche]), [['Camille', 'Fiche C'], ['Ancien', '']]);
});

test('clio_rechercher : insensible aux accents et à la casse, borné', async () => {
  const r = await appel('clio_rechercher', { bookId: 'L1', texte: 'ETE' });
  assert.equal(r.total, 2);
  assert.ok(r.resultats.some(x => x.blockId === 'b1' && x.extrait.includes('Été')));
  assert.ok(r.resultats.some(x => x.blockId === 'b9'));
  const m = await appel('clio_rechercher', { bookId: 'L1', texte: 'xx', max: 3 });
  assert.equal(m.resultats.length, 3);
  assert.equal(m.tronque, true);
});

test('erreurs : paramètres, introuvable, outil d\'écriture refusé', async () => {
  assert.equal((await appel('clio_structure', {})).code, 'INVALIDE');
  assert.equal((await appel('clio_structure', { bookId: 42 })).code, 'INVALIDE');
  assert.equal((await appel('clio_structure', { bookId: 'nope' })).code, 'INTROUVABLE');
  assert.equal((await appel('clio_lire_bloc', { bookId: 'L1', blockId: 'zz' })).code, 'INTROUVABLE');
  assert.equal((await appel('clio_lire_chapitre', { bookId: 'L1', chapterId: 'c1', debut: -1 })).code, 'INVALIDE');
  assert.equal((await appel('clio_rechercher', { bookId: 'L1', texte: ' ' })).code, 'INVALIDE');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b1', texte: 'x' })).code, 'HORS_PERIMETRE');
  assert.equal((await appel('toString', {})).code, 'HORS_PERIMETRE');
  assert.equal((await appel('constructor', {})).code, 'HORS_PERIMETRE');
  assert.equal((await appel('clio_annuler', { bookId: 'L1' })).code, 'HORS_PERIMETRE');
});

test('lecture seule : aucun outil ne modifie la bibliothèque', async () => {
  const c = ctx(); const avant = JSON.stringify(c.books);
  assert.equal((await appel('clio_lire_memoire', { bookId: 'L1' }, c)).ok, true);
  for (const [outil, params] of [['clio_etat', {}], ['clio_lister_livres', {}], ['clio_structure', { bookId: 'L1' }],
    ['clio_lire_chapitre', { bookId: 'L1', chapterId: 'c0' }], ['clio_lire_scene', { bookId: 'L1', sceneId: 's1' }],
    ['clio_lire_bloc', { bookId: 'L1', blockId: 'b1' }], ['clio_lire_entites', { bookId: 'L1', type: 'lieux' }],
    ['clio_rechercher', { bookId: 'L1', texte: 'champ' }]]) {
    assert.equal((await appel(outil, params, c)).ok, true, outil);
  }
  assert.equal(JSON.stringify(c.books), avant);
});

test('empreinte : stable, ignore `open` et l\'ordre des clés, sensible au contenu', async () => {
  const a = await ia.iaEmpreinte({ name: 'X', note: 'n', open: true });
  assert.equal(a, await ia.iaEmpreinte({ note: 'n', name: 'X', open: false }));
  assert.notEqual(a, await ia.iaEmpreinte({ name: 'X', note: 'n2' }));
});

/* ── Écriture (Clio 1.1) ── */
const ecr = (extra = {}) => ctx({ ecriture: true, ...extra });
const version = async (p, o) => (await appel(p.outil, p.params, ecr())).version;
async function verBloc(id, c = ecr()) {
  const r = await ia.iaExecuter({ outil: 'clio_lire_bloc', params: { bookId: 'L1', blockId: id } }, c);
  return r.bloc.version;
}

test('écriture refusée hors mode écriture, hors atelier, hors livre ouvert, verrouillé', async () => {
  const v = await verBloc('b3');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'z' })).code, 'HORS_PERIMETRE');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'z' }, ecr({ vue: 'bibliotheque' }))).code, 'MAUVAIS_LIVRE');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'z' }, ecr({ currentBookIdx: 1 }))).code, 'MAUVAIS_LIVRE');
  assert.equal((await appel('clio_lister_livres', {})).ok, true);
  assert.equal((await appel('clio_bloc_creer', { bookId: 'L2', sceneId: 's1', texte: 'x' }, ecr({ currentBookIdx: 1 }))).code, 'LIVRE_VERROUILLE');
});

test('saisie en cours : écriture refusée (EN_EDITION)', async () => {
  const v = await verBloc('b3');
  const r = await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'z' }, ecr({ saisieEnCours: () => true }));
  assert.equal(r.code, 'EN_EDITION');
});

test('modifier : version obligatoire, conflit renvoie le contenu actuel, puis succès', async () => {
  const c = ecr();
  const v0 = await verBloc('b3', c);
  const ok = await ia.iaExecuter({ outil: 'clio_bloc_modifier', params: { bookId: 'L1', blockId: 'b3', versionAttendue: v0, texte: 'nouveau' } }, c);
  assert.equal(ok.ok, true); assert.ok(ok.actionId);
  assert.equal(c.books[0].chapters[0].scenes[1].blocks[0].text, 'nouveau');
  const conf = await ia.iaExecuter({ outil: 'clio_bloc_modifier', params: { bookId: 'L1', blockId: 'b3', versionAttendue: v0, texte: 'encore' } }, c);
  assert.equal(conf.code, 'CONFLIT');
  assert.equal(conf.actuel.texte, 'nouveau');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', texte: 'x' }, c)).code, 'INVALIDE');
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1', blockId: 'b3', versionAttendue: ok.version }, c)).code, 'INVALIDE');
});

test('ajouter_texte et remplacer_extrait : unicité exigée', async () => {
  const c = ecr();
  let v = await verBloc('b1', c);
  const a = await ia.iaExecuter({ outil: 'clio_bloc_ajouter_texte', params: { bookId: 'L1', blockId: 'b1', versionAttendue: v, texte: 'Fin.' } }, c);
  assert.equal(a.ok, true);
  assert.ok(c.books[0].chapters[0].scenes[0].blocks[0].text.endsWith('\nFin.'));
  v = a.version;
  const dup = await ia.iaExecuter({ outil: 'clio_bloc_remplacer_extrait', params: { bookId: 'L1', blockId: 'b1', versionAttendue: await verBloc('b1', c), ancien: 'a', nouveau: 'A' } }, c);
  assert.equal(dup.code, 'INVALIDE');
  assert.match(dup.message, /fois/);
  const absent = await ia.iaExecuter({ outil: 'clio_bloc_remplacer_extrait', params: { bookId: 'L1', blockId: 'b1', versionAttendue: await verBloc('b1', c), ancien: 'introuvable-xyz', nouveau: 'x' } }, c);
  assert.equal(absent.code, 'INVALIDE');
  const ok = await ia.iaExecuter({ outil: 'clio_bloc_remplacer_extrait', params: { bookId: 'L1', blockId: 'b1', versionAttendue: await verBloc('b1', c), ancien: 'attendait', nouveau: 'attendit' } }, c);
  assert.equal(ok.ok, true);
  assert.ok(c.books[0].chapters[0].scenes[0].blocks[0].text.includes('@Camille attendit'));
});

test('bloc_creer : position après un bloc, puis annulation le retire', async () => {
  const c = ecr();
  const sv = (await ia.iaExecuter({ outil: 'clio_structure', params: { bookId: 'L1' } }, c)).chapitres[0].scenes[0].version;
  const r = await ia.iaExecuter({ outil: 'clio_bloc_creer', params: { bookId: 'L1', sceneId: 's1', versionAttendue: sv, texte: 'Nouveau', apres: 'b1' } }, c);
  assert.equal(r.ok, true);
  const ids = c.books[0].chapters[0].scenes[0].blocks.map(b => b.id);
  assert.equal(ids[1], r.bloc.id);
  const u = await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 1 } }, c);
  assert.equal(u.ok, true);
  assert.equal(c.books[0].chapters[0].scenes[0].blocks.length, 2);
});

test('annulation : restaure l\u2019état exact (égalité JSON), LIFO', async () => {
  const c = ecr();
  const avant = JSON.stringify(c.books);
  let v = await verBloc('b1', c);
  await ia.iaExecuter({ outil: 'clio_bloc_modifier', params: { bookId: 'L1', blockId: 'b1', versionAttendue: v, titre: 'T2', accentIdx: 5 } }, c);
  v = await verBloc('b1', c);
  await ia.iaExecuter({ outil: 'clio_bloc_ajouter_texte', params: { bookId: 'L1', blockId: 'b1', versionAttendue: v, texte: 'ajout' } }, c);
  const u2 = await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 2 } }, c);
  assert.equal(u2.ok, true); assert.equal(u2.annulees.length, 2);
  assert.equal(JSON.stringify(c.books), avant);
  assert.equal(c.journal.length, 0);
});

test('annulation après retouche de l\u2019auteur : CONFLIT, rien d\u2019écrasé', async () => {
  const c = ecr();
  const v = await verBloc('b3', c);
  await ia.iaExecuter({ outil: 'clio_bloc_modifier', params: { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'IA' } }, c);
  c.books[0].chapters[0].scenes[1].blocks[0].text = 'auteur';   // retouche humaine
  const u = await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 1 } }, c);
  assert.equal(u.code, 'CONFLIT');
  assert.equal(c.books[0].chapters[0].scenes[1].blocks[0].text, 'auteur');
  assert.equal(c.journal.length, 1, 'l\u2019action reste au journal');
});

test('note IA : écrire, compléter, annuler ; pas de note sur livre verrouillé', async () => {
  const c = ecr();
  const v = await verBloc('b1', c);
  const n1 = await ia.iaExecuter({ outil: 'clio_note_ia_ecrire', params: { bookId: 'L1', cible: 'bloc', cibleId: 'b1', versionAttendue: v, texte: 'Pistes' } }, c);
  assert.equal(n1.ok, true);
  const v2 = await verBloc('b1', c);
  await ia.iaExecuter({ outil: 'clio_note_ia_ecrire', params: { bookId: 'L1', cible: 'bloc', cibleId: 'b1', versionAttendue: v2, texte: 'suite', mode: 'ajouter' } }, c);
  assert.equal(c.books[0].chapters[0].scenes[0].blocks[0].aiNote.text, 'Pistes\nsuite');
  const u = await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 2 } }, c);
  assert.equal(u.ok, true);
  assert.equal(c.books[0].chapters[0].scenes[0].blocks[0].aiNote, undefined);
});

test('mémoire : rubriques, lecture, annulation', async () => {
  const c = ecr();
  const m1 = await ia.iaExecuter({ outil: 'clio_memoire_ecrire', params: { bookId: 'L1', rubrique: 'avancement', versionAttendue: 'null' === 'x' ? '' : (await ia.iaExecuter({ outil: 'clio_lire_memoire', params: { bookId: 'L1' } }, c)).version, contenu: 'Acte I' } }, c);
  assert.equal(m1.ok, true);
  const d = await ia.iaExecuter({ outil: 'clio_memoire_ecrire', params: { bookId: 'L1', rubrique: 'decision', versionAttendue: m1.version, contenu: 'Le phare reste ouvert' } }, c);
  assert.equal(d.ok, true);
  const lu = await ia.iaExecuter({ outil: 'clio_lire_memoire', params: { bookId: 'L1' } }, c);
  assert.equal(lu.memoire.avancement, 'Acte I');
  assert.equal(lu.memoire.decisions.length, 1);
  assert.equal((await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 2 } }, c)).ok, true);
  assert.equal(c.books[0].aiMemoire, undefined);
});

test('annulation par l\u2019auteur : possible même en mode lecture', async () => {
  const c = ecr();
  const v = await verBloc('b3', c);
  await ia.iaExecuter({ outil: 'clio_bloc_modifier', params: { bookId: 'L1', blockId: 'b3', versionAttendue: v, texte: 'IA' } }, c);
  const r = await ia.iaExecuter({ outil: 'clio_annuler', params: { bookId: 'L1', n: 1 } }, { ...c, ecriture: false, auteur: true });
  assert.equal(r.ok, true);
});

test('paramètres d\u2019écriture invalides : enum, taille, verrou de version', async () => {
  const c = ecr();
  assert.equal((await appel('clio_note_ia_ecrire', { bookId: 'L1', cible: 'monde', cibleId: 'b1', texte: 'x' }, c)).code, 'INVALIDE');
  assert.equal((await appel('clio_memoire_ecrire', { bookId: 'L1', rubrique: 'autre', contenu: 'x', versionAttendue: 'x' }, c)).code, 'INVALIDE');
  assert.equal((await appel('clio_bloc_creer', { bookId: 'L1', sceneId: 's1', texte: 'x'.repeat(100001), versionAttendue: 'x' }, c)).code, 'INVALIDE');
});
