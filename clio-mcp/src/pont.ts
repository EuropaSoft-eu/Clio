/* Client du pont local de Clio (crate clio-pont, côté Rust).
   Protocole 1 : voir clio-tauri/src-tauri/pont/src/lib.rs.
   - Lit le fichier de connexion à chaque (re)connexion : port, pid, jeton.
   - Authentification mutuelle HMAC-SHA256 : le jeton ne circule jamais, et
     on vérifie que c'est bien Clio qui répond avant d'envoyer quoi que ce soit.
   - Aucun en-tête Origin (le pont le refuse) ; Host = 127.0.0.1:<port>. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

export const PROTOCOLE = 1;
const IDENTIFIANT_APP = 'eu.europasoft.clio';
const DELAI_CONNEXION_MS = 3000;
const DELAI_REQUETE_MS = 15000;

export type Reponse = { ok: boolean; code?: string; message?: string; [k: string]: unknown };

export class ErreurPont extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const FERME = "Clio n'est pas ouvert, ou le connecteur IA y est désactivé. Ouvrez Clio, puis Réglages › Connecteur IA › Lecture seule.";

/* Même dossier que app_data_dir() de Tauri : data_dir()/identifiant. */
export function fichierConnexion(env = process.env, plateforme = process.platform): string {
  if (env.CLIO_PONT_FICHIER) return env.CLIO_PONT_FICHIER;
  const maison = homedir();
  let donnees: string;
  if (plateforme === 'win32') donnees = env.APPDATA || join(maison, 'AppData', 'Roaming');
  else if (plateforme === 'darwin') donnees = join(maison, 'Library', 'Application Support');
  else donnees = env.XDG_DATA_HOME || join(maison, '.local', 'share');
  return join(donnees, IDENTIFIANT_APP, 'ia-pont.json');
}

type InfosConnexion = { port: number; pid: number; jeton: Buffer };

function lireConnexion(chemin: string): InfosConnexion {
  let brut: any;
  try { brut = JSON.parse(readFileSync(chemin, 'utf8')); }
  catch { throw new ErreurPont('CLIO_FERME', FERME); }
  if (brut?.protocole !== PROTOCOLE)
    throw new ErreurPont('VERSION', `Version du pont incompatible (Clio : ${brut?.protocole}, clio-mcp : ${PROTOCOLE}). Mettez à jour Clio et clio-mcp.`);
  const port = Number(brut.port), pid = Number(brut.pid);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof brut.jeton !== 'string' || !/^[0-9a-f]{64}$/.test(brut.jeton))
    throw new ErreurPont('CLIO_FERME', FERME);
  // Fichier laissé par un Clio arrêté brutalement : le processus n'existe plus.
  if (Number.isInteger(pid) && pid > 0) {
    try { process.kill(pid, 0); }
    catch (e: any) { if (e?.code === 'ESRCH') throw new ErreurPont('CLIO_FERME', FERME); }
  }
  return { port, pid, jeton: Buffer.from(brut.jeton, 'hex') };
}

export function preuve(jeton: Buffer, role: 'client' | 'serveur', nc: string, ns: string): Buffer {
  return createHmac('sha256', jeton).update(`clio-pont|${PROTOCOLE}|${role}|${nc}|${ns}`).digest();
}

export class ClientPont {
  private ws: WebSocket | null = null;
  private connexion: Promise<WebSocket> | null = null;
  private attente = new Map<string, { resoudre: (r: Reponse) => void; minuterie: NodeJS.Timeout }>();
  private compteur = 0;

  constructor(private chemin = fichierConnexion()) {}

  private connecter(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
    if (this.connexion) return this.connexion;
    this.connexion = this.ouvrir().finally(() => { this.connexion = null; });
    return this.connexion;
  }

