//! Politique d'administration pour toute la machine (issue 914), dans un
//! dossier que seul un administrateur peut modifier. Elle passe avant celle du
//! profil, que l'utilisateur peut supprimer.
//!
//! Le chemin est ouvert tel quel : un lien symbolique ou un point de jonction
//! (sur le fichier ou sur le dossier `Syntheo`) fait refuser le démarrage
//! plutôt que d'être suivi ou ignoré.
//!
//! Issue 959 : un dossier ou un fichier que l'administration ne tient pas
//! (propriétaire, droits d'écriture : voir `machine_trust`) est ignoré comme
//! absent, avec une ligne de journal. Sous Windows, un utilisateur standard
//! peut créer `%ProgramData%\Syntheo` quand le .msi ne l'a pas fait.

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

/// Contenu de la politique machine, `None` si elle n'existe pas ou si
/// l'administration ne la tient pas (issue 959). Un lien ou une entrée
/// inattendue (dossier à la place du fichier…) est une erreur s'il
/// appartient à l'administration, ignoré sinon ; une lecture impossible est
/// une erreur.
pub(super) fn read(path: &Path) -> Result<Option<Vec<u8>>, sqlx::Error> {
    if let Some(dir) = path.parent() {
        match std::fs::symlink_metadata(dir) {
            Ok(meta) => {
                if let Some(outcome) = judge_entry(dir, &meta, is_link(&meta) || !meta.is_dir())? {
                    return Ok(outcome);
                }
                if let Err(reason) = dir_protected(dir, &meta) {
                    return Ok(ignored(dir, reason));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(sqlx::Error::Io(e)),
        }
    }
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(sqlx::Error::Io(e)),
    };
    if let Some(outcome) = judge_entry(path, &meta, is_link(&meta) || !meta.is_file())? {
        return Ok(outcome);
    }
    let file = open_without_following(path).map_err(sqlx::Error::Io)?;
    let opened = file.metadata().map_err(sqlx::Error::Io)?;
    // Remplacé entre la vérification et l'ouverture : refusé. L'entrée
    // vérifiée appartient à l'administration ; un autre compte ne peut la
    // remplacer que si le dossier le permet, et `dir_protected` l'a refusé.
    if is_link(&opened) || !opened.is_file() || !same_file(&meta, &opened) {
        return Err(refused());
    }
    if let Err(reason) = file_protected(&file, &opened) {
        return Ok(ignored(path, reason));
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

/// Une politique machine s'appliquera : présente et tenue par
/// l'administration. Un lien de l'administration compte (il fera refuser le
/// démarrage) ; celui d'un autre compte, non.
pub(super) fn present(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok() && !matches!(read(path), Ok(None))
}

/// Politique ignorée comme absente, jamais d'échec : un utilisateur ne doit
/// pas pouvoir bloquer le démarrage des autres comptes.
fn ignored(path: &Path, reason: &'static str) -> Option<Vec<u8>> {
    tracing::warn!(
        path = %path.display(),
        reason,
        "machine managed settings ignored: not protected by the administrator"
    );
    None
}

#[cfg(unix)]
fn dir_protected(_: &Path, meta: &std::fs::Metadata) -> Result<(), &'static str> {
    use std::os::unix::fs::MetadataExt;
    super::machine_trust::unix_protected(meta.uid(), meta.gid(), meta.mode(), trusted_uid())
}

#[cfg(unix)]
fn file_protected(_: &std::fs::File, meta: &std::fs::Metadata) -> Result<(), &'static str> {
    use std::os::unix::fs::MetadataExt;
    super::machine_trust::unix_protected(meta.uid(), meta.gid(), meta.mode(), trusted_uid())?;
    super::machine_trust::single_link(meta.nlink())
}

/// root ; dans les tests, l'utilisateur qui les lance (propriétaire de leurs
/// dossiers temporaires).
#[cfg(unix)]
fn trusted_uid() -> u32 {
    #[cfg(test)]
    {
        use std::os::unix::fs::MetadataExt;
        tempfile::tempfile()
            .and_then(|file| file.metadata())
            .map_or(0, |meta| meta.uid())
    }
    #[cfg(not(test))]
    {
        0
    }
}

#[cfg(windows)]
fn dir_protected(dir: &Path, _: &std::fs::Metadata) -> Result<(), &'static str> {
    super::machine_windows::dir_protected(dir)
}

#[cfg(windows)]
fn file_protected(file: &std::fs::File, _: &std::fs::Metadata) -> Result<(), &'static str> {
    super::machine_windows::file_protected(file)
}

#[cfg(not(any(unix, windows)))]
fn dir_protected(_: &Path, _: &std::fs::Metadata) -> Result<(), &'static str> {
    Ok(())
}

#[cfg(not(any(unix, windows)))]
fn file_protected(_: &std::fs::File, _: &std::fs::Metadata) -> Result<(), &'static str> {
    Ok(())
}

// Tests Unix : fait passer une entrée pour celle d'un autre compte, sans
// changer son propriétaire réel (il faudrait être root).
#[cfg(all(unix, test))]
thread_local! {
    static UNTRUSTED_IN_TEST: std::cell::RefCell<Vec<PathBuf>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(all(unix, test))]
pub(super) fn untrusted_in_test(path: &Path) {
    UNTRUSTED_IN_TEST.with(|paths| paths.borrow_mut().push(path.to_path_buf()));
}

/// Propriétaire de l'entrée elle-même, lu sans suivre de lien (issue 959).
#[cfg(unix)]
fn entry_owner_trusted(_path: &Path, meta: &std::fs::Metadata) -> Result<bool, &'static str> {
    use std::os::unix::fs::MetadataExt;
    #[cfg(test)]
    if UNTRUSTED_IN_TEST.with(|paths| paths.borrow().iter().any(|p| p == _path)) {
        return Ok(false);
    }
    Ok(meta.uid() == trusted_uid())
}

#[cfg(windows)]
fn entry_owner_trusted(path: &Path, _: &std::fs::Metadata) -> Result<bool, &'static str> {
    super::machine_windows::entry_owner_trusted(path)
}

#[cfg(not(any(unix, windows)))]
fn entry_owner_trusted(_: &Path, _: &std::fs::Metadata) -> Result<bool, &'static str> {
    Ok(true)
}

/// Lien ou type inattendu : refusé s'il vient de l'administration, ignoré
/// sinon ; une entrée attendue d'un autre compte est ignorée aussi.
fn judge_entry(
    path: &Path,
    meta: &std::fs::Metadata,
    unexpected: bool,
) -> Result<Option<Option<Vec<u8>>>, sqlx::Error> {
    match super::machine_trust::entry_verdict(entry_owner_trusted(path, meta), unexpected) {
        super::machine_trust::EntryVerdict::Continue => Ok(None),
        super::machine_trust::EntryVerdict::Ignore(reason) => Ok(Some(ignored(path, reason))),
        super::machine_trust::EntryVerdict::Refuse => Err(refused()),
    }
}
