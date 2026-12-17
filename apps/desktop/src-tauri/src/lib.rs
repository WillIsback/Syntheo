mod agent_skills;
mod agents;
mod appearance;
mod asset_protocol;
mod cli_status;
mod commands;
mod db;
mod deep_link_registration;
mod ext;
mod machine_policy_cli;
mod provision_api_key_cli;
mod search_index;
mod server_certificate;
mod startup;
mod store;
mod updater;

/// Exposée pour `tests/http_native_roots.rs` : une AC du poste n'est pas un
/// certificat refusé (issue 900).
pub use server_certificate::server_certificate_rejected;

use db::open_desktop_db;
use ext::*;
use store::*;

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Emitter, Manager};
use tauri_plugin_permissions::{Permission, PermissionsPluginExt};
use tauri_plugin_windows::AppWindow;

#[cfg(any(feature = "dev", feature = "devtools"))]
const STAGING_BUNDLE_ID: &str = "com.syntheo.staging";

const APP_EXIT_REQUESTED_EVENT: &str = "app-exit-requested";
static EXIT_FLUSH_COMPLETE: AtomicBool = AtomicBool::new(false);
static EXIT_FLUSH_REQUESTED: AtomicBool = AtomicBool::new(false);
const EXIT_FLUSH_FALLBACK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);
const EXIT_HARD_FALLBACK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(12);

fn mark_exit_flush_complete() {
    EXIT_FLUSH_COMPLETE.store(true, Ordering::SeqCst);
}

fn start_exit_hard_fallback() {
    std::thread::spawn(|| {
        std::thread::sleep(EXIT_HARD_FALLBACK_TIMEOUT);
        std::process::exit(0);
    });
}

fn should_allow_immediate_exit() -> bool {
    EXIT_FLUSH_COMPLETE.load(Ordering::SeqCst) || syntheo_intercept::should_force_quit()
}

fn create_audio_provider(
    _bundle_id: &str,
) -> std::sync::Arc<dyn syntheo_audio_actual::AudioProvider> {
    #[cfg(any(feature = "dev", feature = "devtools"))]
    {
        let bundle_id = _bundle_id;
        let selection: u32 = std::env::var("MOCK_AUDIO")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);

        let mock_audio_allowed = cfg!(feature = "dev") || bundle_id == STAGING_BUNDLE_ID;

        if mock_audio_allowed && selection > 0 {
            return std::sync::Arc::new(syntheo_audio_mock::MockAudio::new(selection));
        }
    }
    std::sync::Arc::new(syntheo_audio_actual::ActualAudio)
}

