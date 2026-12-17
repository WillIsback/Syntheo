use serde::Deserialize;
use serde_json::Value;
use sqlx::SqlitePool;
use std::collections::BTreeMap;

#[cfg(test)]
mod imposed_tests;
pub mod install;
#[cfg(any(unix, windows))]
mod install_platform;
#[cfg(test)]
mod install_tests;
#[cfg(test)]
mod llm_tests;
mod machine;
#[cfg(test)]
mod machine_tests;
mod machine_trust;
#[cfg(test)]
mod machine_trust_tests;
#[cfg(windows)]
#[allow(unsafe_code)]
mod machine_windows;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ManagedSettings {
    schema_version: u32,
    settings: BTreeMap<String, Value>,
}

fn invalid() -> sqlx::Error {
    sqlx::Error::Protocol("invalid managed settings file".into())
}

/// Caractère que `String.prototype.trim` retire en JavaScript : les blancs
/// Unicode de Rust, sauf U+0085, plus U+FEFF (marque d'ordre des octets).
fn js_trim_char(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// Adresse imposée telle qu'elle est stockée : débarrassée en tête et en fin
/// de ce que retire le `trim()` de l'interface. Une politique déjà déployée
/// avec un espace final reste acceptée, et le texte stocké est exactement
/// celui que l'interface réécrit en enregistrant la clé API (issue 707).
fn normalized_base_url(s: &str) -> &str {
    s.trim_matches(js_trim_char)
}

/// Adresse HTTPS sans identifiants, requête ni fragment, une fois normalisée.
///
/// Le parseur d'URL retire tabulations et sauts de ligne à l'intérieur : une
/// telle adresse, écrite brute, ne correspondrait plus à celle qu'il
/// interprète. Elles restent refusées.
fn plain_https(s: &str) -> bool {
    let s = normalized_base_url(s);
    s.len() <= 2048
        && !s.contains(['\t', '\r', '\n'])
        && url::Url::parse(s).is_ok_and(|u| {
            u.scheme() == "https"
                && u.host_str().is_some()
                && u.username().is_empty()
                && u.password().is_none()
                && u.query().is_none()
                && u.fragment().is_none()
        })
}

/// Serveur imposé (`stt:<id>`, `llm:<id>`) : son type, une adresse HTTPS
/// sans identifiants et jamais de clé d'API, qui se saisit sur le poste.
fn server_entry(value: &Value, kind: &str) -> bool {
    value.as_object().is_some_and(|v| {
        v.len() == 3
            && v.get("type").and_then(Value::as_str) == Some(kind)
            && v.get("api_key").and_then(Value::as_str) == Some("")
            && v.get("base_url")
                .and_then(Value::as_str)
                .is_some_and(plain_https)
    })
}

fn model_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 200
}

fn validate(bytes: &[u8]) -> Result<ManagedSettings, sqlx::Error> {
    if bytes.len() > 64 * 1024 {
        return Err(invalid());
    }
    let doc: ManagedSettings = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if doc.schema_version != 1 {
        return Err(invalid());
    }
    for (key, value) in &doc.settings {
        let valid = match key.as_str() {
            "cloud_sync_enabled"
            | "automatic_updates"
            | "measurement_enabled"
            | "calibration_enabled"
            // Module de transcription sur le poste (issue 684) : à false, il
            // n'est jamais chargé.
            | "on_device_transcription_enabled" => value == &Value::Bool(false),
            "intelligence_disabled" => value == &Value::Bool(true),
            "auto_start_scheduled_meetings" | "save_recordings" => value.is_boolean(),
            // "" coupe la synthèse ; sinon le serveur et le modèle imposés
            // (issue 916). « custom » est le seul serveur de synthèse que
            // l'interface sert (use-llm-server.ts).
            "current_llm_provider" => matches!(value.as_str(), Some("" | "custom")),
            "current_llm_model" => value.as_str().is_some_and(|s| s.is_empty() || model_name(s)),
            "audio_retention" => value.as_str() == Some("none"),
            "current_stt_provider" => matches!(value.as_str(), Some("openai" | "nvidia")),
            "current_stt_model" => value.as_str().is_some_and(model_name),
            "stt:openai" | "stt:nvidia" => server_entry(value, "stt"),
            "llm:custom" => server_entry(value, "llm"),
            // Miroir des modèles de transcription sur le poste (issue 683) :
            // remplace les sources compilées.
            // Même validateur que speech-host (syntheo-speech-sources) : une
            // liste acceptée ici sert telle quelle au téléchargement.
            "speech_models_urls" => value.as_array().is_some_and(|urls| {
                (1..=syntheo_speech_sources::MAX_SOURCES).contains(&urls.len())
                    && urls.iter().all(|url| {
                        url.as_str()
                            .is_some_and(|url| syntheo_speech_sources::Source::parse(url).is_some())
                    })
            }),
            _ => false,
        };
        if !valid {
            return Err(invalid());
        }
    }
    Ok(doc)
}

