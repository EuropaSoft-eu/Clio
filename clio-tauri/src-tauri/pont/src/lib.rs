//! Pont local entre `clio-mcp` (le serveur MCP lancé par le client d'IA) et Clio.
//!
//! Cahier des charges : `docs/connecteur-mcp/CAHIER-DES-CHARGES.md`, §2.2 et §3.
//!
//! - Écoute uniquement sur `127.0.0.1`, port choisi par le système.
//! - Le fichier de connexion (`ia-pont.json` : port, pid, jeton) n'est écrit
//!   qu'après une écoute réussie, avec des droits restreints, et supprimé à l'arrêt.
//! - Poignée de main WebSocket : `Host` exactement `127.0.0.1:<port>`, tout
//!   en-tête `Origin` refusé (une page web en envoie toujours un).
//! - Authentification **mutuelle** par HMAC-SHA256 de deux nonces : le jeton ne
//!   circule jamais. Clio prouve d'abord qu'il connaît le jeton, puis le client.
//! - Une seule connexion authentifiée : une nouvelle remplace l'ancienne.
//! - Trames limitées à 1 Mo, débit limité, ping régulier.
//!
//! Ce module ne dépend pas de Tauri : il se teste seul (`cargo test`). Clio y
//! branche son relais vers la webview avec [`Pont::attacher`] et renvoie les
//! réponses avec [`Pont::repondre`].

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

/// Version du protocole du pont (indépendante de MCP).
pub const PROTOCOLE: u64 = 1;
/// Taille maximale d'un message ou d'une trame.
pub const TAILLE_MAX: usize = 1 << 20;
/// Délai pour s'authentifier après l'ouverture de la connexion.
pub const DELAI_AUTH: Duration = Duration::from_secs(2);
/// Intervalle des pings envoyés au client.
pub const INTERVALLE_PING: Duration = Duration::from_secs(20);
/// Débit maximal : requêtes par minute (seau à jetons).
pub const DEBIT_PAR_MINUTE: f64 = 120.0;

const LONGUEUR_NONCE: usize = 32;
const LONGUEUR_ID_MAX: usize = 64;

type HmacSha256 = Hmac<Sha256>;
/// Fonction qui transmet une requête à la webview. Rend `false` si la
/// transmission a échoué (webview fermée, canal rompu).
pub type Relais = Box<dyn Fn(Value) -> bool + Send + Sync>;

struct Serveur {
    arret: watch::Sender<bool>,
    fichier: PathBuf,
    port: u16,
}

struct Interne {
    relais: Mutex<Option<Relais>>,
    attente: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    serveur: Mutex<Option<Serveur>>,
    compteur: AtomicU64,
    /// Numéro de la connexion authentifiée active ; les autres se ferment.
    active: watch::Sender<u64>,
    delai_reponse: Duration,
}

/// Le pont. Clonable à moindre coût ; tous les clones partagent le même état.
#[derive(Clone)]
pub struct Pont {
    interne: Arc<Interne>,
}

/// Erreur rendue au client, au format des réponses d'outil de Clio.
pub fn erreur(code: &str, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message })
}

impl Pont {
    /// `delai_reponse` : temps laissé à la webview pour répondre à une requête.
    pub fn new(delai_reponse: Duration) -> Self {
        let (active, _) = watch::channel(0);
        Pont {
            interne: Arc::new(Interne {
                relais: Mutex::new(None),
                attente: Mutex::new(HashMap::new()),
                serveur: Mutex::new(None),
                compteur: AtomicU64::new(1),
                active,
                delai_reponse,
            }),
        }
    }

    /// Port d'écoute, si le pont est démarré.
    pub fn port(&self) -> Option<u16> {
        self.interne.serveur.lock().unwrap().as_ref().map(|s| s.port)
    }

    /// Démarre l'écoute et écrit le fichier de connexion `fichier`.
    /// Sans effet (rend le port courant) si le pont tourne déjà.
    pub async fn demarrer(&self, fichier: PathBuf) -> io::Result<u16> {
        if let Some(p) = self.port() {
            return Ok(p);
        }
        let ecoute = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = ecoute.local_addr()?.port();
        let mut jeton = [0u8; 32];
        getrandom::fill(&mut jeton).map_err(|e| io::Error::other(e.to_string()))?;
        ecrire_fichier_connexion(&fichier, port, &jeton)?;

        let (arret, arret_rx) = watch::channel(false);
        {
            let mut s = self.interne.serveur.lock().unwrap();
            if let Some(existant) = s.as_ref() {
                // Démarrage concurrent : l'autre a gagné, on rend sa place.
                let _ = std::fs::remove_file(&fichier);
                return Ok(existant.port);
            }
            *s = Some(Serveur { arret, fichier: fichier.clone(), port });
        }
        let interne = self.interne.clone();
        tokio::spawn(boucle_ecoute(ecoute, port, jeton, interne, arret_rx));
        Ok(port)
    }

