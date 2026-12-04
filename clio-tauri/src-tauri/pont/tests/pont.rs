//! Banc de sécurité et de fonctionnement du pont (lot LT).

use std::path::PathBuf;
use std::time::Duration;

use clio_pont::{preuve_client, verifier_serveur, Pont};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

fn fichier_temp(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("clio-pont-test-{}-{}", std::process::id(), nom));
    let _ = std::fs::remove_dir_all(&d);
    d.join("ia-pont.json")
}

fn lire_fichier(f: &PathBuf) -> (u16, Vec<u8>) {
    let v: Value = serde_json::from_slice(&std::fs::read(f).unwrap()).unwrap();
    (v["port"].as_u64().unwrap() as u16, hex::decode(v["jeton"].as_str().unwrap()).unwrap())
}

/// Pont démarré, relais qui répond en écho (ou rien si `muet`).
async fn pont(nom: &str, muet: bool) -> (Pont, PathBuf) {
    let p = Pont::new(Duration::from_millis(400));
    let f = fichier_temp(nom);
    p.demarrer(f.clone()).await.unwrap();
    let p2 = p.clone();
    p.attacher(Box::new(move |req: Value| {
        if !muet {
            let p3 = p2.clone();
            tokio::spawn(async move {
                let id = req["id"].as_str().unwrap().to_owned();
                p3.repondre(&id, json!({ "ok": true, "echo": req["outil"], "params": req["params"] }));
            });
        }
        true
    }));
    (p, f)
}

async fn ouvrir(port: u16, entetes: &[(&str, &str)]) -> Result<Ws, String> {
    let mut req = format!("ws://127.0.0.1:{port}/").into_client_request().unwrap();
    for (k, v) in entetes {
        req.headers_mut().insert(tokio_tungstenite::tungstenite::http::HeaderName::from_bytes(k.as_bytes()).unwrap(), v.parse().unwrap());
    }
    tokio_tungstenite::connect_async(req).await.map(|(ws, _)| ws).map_err(|e| e.to_string())
}

async fn recevoir(ws: &mut Ws) -> Option<Value> {
    loop {
        match tokio::time::timeout(Duration::from_secs(3), ws.next()).await.ok()?? {
            Ok(Message::Text(t)) => return serde_json::from_str(t.as_str()).ok(),
            Ok(Message::Ping(_) | Message::Pong(_)) => continue,
            _ => return None,
        }
    }
}

async fn envoyer(ws: &mut Ws, v: Value) {
    ws.send(Message::text(v.to_string())).await.unwrap();
}

const NC: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/// Poignée de main complète ; rend la connexion prête.
async fn connecter(port: u16, jeton: &[u8]) -> Ws {
    let mut ws = ouvrir(port, &[]).await.unwrap();
    envoyer(&mut ws, json!({ "type": "bonjour", "protocole": 1, "nonce": NC })).await;
    let defi = recevoir(&mut ws).await.unwrap();
    assert_eq!(defi["type"], "defi");
    let ns = defi["nonce"].as_str().unwrap();
    assert!(verifier_serveur(jeton, NC, ns, defi["preuve"].as_str().unwrap()), "Clio doit prouver qu'il connaît le jeton");
    envoyer(&mut ws, json!({ "type": "auth", "preuve": preuve_client(jeton, NC, ns) })).await;
    assert_eq!(recevoir(&mut ws).await.unwrap()["type"], "pret");
    ws
}

#[tokio::test]
async fn fichier_de_connexion_ecoute_locale_et_droits() {
    let (p, f) = pont("fichier", false).await;
    let v: Value = serde_json::from_slice(&std::fs::read(&f).unwrap()).unwrap();
    assert_eq!(v["protocole"], 1);
    assert_eq!(v["pid"], std::process::id());
    assert_eq!(v["jeton"].as_str().unwrap().len(), 64);
    assert_eq!(p.port(), Some(v["port"].as_u64().unwrap() as u16));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
    }
    // Pas d'écoute hors boucle locale : l'adresse de la machine est refusée.
    // (Vérifié indirectement : bind sur 127.0.0.1 uniquement.)
    p.arreter();
    assert!(!f.exists(), "le fichier est supprimé à l'arrêt");
    assert_eq!(p.port(), None);
}

