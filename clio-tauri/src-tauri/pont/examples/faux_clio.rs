//! Faux Clio pour les tests de bout en bout de clio-mcp : le vrai pont, et une
//! « webview » qui répond en écho. Usage : faux_clio <chemin du fichier de connexion>
use std::time::Duration;

use clio_pont::Pont;
use serde_json::json;

#[tokio::main]
async fn main() {
    let fichier = std::env::args().nth(1).expect("chemin du fichier de connexion");
    let pont = Pont::new(Duration::from_secs(5));
    let p = pont.clone();
    pont.attacher(Box::new(move |req| {
        let p = p.clone();
        tokio::spawn(async move {
            let id = req["id"].as_str().unwrap_or_default().to_owned();
            let rep = if req["outil"] == "clio_lire_bloc" && req["params"]["blockId"] == "absent" {
                json!({ "ok": false, "code": "INTROUVABLE", "message": "Aucun bloc « absent »." })
            } else {
                json!({ "ok": true, "outil": req["outil"], "params": req["params"] })
            };
            p.repondre(&id, rep);
        });
        true
    }));
    pont.demarrer(fichier.into()).await.expect("démarrage du pont");
    println!("pret");
    tokio::signal::ctrl_c().await.ok();
    pont.arreter();
}