    /// Arrête l'écoute, ferme les connexions, supprime le fichier de connexion
    /// et rend une erreur à toutes les requêtes en attente.
    pub fn arreter(&self) {
        let serveur = self.interne.serveur.lock().unwrap().take();
        if let Some(s) = serveur {
            let _ = s.arret.send(true);
            let _ = std::fs::remove_file(&s.fichier);
        }
        let attente: Vec<_> = self.interne.attente.lock().unwrap().drain().collect();
        for (_, tx) in attente {
            let _ = tx.send(erreur("DESACTIVE", "Le connecteur IA vient d'être désactivé dans Clio."));
        }
    }

    /// Branche le relais vers la webview. Un nouvel appel remplace l'ancien
    /// (rechargement de la page).
    pub fn attacher(&self, relais: Relais) {
        *self.interne.relais.lock().unwrap() = Some(relais);
    }

    /// Débranche le relais.
    pub fn detacher(&self) {
        *self.interne.relais.lock().unwrap() = None;
    }

    /// Réponse de la webview à la requête `id`. Une réponse tardive ou inconnue est ignorée.
    pub fn repondre(&self, id: &str, reponse: Value) -> bool {
        match self.interne.attente.lock().unwrap().remove(id) {
            Some(tx) => tx.send(reponse).is_ok(),
            None => false,
        }
    }
}

impl Drop for Interne {
    fn drop(&mut self) {
        if let Some(s) = self.serveur.get_mut().ok().and_then(|s| s.take()) {
            let _ = std::fs::remove_file(&s.fichier);
        }
    }
}

/* ───────────────────────── Fichier de connexion ───────────────────────── */

fn ecrire_fichier_connexion(fichier: &Path, port: u16, jeton: &[u8]) -> io::Result<()> {
    if let Some(dossier) = fichier.parent() {
        std::fs::create_dir_all(dossier)?;
    }
    let demarrage = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let contenu = serde_json::to_vec_pretty(&json!({
        "protocole": PROTOCOLE,
        "port": port,
        "pid": std::process::id(),
        "demarrage": demarrage,
        "jeton": hex::encode(jeton),
    }))?;
    // Écriture dans un fichier temporaire créé directement avec les bons
    // droits, puis renommage : le jeton n'est jamais lisible par un autre compte.
    let tmp = fichier.with_extension("json.tmp");
    let _ = std::fs::remove_file(&tmp);
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        // Windows : le dossier de données (%APPDATA%) n'est accessible qu'au
        // compte, au système et aux administrateurs ; le fichier en hérite.
        let mut f = opts.open(&tmp)?;
        f.write_all(&contenu)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, fichier)
}

/* ───────────────────────── Écoute et connexions ───────────────────────── */

async fn boucle_ecoute(
    ecoute: TcpListener,
    port: u16,
    jeton: [u8; 32],
    interne: Arc<Interne>,
    mut arret: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            r = ecoute.accept() => {
                if let Ok((flux, _)) = r {
                    let _ = flux.set_nodelay(true);
                    tokio::spawn(connexion(flux, port, jeton, interne.clone(), arret.clone()));
                }
            }
            _ = arret.changed() => break,
        }
    }
}

fn config_ws() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(TAILLE_MAX))
        .max_frame_size(Some(TAILLE_MAX))
}

fn refus(code: StatusCode) -> ErrorResponse {
    let mut r = ErrorResponse::new(None);
    *r.status_mut() = code;
    r
}