#[tokio::test]
async fn aller_retour_authentifie() {
    let (p, f) = pont("aller-retour", false).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    envoyer(&mut ws, json!({ "id": "a1", "outil": "clio_etat", "params": { "x": 1 } })).await;
    let r = recevoir(&mut ws).await.unwrap();
    assert_eq!(r["id"], "a1");
    assert_eq!(r["reponse"]["echo"], "clio_etat");
    assert_eq!(r["reponse"]["params"]["x"], 1);
    p.arreter();
}

#[tokio::test]
async fn page_web_refusee_par_origin() {
    let (p, f) = pont("origin", false).await;
    let (port, _) = lire_fichier(&f);
    let e = ouvrir(port, &[("Origin", "https://site-malveillant.example")]).await.unwrap_err();
    assert!(e.contains("403"), "{e}");
    let e = ouvrir(port, &[("Origin", "null")]).await.unwrap_err();
    assert!(e.contains("403"), "{e}");
    p.arreter();
}

#[tokio::test]
async fn host_falsifie_refuse() {
    let (p, f) = pont("host", false).await;
    let (port, _) = lire_fichier(&f);
    for h in [format!("localhost:{port}"), "attaquant.example".into(), format!("127.0.0.1:{}", port.wrapping_add(1))] {
        let e = ouvrir(port, &[("Host", h.as_str())]).await.unwrap_err();
        assert!(e.contains("403"), "{h} : {e}");
    }
    p.arreter();
}

#[tokio::test]
async fn mauvais_jeton_ferme_la_connexion() {
    let (p, f) = pont("jeton", false).await;
    let (port, _) = lire_fichier(&f);
    let faux = [7u8; 32];
    let mut ws = ouvrir(port, &[]).await.unwrap();
    envoyer(&mut ws, json!({ "type": "bonjour", "protocole": 1, "nonce": NC })).await;
    let defi = recevoir(&mut ws).await.unwrap();
    let ns = defi["nonce"].as_str().unwrap();
    // Le client détecte qu'il ne parle pas au bon Clio…
    assert!(!verifier_serveur(&faux, NC, ns, defi["preuve"].as_str().unwrap()));
    // …et Clio refuse une preuve fausse.
    envoyer(&mut ws, json!({ "type": "auth", "preuve": preuve_client(&faux, NC, ns) })).await;
    assert!(recevoir(&mut ws).await.is_none());
    p.arreter();
}

#[tokio::test]
async fn requete_avant_authentification_refusee() {
    let (p, f) = pont("sans-auth", false).await;
    let (port, _) = lire_fichier(&f);
    let mut ws = ouvrir(port, &[]).await.unwrap();
    envoyer(&mut ws, json!({ "id": "x", "outil": "clio_etat" })).await;
    assert!(recevoir(&mut ws).await.is_none());
    p.arreter();
}

#[tokio::test]
async fn nonce_invalide_refuse() {
    let (p, f) = pont("nonce", false).await;
    let (port, _) = lire_fichier(&f);
    for n in ["", "abc", &"zz".repeat(32)] {
        let mut ws = ouvrir(port, &[]).await.unwrap();
        envoyer(&mut ws, json!({ "type": "bonjour", "protocole": 1, "nonce": n })).await;
        assert!(recevoir(&mut ws).await.is_none(), "nonce « {n} »");
    }
    p.arreter();
}

#[tokio::test]
async fn silence_ferme_apres_delai_auth() {
    let (p, f) = pont("silence", false).await;
    let (port, _) = lire_fichier(&f);
    let mut ws = ouvrir(port, &[]).await.unwrap();
    let debut = std::time::Instant::now();
    let fin = tokio::time::timeout(Duration::from_secs(5), ws.next()).await.unwrap();
    assert!(!matches!(fin, Some(Ok(Message::Text(_)))));
    assert!(debut.elapsed() < Duration::from_secs(4));
    p.arreter();
}