pub fn main() {
    // Appelé par l'installeur .msi en SYSTEM (issue 915) : rien d'autre ne
    // démarre, ni runtime, ni verrou, ni fenêtre.
    if let Some(code) = machine_policy_cli::run_if_requested() {
        std::process::exit(code);
    }

    let context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();

    // Lancé par le script de la DSI dans la session de l'utilisateur (issue
    // 919) : dépose la clé d'API du serveur imposé, puis sort, avant runtime,
    // verrous et fenêtre.
    if let Some(code) = provision_api_key_cli::run_if_requested(&identifier) {
        std::process::exit(code);
    }

    // Keep a process-wide Tokio runtime for Tauri plugins, but leave it before
    // Builder::build(). tauri-plugin-single-instance's Linux setup uses zbus's
    // blocking Connection::build, which starts a nested runtime and panics if
    // this thread is already inside #[tokio::main].
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");
    tauri::async_runtime::set(runtime.handle().clone());

    // The single-instance plugin only starts with the builder, which is too
    // late to keep a second launch from racing an in-flight startup migration.
    let launch_lock = match startup::acquire_launch_lock(&identifier) {
        startup::LaunchLockState::Acquired(lock) => Some(lock),
        startup::LaunchLockState::HeldByAnotherProcess => {
            startup::exit_for_already_running_instance()
        }
        startup::LaunchLockState::Unavailable(reason) => {
            eprintln!("starting without the launch lock: {reason}");
            None
        }
    };
    // Held until run() returns so Nightly and stable never share the open
    // database at the same time.
    let _channel_lock = match startup::acquire_channel_lock(&identifier) {
        startup::ChannelLockState::Acquired(lock) => lock,
        startup::ChannelLockState::PeerRunning { peer } => {
            startup::exit_for_running_peer_channel(&identifier, peer)
        }
        startup::ChannelLockState::Unavailable(reason) => {
            eprintln!("starting without the channel lock: {reason}");
            None
        }
    };

    let db = runtime.block_on(async {
        let startup_indicator = startup::SlowStartupIndicator::show_after_delay();
        startup::consolidate_custom_storage(&identifier);
        let db = match open_desktop_db(&identifier).await {
            Ok(db) => db,
            Err(error) => {
                startup_indicator.dismiss();
                exit_after_startup_failure(&identifier, &error)
            }
        };
        startup_indicator.dismiss();
        db
    });

    let audio: std::sync::Arc<dyn syntheo_audio_actual::AudioProvider> =
        create_audio_provider(&context.config().identifier);
    let mut builder = tauri_plugin_windows::extend_builder(tauri::Builder::default())
        .manage(audio)
        .manage(db.clone())
        // Remplace le protocole `asset` de Tauri : chemins réseau refusés avant
        // toute résolution (issue 677).
        .register_asynchronous_uri_scheme_protocol("asset", asset_protocol::handle);

    #[cfg(target_os = "macos")]
    {
        builder = builder.on_web_content_process_terminate(|webview| {
            tauri_plugin_db::close_webview_subscriptions(webview.app_handle(), webview.label());
            AppWindow::recover_terminated_webview(webview);
        });
    }

    // https://v2.tauri.app/plugin/deep-linking/#desktop
    // should always be the first plugin
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
                AppWindow::Main.request_webview_health_check(app, &window);
            }
        }));
    }

    builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_mesure::init())
        .plugin(tauri_plugin_opener2::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_tracing::init());

    builder = builder.plugin(tauri_plugin_db::init(db.clone()));

    builder = builder.plugin(tauri_plugin_contacts::init());

    builder = builder
        .plugin(tauri_plugin_icon::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_sidecar2::init())
        .plugin(tauri_plugin_permissions::init());

    builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_deeplink2::init())
        .plugin(tauri_plugin_fs_sync::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_export::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_local_api::init())
        .plugin(tauri_plugin_local_auth::init())
        .plugin(tauri_plugin_misc::init())
        .plugin(tauri_plugin_template::init())
        .plugin(tauri_plugin_session::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_detect::init())
        .plugin(tauri_plugin_dock::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_notify::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_store2::init());

    builder = builder
        .plugin(tauri_plugin_tray::init())
        .plugin(tauri_plugin_settings::init())
        .plugin(tauri_plugin_sfx::init())
        .plugin(tauri_plugin_shortcut::init())
        .plugin(tauri_plugin_dictation::init())
        .plugin(tauri_plugin_windows::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(tauri_plugin_windows::persisted_window_state_flags())
                .with_denylist(&["composer"])
                .build(),
        )
        .plugin(tauri_plugin_transcription::init_with(
            tauri_plugin_transcription::SpeechBuild {
                companion_files: Some(env!("SYNTHEO_SPEECH_FILES")),
                models_urls: option_env!("SYNTHEO_SPEECH_MODELS_URLS"),
            },
        ))
        .plugin(tauri_plugin_tantivy::init());

    // Mise à jour intégrée (issue 593) : absente des alphas `devtools`, qui
    // se verraient proposer la release (0.7.3-1 < 0.7.3).
    #[cfg(not(feature = "devtools"))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder = builder.manage(updater::UpdaterState::default());

    builder = builder.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        Some(vec!["--background"]),
    ));

    #[cfg(any(debug_assertions, feature = "devtools"))]
    {
        builder = builder.plugin(tauri_plugin_relay::init());
    }

    #[cfg(all(not(debug_assertions), not(feature = "devtools")))]
    {
        let plugin = tauri_plugin_prevent_default::Builder::new()
            .with_flags(prevent_default_flags())
            .build();
        builder = builder.plugin(plugin);
        builder = builder.plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("context-menu-guard")
                .js_init_script(CONTEXT_MENU_GUARD_SCRIPT)
                .build(),
        );
    }

    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(tauri_plugin_tray::build_app_menu);
    }

    let specta_builder = make_specta_builder::<tauri::Wry>();

    let app_result = builder
        .invoke_handler(specta_builder.invoke_handler())
        .on_window_event(tauri_plugin_windows::on_window_event)
        .setup(move |app| {
            let app_handle = app.handle().clone();
            // Dossier de l'application (journaux, stockage de la webview),
            // distinct du dossier de la base : réservé à l'utilisateur
            // (issue 653).
            {
                use tauri::Manager;
                for dir in [
                    app_handle.path().app_data_dir(),
                    app_handle.path().app_log_dir(),
                ]
                .into_iter()
                .flatten()
                {
                    startup::harden_data_dir_permissions(&dir);
                }
            }
            tauri_plugin_shortcut::initialize_global_shortcuts(&app_handle);

            specta_builder.mount_events(&app_handle);

            {
                use tauri_specta::Event;
                let stop_handle = app_handle.clone();
                tauri_plugin_windows::FloatingBarStop::listen(&app_handle, move |_| {
                    let Some(session_id) = tauri_plugin_windows::floating_bar_session_id() else {
                        return;
                    };
                    let app = stop_handle.clone();
                    tauri::async_runtime::spawn(async move {
                        // Give the main webview the first chance to stop so its
                        // post-stop work runs; this only stops if it didn't.
                        tokio::time::sleep(std::time::Duration::from_millis(1_500)).await;
                        if tauri_plugin_transcription::stop_capture_for_session(&app, &session_id)
                            .await
                            && tauri_plugin_windows::floating_bar_session_id().as_deref()
                                == Some(session_id.as_str())
                            && let Err(error) = tauri_plugin_windows::hide_floating_bar()
                        {
                            tracing::warn!(%error, "failed to hide floating bar after native stop");
                        }
                    });
                });
            }

            #[cfg(any(windows, target_os = "linux"))]
            {
                // https://v2.tauri.app/ko/plugin/deep-linking/#desktop-1
                // Registration shells out to update-desktop-database/xdg-mime on Linux,
                // which are missing on NixOS; failing setup here panics the app.
                // The .msi registers the scheme machine-wide instead (issue 947).
                use tauri_plugin_deep_link::DeepLinkExt;
                if deep_link_registration::registers_at_runtime(
                    tauri::utils::platform::bundle_type(),
                ) && let Err(error) = app.deep_link().register_all()
                {
                    tracing::warn!(%error, "failed to register deep link handlers");
                }
            }

            {
                use tauri_plugin_tray::TrayPluginExt;
                use tauri_plugin_windows::WindowsPluginExt;

                let appearance_settings =
                    appearance::load_app_appearance_settings::<tauri::Wry, _>(&app_handle);

                if let Err(error) = app_handle
                    .windows()
                    .set_show_app_in_dock(appearance_settings.show_app_in_dock)
                {
                    tracing::warn!(%error, "failed to apply dock visibility during startup");
                }

                if appearance_settings.show_tray_icon
                    && let Err(error) = app_handle.tray().create_tray_menu()
                {
                    tracing::warn!(%error, "failed to create tray menu during startup");
                }
            }

            {
                use tauri_plugin_tray::SyntheoMenuItem;
                app_handle.on_menu_event(|app, event| {
                    if let Ok(item) = SyntheoMenuItem::try_from(event.id().clone()) {
                        item.handle(app);
                    }
                });
            }

            {
                use tauri_plugin_settings::SettingsPluginExt;
                if let Ok(base) = app_handle.settings().vault_base()
                    && let Err(e) = agents::write_agents_file(base.as_std_path())
                {
                    tracing::error!("failed to write AGENTS.md: {}", e);
                }
            }

            search_index::spawn(app_handle, db.clone());

            Ok(())
        })
        .build(context);

    let app = match app_result {
        Ok(app) => app,
        Err(error) => exit_after_startup_failure(&identifier, &error),
    };

    // The single-instance plugin took over when the builder finished.
    drop(launch_lock);

    match get_onboarding_flag() {
        None => {}
        Some(false) => {
            if let Err(error) = app.set_onboarding_needed(false) {
                tracing::warn!(%error, "failed to persist onboarding state during startup");
            }
        }
        Some(true) => {
            use tauri_plugin_settings::SettingsPluginExt;
            use tauri_plugin_store2::Store2PluginExt;

            let _ = app.settings().reset();
            let _ = app.store2().reset();
            let _ = app.set_onboarding_needed(true);

            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let permissions = app_handle.permissions();
                let _ = permissions.reset(Permission::Microphone).await;
                let _ = permissions.reset(Permission::SystemAudio).await;
                let _ = permissions.reset(Permission::ScreenRecording).await;
                let _ = permissions.reset(Permission::Accessibility).await;
                let _ = permissions.reset(Permission::Reminders).await;
            });
        }
    }

    if let Err(error) = AppWindow::Main.show(app.handle()) {
        exit_after_startup_failure(&identifier, &error);
    }

    #[cfg(target_os = "macos")]
    syntheo_intercept::setup_force_quit_handler();

    #[allow(unused_variables)]
    app.run(move |app, event| match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            if let Err(error) = AppWindow::Main.show(app) {
                tracing::error!(%error, "failed to reopen main window");
            }
        }
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none() && tauri_plugin_windows::main_window_rebuilding() {
                api.prevent_exit();
                return;
            }
            if should_allow_immediate_exit() {
                return;
            }

            api.prevent_exit();
            let first_request = !EXIT_FLUSH_REQUESTED.swap(true, Ordering::SeqCst);
            if first_request {
                start_exit_hard_fallback();
            }
            if app.emit_to("main", APP_EXIT_REQUESTED_EVENT, ()).is_err() {
                mark_exit_flush_complete();
                app.exit(0);
            } else if first_request {
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(EXIT_FLUSH_FALLBACK_TIMEOUT).await;
                    if !EXIT_FLUSH_COMPLETE.swap(true, Ordering::SeqCst) {
                        tracing::warn!(
                            "forcing app exit after frontend flush acknowledgement timed out"
                        );
                        app_handle.exit(0);
                    }
                });
            }
        }
        tauri::RunEvent::Exit => {
            syntheo_host::kill_processes_by_matcher(syntheo_host::ProcessMatcher::Sidecar);
        }
        _ => {}
    });
    drop(runtime);
}