async fn connexion(
    flux: TcpStream,
    port: u16,
    jeton: [u8; 32],
    interne: Arc<Interne>,
    mut arret: watch::Receiver<bool>,
) {
    let hote_attendu = format!("127.0.0.1:{port}");
    let controle = move |req: &Request, rep: Response| -> Result<Response, ErrorResponse> {
        // Une page web envoie toujours Origin : c'est la parade au détournement
        // de WebSocket entre sites. Host strict : parade au DNS rebinding.
        if req.headers().contains_key("origin") {
            return Err(refus(StatusCode::FORBIDDEN));
        }
        let hote = req.headers().get("host").and_then(|h| h.to_str().ok());
        if hote != Some(hote_attendu.as_str()) {
            return Err(refus(StatusCode::FORBIDDEN));
        }
        Ok(rep)
    };
    let ws = match tokio::time::timeout(
        DELAI_AUTH,
        tokio_tungstenite::accept_hdr_async_with_config(flux, controle, Some(config_ws())),
    )
    .await
    {
        Ok(Ok(ws)) => ws,
        _ => return,
    };
    let mut ws = ws;
    if !matches!(tokio::time::timeout(DELAI_AUTH, authentifier(&mut ws, &jeton)).await, Ok(true)) {
        let _ = ws.close(None).await;
        return;
    }

    // Authentifiée : elle devient la connexion active et évince la précédente.
    let numero = interne.compteur.fetch_add(1, Ordering::SeqCst);
    interne.active.send_replace(numero);
    let mut active = interne.active.subscribe();

    let (mut ecriture, mut lecture) = ws.split();
    let (sortie_tx, mut sortie_rx) = mpsc::channel::<Message>(64);
    let ecrivain = tokio::spawn(async move {
        while let Some(m) = sortie_rx.recv().await {
            if ecriture.send(m).await.is_err() {
                break;
            }
        }
        let _ = ecriture.close().await;
    });

    let mut ping = tokio::time::interval(INTERVALLE_PING);
    ping.tick().await;
    let mut seau = Seau::new(DEBIT_PAR_MINUTE);

    loop {
        tokio::select! {
            m = lecture.next() => {
                let texte = match m {
                    Some(Ok(Message::Text(t))) => t,
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break, // fermeture, binaire, erreur, trame trop grande
                };
                if !seau.prendre() {
                    let id = id_de(texte.as_str());
                    let _ = sortie_tx.send(texte_json(&json!({ "id": id,
                        "reponse": erreur("TROP_DE_REQUETES", "Trop de requêtes : patientez quelques secondes.") }))).await;
                    continue;
                }
                let interne = interne.clone();
                let sortie = sortie_tx.clone();
                tokio::spawn(async move {
                    let r = traiter(texte.as_str(), &interne).await;
                    let _ = sortie.send(texte_json(&r)).await;
                });
            }
            _ = ping.tick() => {
                if sortie_tx.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
            r = active.changed() => {
                if r.is_err() || *active.borrow() != numero { break; }
            }
            _ = arret.changed() => break,
        }
    }
    drop(sortie_tx);
    let _ = ecrivain.await;
}

fn texte_json(v: &Value) -> Message {
    Message::text(v.to_string())
}

fn id_de(texte: &str) -> Value {
    serde_json::from_str::<Value>(texte)
        .ok()
        .and_then(|v| v.get("id").cloned())
        .filter(|v| v.as_str().is_some_and(|s| s.len() <= LONGUEUR_ID_MAX))
        .unwrap_or(Value::Null)
}

/* ───────────────────────── Authentification ───────────────────────── */

fn preuve(jeton: &[u8], role: &str, nonce_client: &str, nonce_serveur: &str) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(jeton).expect("toute longueur de clé convient");
    mac.update(format!("clio-pont|{PROTOCOLE}|{role}|{nonce_client}|{nonce_serveur}").as_bytes());
    mac.finalize().into_bytes().to_vec()
}

fn verifier(jeton: &[u8], role: &str, nc: &str, ns: &str, preuve_hex: &str) -> bool {
    let Ok(recue) = hex::decode(preuve_hex) else { return false };
    let mut mac = HmacSha256::new_from_slice(jeton).expect("toute longueur de clé convient");
    mac.update(format!("clio-pont|{PROTOCOLE}|{role}|{nc}|{ns}").as_bytes());
    mac.verify_slice(&recue).is_ok() // comparaison en temps constant
}

fn nonce_valide(n: &str) -> bool {
    n.len() == LONGUEUR_NONCE * 2 && n.bytes().all(|c| c.is_ascii_hexdigit())
}

async fn lire_json(ws: &mut WebSocketStream<TcpStream>) -> Option<Value> {
    match ws.next().await? {
        Ok(Message::Text(t)) => serde_json::from_str(t.as_str()).ok(),
        _ => None,
    }
}

