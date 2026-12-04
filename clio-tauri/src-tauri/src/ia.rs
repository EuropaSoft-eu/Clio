//! Commandes Tauri du connecteur IA (bureau uniquement).
//!
//! La webview pilote le pont : elle l'active ou le désactive selon le réglage
//! de l'auteur, s'y attache par un `Channel` une fois ses livres chargés, et
//! renvoie chaque réponse par `ia_reponse`. Toute la sécurité réseau est dans
//! le crate `clio-pont`.

use std::time::Duration;

use clio_pont::Pont;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

/// Temps laissé à la webview pour répondre à une requête.
const DELAI_REPONSE: Duration = Duration::from_secs(10);
const FICHIER: &str = "ia-pont.json";

pub fn pont() -> Pont {
    Pont::new(DELAI_REPONSE)
}

/// Présente sur bureau seulement : sur mobile, l'appel échoue et la webview
/// en conclut que le connecteur n'existe pas.
#[tauri::command]
pub fn ia_disponible() -> bool {
    true
}

/// Démarre l'écoute (sans effet si elle tourne déjà). Rend le port.
#[tauri::command]
pub async fn ia_activer(app: AppHandle, pont: State<'_, Pont>) -> Result<u16, String> {
    let dossier = app.path().app_data_dir().map_err(|e| e.to_string())?;
    pont.demarrer(dossier.join(FICHIER)).await.map_err(|e| e.to_string())
}

/// Arrête l'écoute : plus aucun port ouvert, fichier de connexion supprimé.
#[tauri::command]
pub fn ia_desactiver(pont: State<'_, Pont>) {
    pont.arreter();
}

/// La webview est prête (livres chargés) : les requêtes lui sont désormais
/// transmises par ce canal.
#[tauri::command]
pub fn ia_attacher(pont: State<'_, Pont>, canal: Channel<Value>) {
    pont.attacher(Box::new(move |requete| canal.send(requete).is_ok()));
}

#[tauri::command]
pub fn ia_reponse(pont: State<'_, Pont>, id: String, reponse: Value) -> bool {
    pont.repondre(&id, reponse)
}