/// Raccourcis natifs de la webview bloqués en version publiée.
///
/// Tous les drapeaux du plugin restent actifs (F5, Ctrl+R, recherche, impression,
/// etc.), sauf deux :
/// - `FOCUS_MOVE`, qui annule `Maj+Tab` et empêche de revenir au champ précédent
///   au clavier (issue 395) ;
/// - `CONTEXT_MENU`, qui bloquerait le clic droit partout : c'est
///   `CONTEXT_MENU_GUARD_SCRIPT` qui le bloque, sauf dans les champs et
///   l'éditeur de notes (issue 376).
#[cfg(any(test, all(not(debug_assertions), not(feature = "devtools"))))]
fn prevent_default_flags() -> tauri_plugin_prevent_default::Flags {
    use tauri_plugin_prevent_default::Flags;

    Flags::all().difference(Flags::FOCUS_MOVE | Flags::CONTEXT_MENU)
}

/// Annule le menu contextuel natif hors des éléments éditables (`input` texte,
/// `textarea`, `[contenteditable]`), injecté dans chaque webview avec le plugin.
#[cfg(any(test, all(not(debug_assertions), not(feature = "devtools"))))]
const CONTEXT_MENU_GUARD_SCRIPT: &str = include_str!("context_menu_guard.js");

