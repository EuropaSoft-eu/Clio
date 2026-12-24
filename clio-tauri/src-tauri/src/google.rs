//! Connexion Google sur ordinateur : retour du navigateur sur un port local,
//! et jeton de longue durée gardé dans le trousseau du système.
//! Le reste du dialogue avec Google vit dans src/index.html, commun au web.

use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

const ATTENTE: Duration = Duration::from_secs(300);
const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Clio</title>\
<body style='font:20px Georgia,serif;text-align:center;margin-top:20vh'>\
<p>Vous pouvez fermer cette page et revenir dans Clio.";

/// Le port ouvert, et le numéro de la tentative en cours : une nouvelle
/// tentative met fin à la précédente (navigateur fermé sans se connecter).
#[derive(Default)]
pub struct Retour(Mutex<(u32, Option<TcpListener>)>);

/// Clé du client « Clio Bureau », lue à la compilation par build.rs. Google la
/// réclame même avec PKCE ; dans une application installée, elle n'est pas
/// tenue pour confidentielle.
#[tauri::command]
pub fn google_secret() -> Option<&'static str> {
    option_env!("CLIO_GOOGLE_SECRET")
}

#[tauri::command]
pub fn google_ecouter(retour: State<Retour>) -> Result<u16, String> {
    let ecoute = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| e.to_string())?;
    ecoute.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = ecoute.local_addr().map_err(|e| e.to_string())?.port();
    let mut r = retour.0.lock().map_err(|e| e.to_string())?;
    *r = (r.0.wrapping_add(1), Some(ecoute));
    Ok(port)
}

/// Rend les paramètres de l'adresse de retour (« code=…&state=… »).
#[tauri::command]
pub async fn google_attendre(etat: String, retour: State<'_, Retour>) -> Result<String, String> {
    let (tentative, ecoute) = {
        let mut r = retour.0.lock().map_err(|e| e.to_string())?;
        (r.0, r.1.take().ok_or("Aucune connexion en cours.")?)
    };
    let fin = Instant::now() + ATTENTE;
    while Instant::now() < fin {
        if retour.0.lock().map_err(|e| e.to_string())?.0 != tentative {
            return Err("Connexion à Google annulée.".into());
        }
        let etat = etat.clone();
        match ecoute.accept() {
            Ok((flux, _)) => {
                let lu = tauri::async_runtime::spawn_blocking(move || repondre(flux, &etat)).await;
                if let Ok(Some(params)) = lu {
                    return Ok(params);
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(100))).await;
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("La connexion à Google n'a pas été terminée à temps.".into())
}

/// Répond au navigateur. Tout ce qui ne porte pas l'état attendu (favicon,
/// autre programme de la machine) reçoit un 404 et n'interrompt pas l'attente.
fn repondre(mut flux: TcpStream, etat: &str) -> Option<String> {
    flux.set_nonblocking(false).ok()?;
    flux.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut recu = Vec::new();
    let mut bloc = [0u8; 2048];
    while !recu.windows(4).any(|f| f == b"\r\n\r\n") && recu.len() < 32 * 1024 {
        match flux.read(&mut bloc) {
            Ok(n) if n > 0 => recu.extend_from_slice(&bloc[..n]),
            _ => break,
        }
    }
    let params = parametres(&String::from_utf8_lossy(&recu), etat);
    let (statut, page) = if params.is_some() { ("200 OK", PAGE) } else { ("404 Not Found", "") };
    let _ = write!(
        flux,
        "HTTP/1.1 {statut}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    params
}

fn parametres(requete: &str, etat: &str) -> Option<String> {
    let params = requete.strip_prefix("GET /?")?.split_whitespace().next()?;
    let attendu = format!("state={etat}");
    params.split('&').any(|p| p == attendu).then(|| params.to_string())
}

fn trousseau() -> Result<keyring::Entry, String> {
    keyring::Entry::new("eu.europasoft.clio", "google-drive").map_err(|e| e.to_string())
}

// async : hors du fil principal, le trousseau pouvant afficher une demande.
#[tauri::command(async)]
pub fn jeton_lire() -> Result<Option<String>, String> {
    match trousseau()?.get_password() {
        Ok(j) => Ok(Some(j)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
pub fn jeton_ecrire(jeton: String) -> Result<(), String> {
    trousseau()?.set_password(&jeton).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn jeton_effacer() -> Result<(), String> {
    match trousseau()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seul_l_etat_attendu_est_accepte() {
        let bon = "GET /?state=abc&code=4%2Fx HTTP/1.1\r\n";
        assert_eq!(parametres(bon, "abc").as_deref(), Some("state=abc&code=4%2Fx"));
        assert_eq!(parametres(bon, "ab"), None);
        assert_eq!(parametres("GET /favicon.ico HTTP/1.1\r\n", "abc"), None);
        assert_eq!(parametres("", "abc"), None);
    }

    #[test]
    fn le_navigateur_recoit_la_page_de_fin() {
        let ecoute = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = ecoute.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            c.write_all(b"GET /?state=e&code=c HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut r = String::new();
            c.read_to_string(&mut r).unwrap();
            r
        });
        assert_eq!(repondre(ecoute.accept().unwrap().0, "e").as_deref(), Some("state=e&code=c"));
        assert!(client.join().unwrap().contains("revenir dans Clio"));
    }
}
