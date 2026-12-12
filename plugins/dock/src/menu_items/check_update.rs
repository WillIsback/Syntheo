use super::DockMenuItem;

pub struct DockCheckUpdate;

impl DockMenuItem for DockCheckUpdate {
    const SEPARATOR_BEFORE: bool = true;

    // Comme « Rechercher des mises à jour… » de la zone de notification :
    // l'application ouvre Paramètres › Profil et lance la vérification.
    fn enabled(_app: &tauri::AppHandle<tauri::Wry>) -> bool {
        true
    }

    fn title(_app: &tauri::AppHandle<tauri::Wry>) -> String {
        "Check for Updates...".to_string()
    }

    fn handle(app: &tauri::AppHandle<tauri::Wry>) {
        tauri_plugin_tray::SyntheoMenuItem::TrayCheckUpdates.handle(app);
    }
}
