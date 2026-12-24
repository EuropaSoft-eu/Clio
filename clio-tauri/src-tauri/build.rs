fn main() {
    // Clé du client Google « Clio Bureau » : fichier local, jamais versionné.
    // Sans lui, Clio se compile et fonctionne, sans l'espace en ligne.
    let cle = "secrets/google-bureau.txt";
    println!("cargo:rerun-if-changed={cle}");
    if let Ok(secret) = std::fs::read_to_string(cle) {
        if !secret.trim().is_empty() {
            println!("cargo:rustc-env=CLIO_GOOGLE_SECRET={}", secret.trim());
        }
    }
    tauri_build::build()
}
