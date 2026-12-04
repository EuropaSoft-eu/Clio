/* Format 2.1 : notes IA et mémoire du livre, avec le vrai code d'index.html. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chargerFormatClio } from './charger-index.mjs';

const clio = chargerFormatClio();
const donnees = o => JSON.parse(JSON.stringify(o));

function livre() {
  return {
    id: 'L1', title: 'Essai', author: '', genre: 'Roman', desc: '', goal: 1000, locked: false,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    characters: [], places: [],
    aiNote: { text: 'note du livre', updatedAt: '2026-12-04T10:00:00.000Z', by: 'ia' },
    aiMemoire: { formatMemoire: '1', updatedAt: '2026-12-04T10:00:00.000Z', avancement: 'Ch. 1 écrit',
                 style: 'Passé simple', decisions: [{ date: '2026-12-04', texte: 'Camille ment' }], aFaire: ['Relire'] },
    chapters: [{ id: 'c1', title: 'Ch', notes: '', sectionType: 'chapter', aiNote: { text: 'ch', updatedAt: '', by: '' },
      scenes: [{ id: 's1', title: '', note: '', aiNote: { text: 'sc' },
        blocks: [{ id: 'k1', title: '', text: 'x', note: '', accentIdx: 0, aiNote: { text: 'bl', updatedAt: '2026-12-04T10:00:00.000Z', by: 'ia' } }] }] }],
  };
}

test('mémoire écrite dans ai/memoire.json, absente de book.json', async () => {
  const zip = await clio.JSZip.loadAsync(await clio.bookToClioBlob(livre()));
  assert.ok(zip.file('ai/memoire.json'), 'fichier présent');
  const meta = JSON.parse(await zip.file('book.json').async('string'));
  assert.equal(meta.aiMemoire, undefined);
  assert.equal(JSON.parse(await zip.file('manifest.json').async('string')).format, '2.1');
});

test('aller-retour : notes IA et mémoire conservées', async () => {
  const b = await clio.clioToBook(await clio.bookToClioBlob(livre()));
  assert.deepEqual(donnees(b.aiMemoire).avancement, 'Ch. 1 écrit');
  assert.equal(b.aiMemoire.decisions[0].texte, 'Camille ment');
  assert.deepEqual(donnees(b.aiNote), { text: 'note du livre', updatedAt: '2026-12-04T10:00:00.000Z', by: 'ia' });
  assert.equal(b.chapters[0].aiNote.text, 'ch');
  assert.equal(b.chapters[0].scenes[0].aiNote.text, 'sc');
  assert.equal(b.chapters[0].scenes[0].blocks[0].aiNote.text, 'bl');
});

test('livre sans mémoire : aucun fichier ai/', async () => {
  const l = livre(); delete l.aiMemoire;
  const zip = await clio.JSZip.loadAsync(await clio.bookToClioBlob(l));
  assert.equal(zip.file('ai/memoire.json'), null);
  assert.equal((await clio.clioToBook(await clio.bookToClioBlob(l))).aiMemoire, undefined);
});

test('archive piégée : notes et mémoire assainies, texte borné', async () => {
  const zip = await clio.JSZip.loadAsync(await clio.bookToClioBlob(livre()));
  zip.file('ai/memoire.json', JSON.stringify({ avancement: { x: 1 }, decisions: [{ date: 3, texte: 'ok' }, 'nope'], aFaire: [1, 'a'] }));
  const piege = await zip.generateAsync({ type: 'blob' });
  const b = await clio.clioToBook(piege);
  assert.equal(b.aiMemoire.avancement, '');
  assert.deepEqual(donnees(b.aiMemoire.decisions), [{ date: '3', texte: 'ok' }]);
  assert.deepEqual(donnees(b.aiMemoire.aFaire), ['a']);
});

test('aiNote mal formée : retirée ou ramenée à la forme attendue', async () => {
  const l = livre();
  l.aiNote = 'chaîne';
  l.chapters[0].scenes[0].blocks[0].aiNote = { text: 'x'.repeat(30000), updatedAt: 'pas une date', by: 42 };
  const b = await clio.clioToBook(await clio.bookToClioBlob(l));
  assert.equal(b.aiNote, undefined);
  const n = b.chapters[0].scenes[0].blocks[0].aiNote;
  assert.equal(n.text.length, 20000);
  assert.equal(n.updatedAt, '');
  assert.equal(n.by, '42');
});