/// `managed_settings.json` beside the actual opened database, or `None` for
/// an in-memory database.
async fn policy_path(pool: &SqlitePool) -> Result<Option<std::path::PathBuf>, sqlx::Error> {
    let files: Vec<(i64, String, String)> = sqlx::query_as("PRAGMA database_list")
        .fetch_all(pool)
        .await?;
    let file = files
        .iter()
        .find(|(_, name, _)| name == "main")
        .map(|(_, _, file)| file.as_str())
        .unwrap_or("");
    if file.is_empty() {
        return Ok(None);
    }
    Ok(Some(
        std::path::Path::new(file)
            .parent()
            .ok_or_else(invalid)?
            .join("managed_settings.json"),
    ))
}

async fn read_policy(path: &std::path::Path) -> Result<BTreeMap<String, Value>, sqlx::Error> {
    match tokio::fs::read(path).await {
        Ok(bytes) => Ok(validate(&bytes)?.settings),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(sqlx::Error::Io(e)),
    }
}

/// Politique en vigueur : celle de la machine si elle existe, seule (issue
/// 914) ; sinon celle du profil, à côté de la base ; `None` sans l'une ni
/// l'autre pour une base en mémoire.
async fn effective_policy(
    pool: &SqlitePool,
    machine_path: Option<&std::path::Path>,
    log: bool,
) -> Result<Option<BTreeMap<String, Value>>, sqlx::Error> {
    let profile = policy_path(pool).await?;
    if let Some(machine_path) = machine_path
        && let Some(bytes) = machine::read(machine_path)?
    {
        let settings = validate(&bytes)?.settings;
        if log {
            let profile_ignored = match &profile {
                Some(path) => tokio::fs::symlink_metadata(path).await.is_ok(),
                None => false,
            };
            tracing::info!(
                path = %machine_path.display(),
                profile_ignored,
                "machine managed settings apply"
            );
        }
        return Ok(Some(settings));
    }
    match profile {
        Some(path) => Ok(Some(read_policy(&path).await?)),
        None => Ok(None),
    }
}

/// Validated policy, read from the file and never from the database, for
/// security decisions taken in Rust: the webview can write `app_settings`
/// through `plugin:db|execute`, so the stored copy is only a mirror for the
/// interface.
#[derive(Debug, Clone, Default)]
pub struct ManagedPolicy {
    settings: BTreeMap<String, Value>,
}

impl ManagedPolicy {
    /// The on-device transcription module (issue 684) may be loaded.
    pub fn on_device_transcription_allowed(&self) -> bool {
        self.settings.get("on_device_transcription_enabled") != Some(&Value::Bool(false))
    }

    /// Sources des modèles imposées par l'organisation (issue 683), dans
    /// l'ordre ; `None` : les sources compilées.
    pub fn speech_models_urls(&self) -> Option<Vec<String>> {
        let urls = self.settings.get("speech_models_urls")?.as_array()?;
        Some(
            urls.iter()
                .filter_map(|u| u.as_str().map(str::to_owned))
                .collect(),
        )
    }
}

/// Catégorie d'un serveur imposé : `stt:<id>` ou `llm:<id>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerKind {
    Stt,
    Llm,
}

impl ServerKind {
    fn prefix(self) -> &'static str {
        match self {
            ServerKind::Stt => "stt",
            ServerKind::Llm => "llm",
        }
    }
}

/// Serveur que la politique impose pour une catégorie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImposedServer {
    None,
    /// Identifiant du fournisseur (`custom`, `openai`, `nvidia`…).
    One(String),
    /// Plusieurs serveurs imposés, sans `current_<type>_provider` qui en
    /// désigne un.
    Ambiguous,
}