fn startup_failure_message(error: &impl std::fmt::Display) -> String {
    format!("Syntheo failed to start: {error}")
}

fn exit_after_startup_failure(identifier: &str, error: &impl std::fmt::Display) -> ! {
    let message = tauri_plugin_tracing::redaction::redact_text(&startup_failure_message(error));
    eprintln!("{message}");
    tracing::error!(error.type = "desktop_startup_failed", "desktop startup failed");
    append_startup_failure_to_log(identifier, &message);

    #[cfg(target_os = "macos")]
    {
        // Startup can fail before the database is reachable, so the alert text
        // is fixed per failure class instead of embedding the error.
        let alert = if db::is_transient_lock_error(error) {
            "display alert \"Syntheo is not ready yet\" message \"Another Syntheo process is still using your data, possibly finishing an update. Your existing data was left unchanged. Please wait a moment and open Syntheo again.\" as critical buttons {\"OK\"} default button \"OK\""
        } else if db::is_newer_schema_error(error) {
            "display alert \"Syntheo needs an update\" message \"Your data was updated by a newer version of Syntheo, such as Syntheo Nightly, and this version cannot open it yet. Your existing data was left unchanged. Install the latest version of Syntheo, or keep using the newer app until this version catches up.\" as critical buttons {\"OK\"} default button \"OK\""
        } else {
            "display alert \"Syntheo could not start\" message \"Your existing data was left unchanged. Please restart the app. If the problem continues, contact support.\" as critical buttons {\"OK\"} default button \"OK\""
        };
        let _ = std::process::Command::new("/usr/bin/osascript")
            .args(["-e", alert])
            .spawn();
    }

    std::process::exit(1);
}

// Startup failures happen before the tracing plugin exists, so append directly
// to the same log file support already asks users for.
fn append_startup_failure_to_log(identifier: &str, message: &str) {
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;

        let Some(home) = dirs::home_dir() else {
            return;
        };
        let dir = home.join("Library/Logs").join(identifier);
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("app.log"))
        else {
            return;
        };
        let timestamp = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ");
        let _ = writeln!(file, "{timestamp} ERROR syntheo::startup: {message}");
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (identifier, message);
    }
}

