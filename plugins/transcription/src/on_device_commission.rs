// Mise en service du module « Sur ce poste » : mesure des profils, avancement
// et charge du module pendant une écoute.

use super::on_device::{allowed, host, require_no_capture};

/// Mesure d'un profil, pour l'interface et la barre de diagnostic.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceMeasure {
    /// `two_streams_diarized`, `two_streams`, `one_stream_diarized`,
    /// `one_stream`.
    pub profile: String,
    pub finals: u32,
    pub p95_ms: f64,
    pub drift_ms: f64,
    /// Retard brut (attente de fin d'énoncé comprise).
    pub raw_p95_ms: f64,
    pub raw_drift_ms: f64,
    pub passed: bool,
    /// Mesure impossible : code de la raison.
    pub error: Option<String>,
}

/// Mise en service enregistrée.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceCommissioning {
    /// Profil retenu ; `None` : poste inéligible.
    pub profile: Option<String>,
    pub measures: Vec<OnDeviceMeasure>,
    /// Secondes depuis l'époque Unix.
    pub measured_at: f64,
}

fn profile_name(profile: syntheo_speech_host::commissioning::Profile) -> String {
    serde_json::to_value(profile)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn commissioning_of(
    result: syntheo_speech_host::commissioning::Commissioning,
) -> OnDeviceCommissioning {
    OnDeviceCommissioning {
        profile: result.profile.map(profile_name),
        measures: result
            .measures
            .into_iter()
            .map(|m| OnDeviceMeasure {
                profile: profile_name(m.profile),
                finals: m.finals as u32,
                p95_ms: m.p95_ms as f64,
                drift_ms: m.drift_ms as f64,
                raw_p95_ms: m.raw_p95_ms as f64,
                raw_drift_ms: m.raw_drift_ms as f64,
                passed: m.passed,
                error: m.error,
            })
            .collect(),
        measured_at: result.measured_at as f64,
    }
}

/// Charge du module pendant une écoute (barre de diagnostic).
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OnDeviceSessionLoad {
    pub lag_ms: f64,
    pub rtf: f64,
    /// `full`, `spaced` ou `off`.
    pub diarization: String,
    pub audio_s: f64,
}

/// Mise en service enregistrée du module installé.
#[tauri::command]
#[specta::specta]
pub async fn on_device_commissioning<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<OnDeviceCommissioning>, String> {
    let host = host(&app)?;
    Ok(
        tauri::async_runtime::spawn_blocking(move || host.commissioning())
            .await
            .map_err(|_| "io".to_owned())?
            .map(commissioning_of),
    )
}

/// Mesure les profils (environ 30 s chacun, du plus complet au plus réduit)
/// et enregistre le premier qui tient le temps réel. Refusée pendant une
/// écoute et par le relay.
#[tauri::command]
#[specta::specta]
pub async fn on_device_commission<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<OnDeviceCommissioning, String> {
    let allowed = allowed(&app).await;
    if !allowed {
        return Err("disabled".to_owned());
    }
    require_no_capture(&app).await?;
    let host = host(&app)?;
    let result = host
        .commission(true, syntheo_speech_host::commissioning::MEASURE)
        .await;
    // Le module de mesure s'arrête (la prochaine écoute le relance), mais
    // seulement si cet appel a conduit la mesure : un second appel refusé
    // (« measuring ») ne doit pas tuer la mesure en cours.
    if result.as_ref().err().map(String::as_str) != Some("measuring") {
        host.stop().await;
    }
    result.map(commissioning_of)
}

/// Avancement d'une mise en service.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
pub struct OnDeviceProgress {
    pub current: u32,
    pub total: u32,
}

/// Profil en cours de mesure, pendant une mise en service.
#[tauri::command]
#[specta::specta]
pub async fn on_device_commission_progress<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<OnDeviceProgress>, String> {
    Ok(host(&app)?
        .commissioning_progress()
        .map(|(current, total)| OnDeviceProgress {
            current: current as u32,
            total: total as u32,
        }))
}

/// Charge du module pendant une écoute ; vide hors écoute.
#[tauri::command]
#[specta::specta]
pub async fn on_device_load<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<OnDeviceSessionLoad>, String> {
    let host = host(&app)?;
    Ok(host
        .load()
        .map(|load| {
            load.sessions
                .into_iter()
                .map(|s| OnDeviceSessionLoad {
                    lag_ms: s.lag_ms as f64,
                    rtf: s.rtf,
                    diarization: s.diarization,
                    audio_s: s.audio_s,
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Annule la mise en service en cours : rien n'est enregistré, le profil
/// précédent est gardé. Refusée par le relay.
#[tauri::command]
#[specta::specta]
pub async fn on_device_cancel_commission<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<(), String> {
    host(&app)?.cancel_commission();
    Ok(())
}
