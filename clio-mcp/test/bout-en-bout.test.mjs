/* Bout en bout : client MCP → clio-mcp (stdio) → vrai pont Rust (faux_clio) → écho.
   Prérequis : cargo build --example faux_clio dans clio-tauri/src-tauri/pont. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const ICI = fileURLToPath(new URL('.', import.meta.url));
const FAUX = join(ICI, '../../clio-tauri/src-tauri/pont/target/debug/examples/faux_clio');
const SERVEUR = join(ICI, '../dist/index.js');
const dossier = mkdtempSync(join(tmpdir(), 'clio-mcp-'));
const fichier = join(dossier, 'ia-pont.json');
let faux;

async function client(chemin = fichier) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [SERVEUR],
    env: { ...process.env, CLIO_PONT_FICHIER: chemin }, stderr: 'ignore' }));
  return c;
}
const texte = r => r.content.map(x => x.text).join('');

before(async () => {
  assert.ok(existsSync(FAUX), `binaire absent : ${FAUX}`);
  faux = spawn(FAUX, [fichier], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, ko) => { faux.stdout.once('data', ok); faux.once('exit', ko); });
});
after(() => faux?.kill('SIGINT'));

test('les outils de lecture sont exposés, annotés lecture seule', async () => {
  const c = await client();
  const { tools } = await c.listTools();
  const noms = tools.map(t => t.name).sort();
  assert.deepEqual(noms, ['clio_annuler', 'clio_bloc_ajouter_texte', 'clio_bloc_creer', 'clio_bloc_modifier',
    'clio_bloc_remplacer_extrait', 'clio_etat', 'clio_lire_bloc', 'clio_lire_chapitre', 'clio_lire_entites',
    'clio_lire_memoire', 'clio_lire_scene', 'clio_lister_livres', 'clio_memoire_ecrire', 'clio_note_ia_ecrire',
    'clio_rechercher', 'clio_structure']);
  const ecriture = tools.filter(t => t.annotations?.readOnlyHint === false).map(t => t.name);
  assert.equal(ecriture.length, 7);
  assert.ok(tools.filter(t => !ecriture.includes(t.name)).every(t => t.annotations?.readOnlyHint === true));
  await c.close();
});

test('un appel traverse clio-mcp et le pont, et revient', async () => {
  const c = await client();
  const r = await c.callTool({ name: 'clio_structure', arguments: { bookId: 'L1' } });
  assert.ok(!r.isError, texte(r));
  const j = JSON.parse(texte(r));
  assert.equal(j.outil, 'clio_structure');
  assert.equal(j.params.bookId, 'L1');
  await c.close();
});

test('erreur de Clio rendue comme erreur d\'outil', async () => {
  const c = await client();
  const r = await c.callTool({ name: 'clio_lire_bloc', arguments: { bookId: 'L1', blockId: 'absent' } });
  assert.equal(r.isError, true);
  assert.match(texte(r), /^INTROUVABLE/);
  await c.close();
});

test('paramètres invalides refusés avant d\'atteindre Clio', async () => {
  const c = await client();
  const r = await c.callTool({ name: 'clio_rechercher', arguments: { bookId: 'L1', texte: 'x' } }).catch(e => ({ isError: true, content: [{ text: String(e) }] }));
  assert.equal(r.isError, true);
  await c.close();
});

test('Clio fermé : message clair', async () => {
  const c = await client(join(dossier, 'inexistant.json'));
  const r = await c.callTool({ name: 'clio_etat', arguments: {} });
  assert.equal(r.isError, true);
  assert.match(texte(r), /^CLIO_FERME/);
  await c.close();
});

test('mauvais jeton : clio-mcp détecte que ce n\'est pas Clio', async () => {
  const faux2 = join(dossier, 'faux-jeton.json');
  const v = JSON.parse(readFileSync(fichier, 'utf8'));
  writeFileSync(faux2, JSON.stringify({ ...v, jeton: '00'.repeat(32) }));
  const c = await client(faux2);
  const r = await c.callTool({ name: 'clio_etat', arguments: {} });
  assert.equal(r.isError, true);
  assert.match(texte(r), /^IMPOSTEUR/);
  await c.close();
});
