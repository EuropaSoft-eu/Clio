/* Lot L0 (1.0.5) : un .clio d'un format plus récent s'ouvre, mais l'auteur
   est averti que le réenregistrer peut perdre des données. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluer, extraireLigne, extraireEntre, APP_INFO } from './charger-index.mjs';

function charger() {
  const alertes = [];
  const code = [
    `const APP_CONFIG = { version: ${JSON.stringify(APP_INFO.version)} };`,
    extraireLigne('const ACCENTS = '),
    extraireLigne('const esc='),
    extraireLigne('const uid='),
    extraireEntre('/* ── Sérialiser un livre → Blob .clio ── */',
                  '/* ── Écrire un blob dans un FileHandle ── */'),
    `({ bookToClioBlob, clioToBook, formatPlusRecent, FORMAT_CLIO, JSZip })`,
  ].join('\n');
  return { ...evaluer(code, { showAlert: a => alertes.push(a) }).exporte, alertes };
}

const livre = () => ({
  id: 'b1', title: 'Essai', author: '', genre: 'Roman', desc: '', goal: 1000, locked: false,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  characters: [], places: [],
  chapters: [{ id: 'c1', title: 'Ch', notes: '', sectionType: 'chapter',
    scenes: [{ id: 's1', title: '', note: '', blocks: [{ id: 'k1', title: '', text: 'x', note: '', accentIdx: 0 }] }] }],
});

async function avecFormat(clio, format) {
  const blob = await clio.bookToClioBlob(livre());
  const zip = await clio.JSZip.loadAsync(blob);
  const m = JSON.parse(await zip.file('manifest.json').async('string'));
  if (format === undefined) delete m.format; else m.format = format;
  zip.file('manifest.json', JSON.stringify(m));
  return zip.generateAsync({ type: 'blob' });
}

test('formatPlusRecent : comparaison numérique majeur.mineur', () => {
  const { formatPlusRecent, FORMAT_CLIO } = charger();
  assert.equal(FORMAT_CLIO, '2.1');
  for (const f of ['2.2', '2.10', '3.0', '10.0']) assert.equal(formatPlusRecent(f), true, f);
  for (const f of ['2.0', '2.1', '1.0', '1.9', '', null, undefined, 'abc', '2', '2.1.0', ' 2.0 ']) assert.equal(formatPlusRecent(f), false, String(f));
});

test('le manifeste écrit porte FORMAT_CLIO', async () => {
  const clio = charger();
  const zip = await clio.JSZip.loadAsync(await clio.bookToClioBlob(livre()));
  assert.equal(JSON.parse(await zip.file('manifest.json').async('string')).format, '2.1');
});

test('fichier 2.0, 1.0 ou sans format : aucune alerte', async () => {
  for (const f of ['2.0', '2.1', '1.0', undefined]) {
    const clio = charger();
    await clio.clioToBook(await avecFormat(clio, f));
    assert.equal(clio.alertes.length, 0, String(f));
  }
});

test('fichier 2.2 : ouvert ET alerte, titre et format cités', async () => {
  const clio = charger();
  const b = await clio.clioToBook(await avecFormat(clio, '2.2'));
  assert.equal(b.title, 'Essai');
  assert.equal(clio.alertes.length, 1);
  assert.match(clio.alertes[0].msg, /« Essai »/);
  assert.match(clio.alertes[0].msg, /format 2\.2/);
});
