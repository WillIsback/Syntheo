#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "macos")]
pub use macos::*;

#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "linux")]
pub use linux::*;

#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "windows")]
pub use windows::*;

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
pub fn list_installed_apps() -> Vec<InstalledApp> {
    Vec::new()
}

const SELF_BUNDLE_IDS: &[&str] = &["fr.willisback.syntheo", "fr.willisback.syntheo.dev"];

const SELF_APP_NAMES: &[&str] = &["syntheo", "syntheo dev"];

const SELF_APP_PATH_SEGMENTS: &[&str] = &["/syntheo.app/", "/syntheo dev.app/"];

/// Binaires de Syntheo (`mainBinaryName`), l'id d'une capture sous Linux.
const SELF_BINARY_NAMES: &[&str] = &["syntheo", "syntheo-dev"];

/// Nom donné par pipewire-alsa à un flux ALSA : « PipeWire ALSA [<binaire>] ».
fn pipewire_alsa_binary(name: &str) -> Option<&str> {
    name.strip_prefix("pipewire alsa [")?.strip_suffix(']')
}

fn is_self_app(app: &InstalledApp) -> bool {
    let id = app.id.to_lowercase();
    let name = app.name.to_lowercase();

    SELF_BUNDLE_IDS.contains(&id.as_str())
        || SELF_APP_NAMES.contains(&name.as_str())
        || SELF_BINARY_NAMES.contains(&id.as_str())
        || pipewire_alsa_binary(&name).is_some_and(|binary| SELF_BINARY_NAMES.contains(&binary))
        || SELF_APP_PATH_SEGMENTS
            .iter()
            .any(|segment| id.contains(segment))
}

pub fn list_mic_using_apps() -> Result<Vec<InstalledApp>, crate::Error> {
    let apps = {
        #[cfg(target_os = "macos")]
        {
            macos::list_mic_using_apps()?
        }
        #[cfg(target_os = "linux")]
        {
            linux::list_mic_using_apps()?
        }
        #[cfg(target_os = "windows")]
        {
            windows::list_mic_using_apps()?
        }

        #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
        {
            Vec::<InstalledApp>::new()
        }
    };

    Ok(apps.into_iter().filter(|app| !is_self_app(app)).collect())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: &str, name: &str) -> InstalledApp {
        InstalledApp {
            id: id.to_string(),
            name: name.to_string(),
        }
    }

    #[test]
    fn is_self_app_matches_syntheo_identities() {
        for (id, name) in [
            ("fr.willisback.syntheo", "Syntheo"),
            ("fr.willisback.syntheo.dev", "Syntheo Dev"),
            ("pid:45", "Syntheo"),
        ] {
            assert!(is_self_app(&app(id, name)), "{id} / {name}");
        }
    }

    #[test]
    fn is_self_app_matches_only_syntheo_identities() {
        for (id, name, expected) in [
            ("fr.willisback.syntheo", "Syntheo", true),
            ("fr.willisback.syntheo.dev", "Syntheo Dev", true),
            ("pid:42", "Syntheo", true),
            ("pid:44", "Syntheo Dev", true),
            (
                "/Applications/Syntheo.app/Contents/MacOS/syntheo",
                "Unknown",
                true,
            ),
            (
                "/Applications/Syntheo Dev.app/Contents/MacOS/Syntheo Dev",
                "Unknown",
                true,
            ),
            ("pid:43", "Char Nightly", false),
            ("com.adobe.character-animator", "Character Animator", false),
            (
                "/Applications/Chart.app/Contents/MacOS/Chart",
                "Chart",
                false,
            ),
        ] {
            assert_eq!(
                is_self_app(&app(id, name)),
                expected,
                "is_self_app({id:?}, {name:?})"
            );
        }
    }

    // Issue 860 : sous Linux, la capture de Syntheo passe par pipewire-alsa,
    // qui la nomme « PipeWire ALSA [<binaire>] » ; le binaire est l'id.
    #[test]
    fn is_self_app_matches_syntheo_linux_capture() {
        for (id, name, expected) in [
            ("syntheo", "PipeWire ALSA [syntheo]", true),
            ("syntheo-dev", "PipeWire ALSA [syntheo-dev]", true),
            ("unknown", "PipeWire ALSA [syntheo]", true),
            ("syntheo", "syntheo", true),
            ("zoom", "PipeWire ALSA [zoom]", false),
            ("firefox", "Firefox", false),
            ("syntheo-meet", "Syntheo Meet", false),
        ] {
            assert_eq!(
                is_self_app(&app(id, name)),
                expected,
                "is_self_app({id:?}, {name:?})"
            );
        }
    }
}