  private ouvrir(): Promise<WebSocket> {
    const infos = lireConnexion(this.chemin);
    return new Promise((resoudre, rejeter) => {
      const ws = new WebSocket(`ws://127.0.0.1:${infos.port}/`, {
        handshakeTimeout: DELAI_CONNEXION_MS, maxPayload: 1 << 20, perMessageDeflate: false,
      });
      const nc = randomBytes(32).toString('hex');
      let etape: 'defi' | 'pret' | 'ok' = 'defi';
      let ns = '';
      const echec = (code: string, message: string) => {
        clearTimeout(garde);
        if (etape !== 'ok') { try { ws.terminate(); } catch {} rejeter(new ErreurPont(code, message)); }
      };
      const garde = setTimeout(() => echec('CLIO_FERME', FERME), DELAI_CONNEXION_MS);
      ws.on('error', (e: any) => echec('CLIO_FERME', e?.code === 'ECONNREFUSED' ? FERME : `${FERME} (${e?.message ?? e})`));
      ws.on('unexpected-response', () => echec('REFUSE', 'Clio a refusé la connexion.'));
      ws.on('open', () => ws.send(JSON.stringify({ type: 'bonjour', protocole: PROTOCOLE, nonce: nc })));
      ws.on('close', () => {
        if (etape !== 'ok') return echec('REFUSE', "Clio a fermé la connexion pendant l'authentification (fichier de connexion périmé ?).");
        if (this.ws === ws) this.ws = null;
        for (const [id, a] of this.attente) { clearTimeout(a.minuterie); a.resoudre({ ok: false, code: 'CLIO_FERME', message: FERME }); this.attente.delete(id); }
      });
      ws.on('message', (donnees, binaire) => {
        if (binaire) return;
        let m: any;
        try { m = JSON.parse(String(donnees)); } catch { return; }
        if (etape === 'defi') {
          if (m?.type !== 'defi' || typeof m.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(m.nonce) || typeof m.preuve !== 'string')
            return echec('REFUSE', 'Réponse inattendue du pont.');
          ns = m.nonce;
          const attendue = preuve(infos.jeton, 'serveur', nc, ns);
          const recue = Buffer.from(m.preuve, 'hex');
          if (recue.length !== attendue.length || !timingSafeEqual(recue, attendue))
            return echec('IMPOSTEUR', "Le programme à l'écoute ne prouve pas qu'il est Clio : connexion abandonnée.");
          etape = 'pret';
          ws.send(JSON.stringify({ type: 'auth', preuve: preuve(infos.jeton, 'client', nc, ns).toString('hex') }));
        } else if (etape === 'pret') {
          if (m?.type !== 'pret') return echec('REFUSE', 'Authentification refusée par Clio.');
          etape = 'ok'; clearTimeout(garde);
          this.ws = ws; resoudre(ws);
        } else {
          const a = typeof m?.id === 'string' ? this.attente.get(m.id) : undefined;
          if (!a) return;
          clearTimeout(a.minuterie); this.attente.delete(m.id);
          a.resoudre(m.reponse && typeof m.reponse === 'object' ? m.reponse : { ok: false, code: 'INVALIDE', message: 'Réponse illisible.' });
        }
      });
    });
  }

  async appeler(outil: string, params: Record<string, unknown> = {}): Promise<Reponse> {
    let ws: WebSocket;
    try { ws = await this.connecter(); }
    catch (e) {
      if (e instanceof ErreurPont) return { ok: false, code: e.code, message: e.message };
      throw e;
    }
    const id = `m${++this.compteur}`;
    return new Promise(resoudre => {
      const minuterie = setTimeout(() => {
        this.attente.delete(id);
        resoudre({ ok: false, code: 'DELAI', message: "Clio n'a pas répondu à temps." });
      }, DELAI_REQUETE_MS);
      this.attente.set(id, { resoudre, minuterie });
      ws.send(JSON.stringify({ id, outil, params }));
    });
  }

  fermer() { this.ws?.close(); this.ws = null; }
}
