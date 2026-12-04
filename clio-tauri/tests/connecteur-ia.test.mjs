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
const ctx = (extra = {}) => ({ books: bibliotheque(), currentBookIdx: 0, currentChapIdx: 0, vue: 'atelier',
                               version: '1.1.0', format: '2.0', ...extra });
const appel = async (outil, params, c = ctx()) => donnees(await ia.iaExecuter({ outil, params }, c));

test('clio_etat : livre ouvert seulement dans l\'atelier ou en lecture', async () => {
  let r = await appel('clio_etat', {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.livreOuvert, { id: 'L1', titre: 'Le Clocher', verrouille: false });
  assert.equal(r.chapitreAffiche.id, 'c1');
  assert.equal(r.connecteur.mode, 'lecture');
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
  assert.equal((await appel('clio_bloc_modifier', { bookId: 'L1' })).code, 'HORS_PERIMETRE');
  assert.equal((await appel('toString', {})).code, 'HORS_PERIMETRE');
  assert.equal((await appel('constructor', {})).code, 'HORS_PERIMETRE');
});

test('lecture seule : aucun outil ne modifie la bibliothèque', async () => {
  const c = ctx(); const avant = JSON.stringify(c.books);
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