impl ManagedPolicy {
    /// Serveur imposé pour `kind` (issue 919) : la seule clé `<type>:<id>`
    /// de la politique, ou celle que désigne `current_<type>_provider`.
    pub fn imposed_server(&self, kind: ServerKind) -> ImposedServer {
        let ids: Vec<&str> = self
            .settings
            .keys()
            .filter_map(|key| match server_key(key) {
                Some((k, id)) if k == kind.prefix() => Some(id),
                _ => None,
            })
            .collect();
        let current = self
            .settings
            .get(&format!("current_{}_provider", kind.prefix()))
            .and_then(Value::as_str);
        match ids.as_slice() {
            [] => ImposedServer::None,
            [id] => ImposedServer::One((*id).to_owned()),
            _ => match current.filter(|c| ids.contains(c)) {
                Some(id) => ImposedServer::One(id.to_owned()),
                None => ImposedServer::Ambiguous,
            },
        }
    }
}

/// Reads the machine policy, or else the one beside the opened database.
/// Callers load it once and keep it in memory, like the policy applied at
/// startup.
pub async fn load_managed_policy(pool: &SqlitePool) -> Result<ManagedPolicy, sqlx::Error> {
    load_managed_policy_with(pool, machine::default_path().as_deref()).await
}

async fn load_managed_policy_with(
    pool: &SqlitePool,
    machine_path: Option<&std::path::Path>,
) -> Result<ManagedPolicy, sqlx::Error> {
    let settings = effective_policy(pool, machine_path, false)
        .await?
        .unwrap_or_default();
    Ok(ManagedPolicy { settings })
}

/// Politique en vigueur pour le profil `profile_dir` (dossier de `app.db`),
/// lue sans ouvrir la base : celle de la machine si elle existe, sinon celle
/// du profil. Sert aux commandes lancées avant l'application (issue 919).
pub fn load_managed_policy_in(profile_dir: &std::path::Path) -> Result<ManagedPolicy, sqlx::Error> {
    load_managed_policy_in_with(profile_dir, machine::default_path().as_deref())
}

fn load_managed_policy_in_with(
    profile_dir: &std::path::Path,
    machine_path: Option<&std::path::Path>,
) -> Result<ManagedPolicy, sqlx::Error> {
    if let Some(machine_path) = machine_path
        && let Some(bytes) = machine::read(machine_path)?
    {
        let settings = validate(&bytes)?.settings;
        return Ok(ManagedPolicy { settings });
    }
    let settings = match std::fs::read(profile_dir.join("managed_settings.json")) {
        Ok(bytes) => validate(&bytes)?.settings,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
        Err(e) => return Err(sqlx::Error::Io(e)),
    };
    Ok(ManagedPolicy { settings })
}

/// Une politique s'appliquera au prochain démarrage sur ce profil : celle de
/// la machine (même un lien, refusé ensuite au démarrage ; pas une politique
/// que l'administration ne tient pas, issue 959) ou celle à côté de la base,
/// dans `profile_dir`.
pub fn managed_policy_present(profile_dir: &std::path::Path) -> bool {
    machine::default_path().is_some_and(|path| machine::present(&path))
        || profile_dir.join("managed_settings.json").is_file()
}

/// Ligne d'`app_settings` d'une clé du fichier. La clé documentée `stt:<id>`
/// (ou `llm:<id>`, issue 916) désigne le fournisseur que l'interface range
/// sous `ai_provider:<type>:<id>` (providers-storage.ts) : sans cette
/// traduction, l'adresse imposée était écrite sur une ligne que personne ne lit, et les déclencheurs gardaient
/// cette ligne-là au lieu de celle du fournisseur.
/// Clés qui ne servent qu'à restreindre (ou qu'à l'administrateur) : une fois
/// retirées du fichier, leur copie dans `app_settings` est effacée et le
/// réglage revient à sa valeur par défaut (issue 717). Les choix que
/// l'utilisateur fait lui-même dans l'interface (serveur et modèle de
/// transcription, démarrage automatique, conservation des enregistrements)
/// restent tels quels, de nouveau modifiables.
const RESTRICTION_IDS: &[&str] = &[
    "cloud_sync_enabled",
    "automatic_updates",
    "measurement_enabled",
    "calibration_enabled",
    "on_device_transcription_enabled",
    "intelligence_disabled",
    "audio_retention",
    "speech_models_urls",
];

/// Restriction levée : la copie revient au défaut. La synthèse coupée ("")
/// aussi ; un serveur de synthèse imposé puis libéré reste, comme celui de
/// transcription, le choix de l'utilisateur (issue 916).
fn lifted_to_default(id: &str, value: &str) -> bool {
    match id {
        "current_llm_provider" | "current_llm_model" => value == r#""""#,
        _ => RESTRICTION_IDS.contains(&id),
    }
}

