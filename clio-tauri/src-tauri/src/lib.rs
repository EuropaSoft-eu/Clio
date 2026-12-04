#[cfg(desktop)]
mod ia;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Bureau : une seule instance de Clio (deux instances réécriraient la même
    // base de livres et se disputeraient le connecteur IA). Ce greffon doit
    // être enregistré en premier.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(fenetre) = app.get_webview_window("main") {
                let _ = fenetre.unminimize();
                let _ = fenetre.set_focus();
            }
        }))
        .manage(ia::pont())
        .invoke_handler(tauri::generate_handler![
            ia::ia_disponible,
            ia::ia_activer,
            ia::ia_desactiver,
            ia::ia_attacher,
            ia::ia_reponse
        ]);

    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app, _event| {
        // À la fermeture : plus d'écoute, fichier de connexion supprimé.
        #[cfg(desktop)]
        if let tauri::RunEvent::Exit = _event {
            use tauri::Manager;
            _app.state::<clio_pont::Pont>().arreter();
        }
    });
}