/// 1. client → `{type:"bonjour", protocole, nonce}`
/// 2. Clio → `{type:"defi", nonce, preuve}` (preuve du serveur)
/// 3. client → `{type:"auth", preuve}` (preuve du client)
/// 4. Clio → `{type:"pret"}`
async fn authentifier(ws: &mut WebSocketStream<TcpStream>, jeton: &[u8]) -> bool {
    let Some(b) = lire_json(ws).await else { return false };
    if b["type"] != "bonjour" || b["protocole"] != PROTOCOLE {
        return false;
    }
    let Some(nc) = b["nonce"].as_str().filter(|n| nonce_valide(n)).map(str::to_owned) else {
        return false;
    };
    let mut octets = [0u8; LONGUEUR_NONCE];
    if getrandom::fill(&mut octets).is_err() {
        return false;
    }
    let ns = hex::encode(octets);
    let ps = hex::encode(preuve(jeton, "serveur", &nc, &ns));
    if ws.send(texte_json(&json!({ "type": "defi", "nonce": ns, "preuve": ps }))).await.is_err() {
        return false;
    }
    let Some(a) = lire_json(ws).await else { return false };
    if a["type"] != "auth" {
        return false;
    }
    let Some(pc) = a["preuve"].as_str() else { return false };
    if !verifier(jeton, "client", &nc, &ns, pc) {
        return false;
    }
    ws.send(texte_json(&json!({ "type": "pret" }))).await.is_ok()
}

/// Calcul de la preuve côté client — exposé pour les tests et les clients Rust.
pub fn preuve_client(jeton: &[u8], nonce_client: &str, nonce_serveur: &str) -> String {
    hex::encode(preuve(jeton, "client", nonce_client, nonce_serveur))
}

/// Vérification de la preuve du serveur côté client.
pub fn verifier_serveur(jeton: &[u8], nonce_client: &str, nonce_serveur: &str, preuve_hex: &str) -> bool {
    verifier(jeton, "serveur", nonce_client, nonce_serveur, preuve_hex)
}

/* ───────────────────────── Requêtes ───────────────────────── */

/// Requête client : `{id, outil, params}` → réponse `{id, reponse}`.
async fn traiter(texte: &str, interne: &Interne) -> Value {
    let v: Value = match serde_json::from_str(texte) {
        Ok(v) => v,
        Err(_) => return json!({ "id": null, "reponse": erreur("INVALIDE", "Message illisible.") }),
    };
    let id = id_de(texte);
    let Some(outil) = v["outil"].as_str().filter(|o| !o.is_empty() && o.len() <= LONGUEUR_ID_MAX) else {
        return json!({ "id": id, "reponse": erreur("INVALIDE", "Champ « outil » manquant.") });
    };
    let params = match &v["params"] {
        Value::Null => json!({}),
        p @ Value::Object(_) => p.clone(),
        _ => return json!({ "id": id, "reponse": erreur("INVALIDE", "« params » doit être un objet.") }),
    };
    json!({ "id": id, "reponse": relayer(interne, outil, params).await })
}

async fn relayer(interne: &Interne, outil: &str, params: Value) -> Value {
    // Identifiant interne : celui du client n'est pas garanti unique.
    let interne_id = format!("r{}", interne.compteur.fetch_add(1, Ordering::SeqCst));
    let (tx, rx) = oneshot::channel();
    interne.attente.lock().unwrap().insert(interne_id.clone(), tx);
    let transmis = {
        let relais = interne.relais.lock().unwrap();
        match relais.as_ref() {
            Some(f) => f(json!({ "id": interne_id, "outil": outil, "params": params })),
            None => false,
        }
    };
    if !transmis {
        interne.attente.lock().unwrap().remove(&interne_id);
        return erreur("CLIO_PAS_PRET", "Clio démarre ou recharge sa page : réessayez dans un instant.");
    }
    match tokio::time::timeout(interne.delai_reponse, rx).await {
        Ok(Ok(r)) => r,
        _ => {
            interne.attente.lock().unwrap().remove(&interne_id);
            erreur("DELAI", "Clio n'a pas répondu à temps.")
        }
    }
}

/// Seau à jetons : `par_minute` requêtes par minute, rafale de même taille.
struct Seau {
    jetons: f64,
    capacite: f64,
    par_seconde: f64,
    dernier: Instant,
}

impl Seau {
    fn new(par_minute: f64) -> Self {
        Seau { jetons: par_minute, capacite: par_minute, par_seconde: par_minute / 60.0, dernier: Instant::now() }
    }
    fn prendre(&mut self) -> bool {
        let maintenant = Instant::now();
        self.jetons = (self.jetons + maintenant.duration_since(self.dernier).as_secs_f64() * self.par_seconde)
            .min(self.capacite);
        self.dernier = maintenant;
        if self.jetons >= 1.0 {
            self.jetons -= 1.0;
            true
        } else {
            false
        }
    }
}