fn get_onboarding_flag() -> Option<bool> {
    let parse_value = |v: &str| -> Option<bool> {
        match v {
            "1" | "true" => Some(true),
            "0" | "false" => Some(false),
            _ => {
                if let Ok(timestamp) = v.parse::<u64>() {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_millis() as u64;
                    let elapsed = now.saturating_sub(timestamp * 1000);
                    if elapsed < 2500 { Some(true) } else { None }
                } else {
                    None
                }
            }
        }
    };

    pico_args::Arguments::from_env()
        .opt_value_from_str::<_, String>("--onboarding")
        .ok()
        .flatten()
        .and_then(|v| parse_value(&v))
        .or_else(|| {
            std::env::var("ONBOARDING")
                .ok()
                .and_then(|v| parse_value(&v))
        })
}

fn make_specta_builder<R: tauri::Runtime>() -> tauri_specta::Builder<R> {
    tauri_specta::Builder::<R>::new()
        .commands(tauri_specta::collect_commands![
            commands::get_onboarding_needed::<tauri::Wry>,
            commands::set_onboarding_needed::<tauri::Wry>,
            commands::get_dismissed_toasts::<tauri::Wry>,
            commands::set_dismissed_toasts::<tauri::Wry>,
            commands::get_env::<tauri::Wry>,
            commands::show_devtool::<tauri::Wry>,
            commands::complete_app_exit::<tauri::Wry>,
            commands::get_tinybase_values::<tauri::Wry>,
            commands::get_pinned_tabs::<tauri::Wry>,
            commands::set_pinned_tabs::<tauri::Wry>,
            commands::get_recently_opened_sessions::<tauri::Wry>,
            commands::set_recently_opened_sessions::<tauri::Wry>,
            commands::check_cli_status,
            commands::list_skill_agents,
            commands::install_agent_skill,
            updater::updater_supported,
            updater::updater_check::<tauri::Wry>,
            updater::updater_download::<tauri::Wry>,
            updater::updater_install::<tauri::Wry>,
            server_certificate::server_certificate_rejected,
        ])
        .error_handling(tauri_specta::ErrorHandlingMode::Result)
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn complete_quit_allows_immediate_exit_without_frontend_flush() {
        assert!(!should_allow_immediate_exit());
        syntheo_intercept::set_force_quit();
        assert!(should_allow_immediate_exit());
    }

    #[test]
    fn prevent_default_flags_keep_shift_tab_focus_move() {
        use tauri_plugin_prevent_default::Flags;

        let flags = prevent_default_flags();

        // Maj+Tab n'est plus bloqué : on peut revenir au champ précédent.
        assert!(!flags.contains(Flags::FOCUS_MOVE));

        // Le clic droit est confié au script de garde (champs et éditeur seuls).
        assert!(!flags.contains(Flags::CONTEXT_MENU));

        // Tous les autres raccourcis clavier restent bloqués.
        assert_eq!(flags, Flags::keyboard().difference(Flags::FOCUS_MOVE));
        assert_eq!(
            flags | Flags::FOCUS_MOVE | Flags::CONTEXT_MENU,
            Flags::all()
        );
        for flag in [
            Flags::FIND,
            Flags::CARET_BROWSING,
            Flags::DEV_TOOLS,
            Flags::DOWNLOADS,
            Flags::RELOAD,
            Flags::SOURCE,
            Flags::OPEN,
            Flags::PRINT,
        ] {
            assert!(flags.contains(flag), "{flag:?} doit rester actif");
        }
    }

    #[test]
    fn prevent_default_context_menu_guard_spares_editable_elements() {
        let script = CONTEXT_MENU_GUARD_SCRIPT;

        assert!(script.contains("\"contextmenu\""));
        assert!(script.contains("capture: true"));
        assert!(script.contains("event.preventDefault()"));
        // Le script ne doit jamais couper l'événement aux écouteurs de l'app.
        assert!(!script.contains("stopPropagation"));
        assert!(!script.contains("stopImmediatePropagation"));
        for editable in [
            "HTMLTextAreaElement",
            "HTMLInputElement",
            "[contenteditable]",
        ] {
            assert!(script.contains(editable), "{editable} doit être épargné");
        }
    }

    #[test]
    fn export_types() {
        syntheo_specta_export::write_bindings(
            make_specta_builder::<tauri::Wry>(),
            "../src/types/tauri.gen.ts",
        );
    }
}
