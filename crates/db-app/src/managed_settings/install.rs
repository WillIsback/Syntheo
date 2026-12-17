//! Dépôt de la politique machine par l'installeur `.msi` (issue 915).
//!
//! L'installeur lance `syntheo.exe --install-machine-policy <fichier>` en
//! SYSTEM. Le dossier `%ProgramData%\Syntheo` est créé avec ses droits dès la
//! création (lecture pour les utilisateurs, écriture pour Administrateurs et
//! SYSTEM) ; un dossier qui ne vient pas de nous (autre propriétaire, lien,
//! jonction) est renommé à côté, jamais repris, pour qu'aucun fichier déposé
//! par un utilisateur ne survive. La politique est validée avant la copie.

use std::io::Read;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "managed_settings.json";
const TMP_NAME: &str = "managed_settings.json.tmp";
const MAX_READ: u64 = 64 * 1024 + 1;

/// Opérations qui dépendent du système. `secure_if_trusted` et `is_trusted`
/// ouvrent le dossier sans suivre de lien et répondent `false` pour un lien,
/// un fichier ou un dossier dont le propriétaire n'est ni Administrateurs ni
/// SYSTEM ; `secure_if_trusted` réapplique alors les droits.
pub struct DirOps {
    pub create: fn(&Path) -> std::io::Result<()>,
    pub secure_if_trusted: fn(&Path) -> std::io::Result<bool>,
    pub is_trusted: fn(&Path) -> std::io::Result<bool>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum FolderOutcome {
    Created,
    Kept,
    /// Le dossier précédent a été renommé ici.
    ReplacedUntrusted(PathBuf),
}

#[derive(Debug, PartialEq, Eq)]
pub struct InstallOutcome {
    pub folder: FolderOutcome,
    pub policy_written: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RemoveOutcome {
    Removed,
    Absent,
    LeftUntrusted,
}

/// Politique lue et validée, avant de toucher au dossier.
fn read_source(source: &Path) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(source).map_err(|e| {
        format!(
            "cannot read POLICY_FILE {}: {e}. The installer runs as SYSTEM: a network \
             share must be readable by the computer account (Domain Computers).",
            source.display()
        )
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_READ)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read POLICY_FILE {}: {e}", source.display()))?;
    super::validate(&bytes)
        .map_err(|_| format!("invalid managed settings file: {}", source.display()))?;
    Ok(bytes)
}

fn io(context: &str, path: &Path, e: std::io::Error) -> String {
    format!("{context} {}: {e}", path.display())
}

/// Dossier prêt et sûr : créé, gardé (et ses droits réappliqués) ou remplacé.
fn prepare_dir(dir: &Path, stamp: &str, ops: &DirOps) -> Result<FolderOutcome, String> {
    match std::fs::symlink_metadata(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            (ops.create)(dir).map_err(|e| io("cannot create", dir, e))?;
            return Ok(FolderOutcome::Created);
        }
        Err(e) => return Err(io("cannot inspect", dir, e)),
        Ok(_) => {}
    }
    if (ops.secure_if_trusted)(dir).map_err(|e| io("cannot secure", dir, e))? {
        return Ok(FolderOutcome::Kept);
    }
    let name = format!(
        "{}.untrusted-{stamp}",
        dir.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Syntheo")
    );
    let aside = dir.with_file_name(name);
    // Le renommage déplace le lien lui-même, jamais sa cible.
    std::fs::rename(dir, &aside).map_err(|e| io("cannot move aside", dir, e))?;
    (ops.create)(dir).map_err(|e| io("cannot create", dir, e))?;
    Ok(FolderOutcome::ReplacedUntrusted(aside))
}

/// Retire une entrée sans suivre de lien.
fn remove_entry(path: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {
            std::fs::remove_dir_all(path)
        }
        Ok(_) => std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path)),
    }
}

fn write_policy(dir: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let tmp = dir.join(TMP_NAME);
    remove_entry(&tmp).map_err(|e| io("cannot remove", &tmp, e))?;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| io("cannot write", &tmp, e))?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|e| io("cannot write", &tmp, e))?;
    drop(file);
    let target = dir.join(FILE_NAME);
    // Un lien à la place du fichier est retiré, jamais suivi.
    if std::fs::symlink_metadata(&target).is_ok_and(|m| !m.is_file()) {
        remove_entry(&target).map_err(|e| io("cannot remove", &target, e))?;
    }
    std::fs::rename(&tmp, &target).map_err(|e| io("cannot replace", &target, e))
}

/// Installation, réparation ou mise à jour. Sans `source`, un fichier déjà
/// en place est gardé tel quel.
pub fn install_into(
    dir: &Path,
    source: Option<&Path>,
    stamp: &str,
    ops: &DirOps,
) -> Result<InstallOutcome, String> {
    let bytes = source.map(read_source).transpose()?;
    let folder = prepare_dir(dir, stamp, ops)?;
    if let Some(bytes) = &bytes {
        write_policy(dir, bytes)?;
    }
    Ok(InstallOutcome {
        folder,
        policy_written: bytes.is_some(),
    })
}

/// Désinstallation : seul notre dossier est retiré, sans suivre de lien.
pub fn remove_from(dir: &Path, ops: &DirOps) -> Result<RemoveOutcome, String> {
    match std::fs::symlink_metadata(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(RemoveOutcome::Absent),
        Err(e) => return Err(io("cannot inspect", dir, e)),
        Ok(_) => {}
    }
    if !(ops.is_trusted)(dir).map_err(|e| io("cannot inspect", dir, e))? {
        return Ok(RemoveOutcome::LeftUntrusted);
    }
    // remove_dir_all ne suit pas les liens qu'il rencontre.
    std::fs::remove_dir_all(dir).map_err(|e| io("cannot remove", dir, e))?;
    Ok(RemoveOutcome::Removed)
}

/// `AAAAMMJJ-HHMMSS` en UTC, pour nommer un dossier mis de côté.
pub(super) fn utc_stamp(unix_secs: u64) -> String {
    let days = (unix_secs / 86_400) as i64;
    let rem = unix_secs % 86_400;
    // Jours civils depuis 1970-01-01 (algorithme de H. Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}{month:02}{day:02}-{:02}{:02}{:02}",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

fn machine_dir() -> Result<PathBuf, String> {
    super::machine::platform_path()
        .and_then(|path| path.parent().map(Path::to_path_buf))
        .ok_or_else(|| "no machine policy location on this system".to_string())
}

#[cfg(any(unix, windows))]
fn now_stamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    utc_stamp(secs)
}

/// `--install-machine-policy [fichier]` : dossier machine sûr, et politique
/// validée puis copiée quand un fichier est donné.
#[cfg(any(unix, windows))]
pub fn install_machine_policy(source: Option<&Path>) -> Result<InstallOutcome, String> {
    install_into(
        &machine_dir()?,
        source,
        &now_stamp(),
        &super::install_platform::OPS,
    )
}

/// `--remove-machine-policy` : retire notre dossier machine.
#[cfg(any(unix, windows))]
pub fn remove_machine_policy() -> Result<RemoveOutcome, String> {
    remove_from(&machine_dir()?, &super::install_platform::OPS)
}
