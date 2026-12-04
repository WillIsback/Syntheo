use std::collections::BTreeSet;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

mod labels;

pub use labels::{MINUTES_PLACEHOLDER, NotificationLabels, TIME_PLACEHOLDER};

mod builder;
pub mod callbacks;
mod timer;

pub use builder::NotificationBuilder;
pub use timer::DismissTimer;

pub const STARTED_NOTIFICATION_LINGER: Duration = Duration::from_secs(5 * 60);

pub fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn started_notification_remaining(start_time: i64, now_unix: i64) -> Duration {
    let deadline = start_time.saturating_add(STARTED_NOTIFICATION_LINGER.as_secs() as i64);
    Duration::from_secs(deadline.saturating_sub(now_unix).max(0) as u64)
}

pub fn should_dismiss_started_notification(start_time: i64, now_unix: i64) -> bool {
    started_notification_remaining(start_time, now_unix).is_zero()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub enum NotificationEvent {
    Confirm,
    Accept,
    Dismiss,
    Timeout,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotificationKey {
    MicStarted { apps: BTreeSet<String> },
    MicStopped { apps: BTreeSet<String> },
    Custom(String),
}

impl NotificationKey {
    pub fn mic_started(app_bundle_ids: impl IntoIterator<Item = String>) -> Self {
        Self::MicStarted {
            apps: app_bundle_ids.into_iter().collect(),
        }
    }

    pub fn mic_stopped(app_bundle_ids: impl IntoIterator<Item = String>) -> Self {
        Self::MicStopped {
            apps: app_bundle_ids.into_iter().collect(),
        }
    }

    pub fn to_dedup_key(&self) -> String {
        match self {
            Self::MicStarted { apps } => {
                let sorted: Vec<_> = apps.iter().cloned().collect();
                format!("mic-started:{}", sorted.join(","))
            }
            Self::MicStopped { apps } => {
                let sorted: Vec<_> = apps.iter().cloned().collect();
                format!("mic-stopped:{}", sorted.join(","))
            }
            Self::Custom(s) => s.clone(),
        }
    }
}

impl From<String> for NotificationKey {
    fn from(s: String) -> Self {
        Self::Custom(s)
    }
}

impl From<&str> for NotificationKey {
    fn from(s: &str) -> Self {
        Self::Custom(s.to_string())
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NotificationFooter {
    pub text: String,
    pub action_label: String,
    pub icon: Option<NotificationIcon>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(tag = "type")]
pub enum NotificationSource {
    #[serde(rename = "session")]
    Session { session_id: String },
    #[serde(rename = "mic_detected")]
    MicDetected {
        app_names: Vec<String>,
        #[serde(default)]
        app_ids: Vec<String>,
        #[serde(default)]
        event_ids: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(tag = "type")]
pub enum NotificationIconAsset {
    #[serde(rename = "app_icon")]
    AppIcon,
    #[serde(rename = "system_symbol")]
    SystemSymbol { name: String },
    #[serde(rename = "bundle_id")]
    BundleId { bundle_id: String },
    #[serde(rename = "path")]
    Path { path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(tag = "type")]
pub enum NotificationIcon {
    #[serde(rename = "hidden")]
    Hidden,
    #[serde(rename = "bundle_id")]
    BundleId { bundle_id: String },
    #[serde(rename = "system_symbol")]
    SystemSymbol { name: String },
    #[serde(rename = "path")]
    Path { path: String },
    #[serde(rename = "overlay")]
    Overlay {
        base: NotificationIconAsset,
        badge: NotificationIconAsset,
    },
}

#[derive(Debug, Clone)]
pub struct NotificationContext {
    pub key: String,
    pub source: Option<NotificationSource>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NotificationActionVariant {
    Default,
    Destructive,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct Notification {
    pub key: Option<String>,
    pub title: String,
    pub message: String,
    pub timeout: Option<std::time::Duration>,
    pub source: Option<NotificationSource>,
    pub start_time: Option<i64>,
    pub action_label: Option<String>,
    pub action_variant: Option<NotificationActionVariant>,
    /// Bouton secondaire à côté de l'action (« Non » de la question « Êtes-vous
    /// en réunion ? », issue 809) : il ferme la notification et émet le même
    /// rappel que la croix (`dismiss`). Ignoré quand la notification propose
    /// une liste d'options.
    #[serde(default)]
    #[specta(optional)]
    pub secondary_action_label: Option<String>,
    pub options: Option<Vec<String>>,
    pub footer: Option<NotificationFooter>,
    pub icon: Option<NotificationIcon>,
    /// Libellés traduits des surfaces natives ; facultatifs, anglais sinon.
    #[serde(default)]
    #[specta(optional)]
    pub labels: Option<NotificationLabels>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrimaryAction<'a> {
    Accept { label: &'a str, destructive: bool },
    Options(&'a [String]),
}

impl Notification {
    pub fn builder() -> NotificationBuilder {
        NotificationBuilder::default()
    }

    /// Libellés fournis par l'application, ou les libellés anglais historiques.
    pub fn labels(&self) -> &NotificationLabels {
        self.labels
            .as_ref()
            .unwrap_or_else(|| NotificationLabels::english())
    }

    /// Décompte de la vue dépliée d'un rappel de réunion.
    pub fn expanded_schedule_message(&self, remaining: Duration) -> String {
        self.labels().expanded_schedule(remaining)
    }

    pub fn is_destructive_action(&self) -> bool {
        matches!(
            self.action_variant,
            Some(NotificationActionVariant::Destructive)
        )
    }

    // Le libellé du bouton est traduit par le front : seul le variant
    // destructif et le délai décident du décompte.
    pub fn shows_stop_countdown(&self) -> bool {
        self.is_destructive_action() && self.timeout.is_some_and(|timeout| !timeout.is_zero())
    }

    pub fn has_options(&self) -> bool {
        self.options
            .as_deref()
            .is_some_and(|options| !options.is_empty())
    }

    pub fn default_action_label(&self) -> &str {
        self.action_label.as_deref().unwrap_or("Open Syntheo")
    }

    pub fn expanded_action_label(&self) -> &str {
        self.action_label
            .as_deref()
            .unwrap_or(self.labels().accept.as_str())
    }

    /// Libellé du bouton secondaire, s'il doit s'afficher : non vide, et
    /// seulement à côté d'une action simple (pas d'une liste d'options).
    pub fn secondary_action_label(&self) -> Option<&str> {
        if self.has_options() {
            return None;
        }
        self.secondary_action_label
            .as_deref()
            .filter(|label| !label.trim().is_empty())
    }

    pub fn primary_action(&self) -> PrimaryAction<'_> {
        if let Some(options) = self
            .options
            .as_deref()
            .filter(|options| !options.is_empty())
        {
            return PrimaryAction::Options(options);
        }

        PrimaryAction::Accept {
            label: self.default_action_label(),
            destructive: self.is_destructive_action(),
        }
    }

    pub fn compact_title(&self) -> &str {
        self.title.as_str()
    }

    pub fn should_dismiss_started(&self, now_unix: i64) -> bool {
        self.start_time
            .is_some_and(|start_time| should_dismiss_started_notification(start_time, now_unix))
    }

    /// Temps restant avant l'heure de début, si la notification en a une.
    pub fn schedule_remaining(&self) -> Option<Duration> {
        let start_time = self.start_time?;
        Some(Duration::from_secs(
            start_time.saturating_sub(unix_now()).max(0) as u64,
        ))
    }

    /// Temps restant affiché par la vue compacte : l'heure de début, sinon le
    /// décompte d'arrêt mené par `dismiss_timer`.
    pub fn compact_remaining(
        &self,
        dismiss_timer: Option<&DismissTimer>,
        now: Instant,
    ) -> Option<Duration> {
        if self.start_time.is_some() {
            self.schedule_remaining()
        } else if self.shows_stop_countdown() {
            dismiss_timer.map(|timer| timer.remaining(now))
        } else {
            None
        }
    }

    pub fn compact_message(&self, remaining: Option<Duration>) -> String {
        if self.start_time.is_some() {
            return match remaining {
                Some(value) if value.is_zero() => self.labels().started.clone(),
                Some(value) => self.labels().compact_schedule(value),
                None => self.labels().starting_soon.clone(),
            };
        }

        if self.shows_stop_countdown() {
            return stop_countdown_message(&self.message, remaining.unwrap_or(Duration::ZERO));
        }

        self.message.clone()
    }
}

/// Texte compact anglais historique ; voir [`NotificationLabels::compact_schedule`].
pub fn compact_schedule_text(remaining: Duration) -> String {
    NotificationLabels::english().compact_schedule(remaining)
}

/// Décompte anglais historique ; voir [`Notification::expanded_schedule_message`].
pub fn expanded_schedule_text(remaining: Duration) -> String {
    NotificationLabels::english().expanded_schedule(remaining)
}

pub fn stop_countdown_text(remaining: Duration) -> String {
    let seconds = remaining.as_secs_f64().ceil() as u64;
    format!("Syntheo will stop listening in {seconds} seconds.")
}

/// Repère que le front place dans un message traduit pour recevoir le
/// décompte en secondes.
pub const STOP_COUNTDOWN_SECONDS_PLACEHOLDER: &str = "{seconds}";

/// Décompte d'arrêt : le message traduit fourni par le front s'il contient le
/// repère, sinon le texte anglais historique.
pub fn stop_countdown_message(message: &str, remaining: Duration) -> String {
    if !message.contains(STOP_COUNTDOWN_SECONDS_PLACEHOLDER) {
        return stop_countdown_text(remaining);
    }
    let seconds = remaining.as_secs_f64().ceil() as u64;
    message.replace(STOP_COUNTDOWN_SECONDS_PLACEHOLDER, &seconds.to_string())
}

impl NotificationSource {
    pub fn default_icon(&self) -> Option<NotificationIcon> {
        match self {
            Self::Session { .. } => None,
            Self::MicDetected { app_ids, .. } => app_ids
                .iter()
                .find_map(|app_id| NotificationIcon::from_app_id(app_id)),
        }
    }
}

impl NotificationIcon {
    pub fn from_app_id(app_id: &str) -> Option<Self> {
        if app_id.is_empty() || app_id.starts_with("pid:") {
            return None;
        }

        if is_filesystem_path(app_id) {
            return Some(Self::Path {
                path: app_id.to_string(),
            });
        }

        Some(Self::BundleId {
            bundle_id: app_id.to_string(),
        })
    }

    pub fn system_symbol(name: impl Into<String>) -> Self {
        Self::SystemSymbol { name: name.into() }
    }
}

fn is_filesystem_path(value: &str) -> bool {
    value.starts_with('/')
        || value.starts_with("~/")
        || value.starts_with("~\\")
        || value.starts_with("\\\\")
        || is_windows_drive_path(value)
}

fn is_windows_drive_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

#[cfg(test)]
mod tests;
