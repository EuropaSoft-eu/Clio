fn main() {
    // Clé du client Google « Clio Bureau » : fichier local, jamais versionné.
    // Sans lui, Clio se compile et fonctionne, sans l'espace en ligne.
    let cle = "secrets/google-bureau.txt";
    println!("cargo:rerun-if-changed={cle}");
    // Une clé intégrée peut être extraite du programme : les versions publiques s'en passent.
    println!("cargo:rerun-if-env-changed=CLIO_SANS_CLE");
    if let Ok(secret) = std::fs::read_to_string(cle) {
        if !secret.trim().is_empty() && std::env::var_os("CLIO_SANS_CLE").is_none() {
            println!("cargo:rustc-env=CLIO_GOOGLE_SECRET={}", secret.trim());
        }
    }
    tauri_build::build()
}
