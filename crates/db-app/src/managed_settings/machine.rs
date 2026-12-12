//! Politique d'administration pour toute la machine (issue 914), dans un
//! dossier que seul un administrateur peut modifier. Elle passe avant celle du
//! profil, que l'utilisateur peut supprimer.
//!
//! Le chemin est ouvert tel quel : un lien symbolique ou un point de jonction
//! (sur le fichier ou sur le dossier `Syntheo`) fait refuser le démarrage
//! plutôt que d'être suivi ou ignoré.

use std::io::Read;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "managed_settings.json";

/// Plus que ce que `validate` accepte : un fichier trop long reste refusé.
const MAX_READ: u64 = 64 * 1024 + 1;

/// Emplacement lu au démarrage. Jamais pendant les tests : ils donnent leur
/// propre chemin et ne lisent pas la politique réelle du poste.
pub(super) fn default_path() -> Option<PathBuf> {
    if cfg!(test) {
        return None;
    }
    platform_path()
}

/// `/etc/syntheo` sous Linux, `/Library/Application Support/Syntheo` sous
/// macOS, `%ProgramData%\Syntheo` sous Windows ; aucun ailleurs (mobile).
pub(super) fn platform_path() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    let dir = Some(PathBuf::from("/etc/syntheo"));
    #[cfg(target_os = "macos")]
    let dir = Some(PathBuf::from("/Library/Application Support/Syntheo"));
    #[cfg(windows)]
    let dir = Some(program_data().join("Syntheo"));
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    let dir: Option<PathBuf> = None;
    dir.map(|dir| dir.join(FILE_NAME))
}

/// Dossier ProgramData donné par le système, pas par la variable
/// d'environnement `PROGRAMDATA`, que l'utilisateur peut changer pour
/// détourner la lecture.
#[cfg(windows)]
#[allow(unsafe_code)]
fn program_data() -> PathBuf {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{FOLDERID_ProgramData, KF_FLAG_DEFAULT, SHGetKnownFolderPath};

    let fallback = PathBuf::from(r"C:\ProgramData");
    // SAFETY: appel documenté ; la chaîne rendue est copiée puis libérée une
    // seule fois avec CoTaskMemFree.
    let Ok(raw) = (unsafe { SHGetKnownFolderPath(&FOLDERID_ProgramData, KF_FLAG_DEFAULT, None) })
    else {
        return fallback;
    };
    let path = PathBuf::from(std::ffi::OsString::from_wide(unsafe { raw.as_wide() }));
    unsafe { CoTaskMemFree(Some(raw.0 as *const _)) };
    if path.is_absolute() { path } else { fallback }
}

fn refused() -> sqlx::Error {
    sqlx::Error::Protocol("machine managed settings path is a link or not a file".into())
}

fn is_link(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// Contenu de la politique machine, `None` si elle n'existe pas. Toute autre
/// situation (lien, dossier, lecture impossible) est une erreur.
pub(super) fn read(path: &Path) -> Result<Option<Vec<u8>>, sqlx::Error> {
    if let Some(dir) = path.parent() {
        match std::fs::symlink_metadata(dir) {
            Ok(meta) if is_link(&meta) || !meta.is_dir() => return Err(refused()),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(sqlx::Error::Io(e)),
        }
    }
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(sqlx::Error::Io(e)),
    };
    if is_link(&meta) || !meta.is_file() {
        return Err(refused());
    }
    let file = open_without_following(path).map_err(sqlx::Error::Io)?;
    let opened = file.metadata().map_err(sqlx::Error::Io)?;
    // Remplacé entre la vérification et l'ouverture : refusé.
    if is_link(&opened) || !opened.is_file() || !same_file(&meta, &opened) {
        return Err(refused());
    }
    let mut bytes = Vec::new();
    file.take(MAX_READ)
        .read_to_end(&mut bytes)
        .map_err(sqlx::Error::Io)?;
    Ok(Some(bytes))
}

fn open_without_following(path: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Ouvre le point de réanalyse lui-même au lieu de sa cible.
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    options.open(path)
}

#[cfg(unix)]
fn same_file(a: &std::fs::Metadata, b: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

/// Sous Windows, l'ouverture ne suit pas les points de réanalyse : le fichier
/// ouvert est celui du chemin, vérifié par `is_link` sur le handle.
#[cfg(not(unix))]
fn same_file(_: &std::fs::Metadata, _: &std::fs::Metadata) -> bool {
    true
}
