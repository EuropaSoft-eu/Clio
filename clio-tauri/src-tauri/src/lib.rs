#[cfg(desktop)]
mod google;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());

    #[cfg(desktop)]
    let app = app
        .manage(google::Retour::default())
        .invoke_handler(tauri::generate_handler![
            google::google_secret,
            google::google_ecouter,
            google::google_attendre,
            google::jeton_lire,
            google::jeton_ecrire,
            google::jeton_effacer
        ]);

    app.run(tauri::generate_context!())
        .expect("error while running tauri application");
}