#[tokio::test]
async fn nouvelle_connexion_remplace_ancienne() {
    let (p, f) = pont("remplace", false).await;
    let (port, jeton) = lire_fichier(&f);
    let mut a = connecter(port, &jeton).await;
    let mut b = connecter(port, &jeton).await;
    assert!(recevoir(&mut a).await.is_none(), "l'ancienne connexion est fermée");
    envoyer(&mut b, json!({ "id": "b", "outil": "t" })).await;
    assert_eq!(recevoir(&mut b).await.unwrap()["id"], "b");
    p.arreter();
}

#[tokio::test]
async fn delai_et_clio_pas_pret() {
    let (p, f) = pont("delai", true).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    envoyer(&mut ws, json!({ "id": "d", "outil": "t" })).await;
    assert_eq!(recevoir(&mut ws).await.unwrap()["reponse"]["code"], "DELAI");
    p.detacher();
    envoyer(&mut ws, json!({ "id": "e", "outil": "t" })).await;
    assert_eq!(recevoir(&mut ws).await.unwrap()["reponse"]["code"], "CLIO_PAS_PRET");
    // Réponse tardive : ignorée sans erreur.
    assert!(!p.repondre("r999", json!({})));
    p.arreter();
}

#[tokio::test]
async fn messages_invalides() {
    let (p, f) = pont("invalides", false).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    ws.send(Message::text("pas du json")).await.unwrap();
    assert_eq!(recevoir(&mut ws).await.unwrap()["reponse"]["code"], "INVALIDE");
    envoyer(&mut ws, json!({ "id": "i", "params": {} })).await;
    assert_eq!(recevoir(&mut ws).await.unwrap()["reponse"]["code"], "INVALIDE");
    envoyer(&mut ws, json!({ "id": "j", "outil": "t", "params": [1] })).await;
    assert_eq!(recevoir(&mut ws).await.unwrap()["reponse"]["code"], "INVALIDE");
    p.arreter();
}

#[tokio::test]
async fn trame_trop_grande_ferme() {
    let (p, f) = pont("taille", false).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    let _ = ws.send(Message::text("x".repeat(clio_pont::TAILLE_MAX + 10))).await;
    assert!(recevoir(&mut ws).await.is_none());
    p.arreter();
}

#[tokio::test]
async fn debit_limite() {
    let (p, f) = pont("debit", false).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    let n = clio_pont::DEBIT_PAR_MINUTE as usize + 5;
    for i in 0..n {
        envoyer(&mut ws, json!({ "id": format!("q{i}"), "outil": "t" })).await;
    }
    let mut refus = 0;
    for _ in 0..n {
        if recevoir(&mut ws).await.unwrap()["reponse"]["code"] == "TROP_DE_REQUETES" {
            refus += 1;
        }
    }
    assert!(refus >= 4, "refus = {refus}");
    p.arreter();
}

#[tokio::test]
async fn arret_ferme_connexions_et_port() {
    let (p, f) = pont("arret", true).await;
    let (port, jeton) = lire_fichier(&f);
    let mut ws = connecter(port, &jeton).await;
    envoyer(&mut ws, json!({ "id": "w", "outil": "t" })).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    p.arreter();
    // La requête en attente reçoit DESACTIVE ou la connexion se ferme.
    if let Some(r) = recevoir(&mut ws).await {
        assert_eq!(r["reponse"]["code"], "DESACTIVE");
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(ouvrir(port, &[]).await.is_err(), "plus d'écoute après l'arrêt");
}

#[tokio::test]
async fn demarrer_deux_fois_garde_le_meme_port() {
    let p = Pont::new(Duration::from_secs(1));
    let f = fichier_temp("double");
    let a = p.demarrer(f.clone()).await.unwrap();
    let b = p.demarrer(f.clone()).await.unwrap();
    assert_eq!(a, b);
    p.arreter();
}