/// Type et fournisseur d'une clé de serveur imposé (`stt:<id>`, `llm:<id>`).
fn server_key(key: &str) -> Option<(&'static str, &str)> {
    ["stt", "llm"].into_iter().find_map(|kind| {
        key.strip_prefix(kind)
            .and_then(|rest| rest.strip_prefix(':'))
            .map(|provider| (kind, provider))
    })
}

fn storage_id(key: String) -> String {
    match server_key(&key) {
        Some((kind, provider)) => format!("ai_provider:{kind}:{provider}"),
        None => key,
    }
}

/// Texte écrit pour une clé du fichier. Les déclencheurs de
/// `managed_app_settings` comparent le texte : pour `stt:<id>` et `llm:<id>`,
/// la valeur suit l'ordre de `setAiProvider` (providers.ts,
/// `JSON.stringify({type, base_url, api_key})`), sinon l'interface ne pourrait plus réécrire la
/// même ligne en enregistrant la clé API au trousseau (« setting is
/// managed »). serde_json, sans preserve_order, trierait les clés.
fn storage_json(key: &str, value: &Value) -> Result<String, sqlx::Error> {
    if let Some((kind, _)) = server_key(key) {
        let base_url = value
            .get("base_url")
            .and_then(Value::as_str)
            .map(normalized_base_url)
            .ok_or_else(invalid)?;
        let base_url = serde_json::to_string(base_url).map_err(|_| invalid())?;
        return Ok(format!(
            r#"{{"type":"{kind}","base_url":{base_url},"api_key":""}}"#
        ));
    }
    serde_json::to_string(value).map_err(|_| invalid())
}

/// Read the machine policy if there is one, otherwise the policy in the
/// directory containing the actual opened database, on desktop and mobile
/// alike. Malformed or unreadable policy fails startup.
pub async fn apply_managed_settings(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    apply_managed_settings_with(pool, machine::default_path().as_deref()).await
}

async fn apply_managed_settings_with(
    pool: &SqlitePool,
    machine_path: Option<&std::path::Path>,
) -> Result<(), sqlx::Error> {
    let Some(settings) = effective_policy(pool, machine_path, true).await? else {
        return Ok(());
    };
    let stop_measurement =
        settings.get("measurement_enabled") == Some(&serde_json::Value::Bool(false));
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let previous: Vec<(String, String)> =
        sqlx::query_as("SELECT id, value_json FROM managed_app_settings")
            .fetch_all(&mut *tx)
            .await?;
    sqlx::query("DELETE FROM managed_app_settings")
        .execute(&mut *tx)
        .await?;
    let kept: std::collections::BTreeSet<String> =
        settings.keys().cloned().map(storage_id).collect();
    for (id, value) in previous {
        // Restriction levée : la valeur imposée, si elle est encore là telle
        // quelle, ne reste pas active sans être affichée comme gérée.
        if !kept.contains(&id) && lifted_to_default(&id, &value) {
            sqlx::query("DELETE FROM app_settings WHERE id = ? AND value_json = ?")
                .bind(&id)
                .bind(&value)
                .execute(&mut *tx)
                .await?;
        }
    }
    for (key, value) in settings {
        let json = storage_json(&key, &value)?;
        let id = storage_id(key);
        sqlx::query("INSERT INTO app_settings(id,value_json) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')")
            .bind(&id).bind(&json).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO managed_app_settings(id,value_json) VALUES(?,?)")
            .bind(id)
            .bind(json)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    // Mesure de la bêta (issue 672) imposée à false : comme une désactivation,
    // la copie des synthèses générées est vidée, en effacement sûr, et les
    // générations ouvertes sont closes. Après la politique et au mieux : une
    // erreur ici est journalisée et n'empêche jamais le démarrage.
    if stop_measurement && let Err(error) = stop_beta_measurement(pool).await {
        let kind = error
            .as_database_error()
            .and_then(|e| e.code())
            .map_or_else(|| "other".to_owned(), |code| format!("sqlite:{code}"));
        tracing::warn!(kind, "managed beta measurement cleanup skipped");
    }
    Ok(())
}

async fn stop_beta_measurement(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("PRAGMA secure_delete = ON")
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM summary_generated_bodies")
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE beta_generations SET closed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE closed_at IS NULL",
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await
}

#[cfg(test)]
mod tests;
