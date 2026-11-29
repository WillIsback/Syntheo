// Lecture bornée d'une pièce jointe pour l'export PDF (issue 807).

use crate::{Error, FsSyncCore, Result, sanitize_filename};

impl FsSyncCore {
    // Lecture bornée (issue 807) : `None` quand la pièce dépasse `max_bytes`,
    // sans la charger en mémoire au-delà de cette limite.
    pub fn attachment_read_at_most(
        &self,
        session_id: &str,
        attachment_id: &str,
        max_bytes: u64,
    ) -> Result<Option<Vec<u8>>> {
        let session_dir = self.resolve_session_dir(session_id)?;
        let attachments_dir = session_dir.join("attachments");
        let safe_attachment_id = sanitize_filename(attachment_id)?;

        read_under_at_most(&attachments_dir, &safe_attachment_id, max_bytes)
    }
}

// Seul un fichier ordinaire est lu, contrôlé sur le descripteur ouvert (pas
// de course entre contrôle et lecture) : un tube nommé ou un périphérique
// déposé dans `attachments/` bloquerait l'export sans fin. La taille annoncée
// écarte tout de suite un gros fichier ; la lecture reste plafonnée à
// `max_bytes + 1` octets si le fichier grossit entre-temps.
fn read_under_at_most(
    dir: &std::path::Path,
    name: &str,
    max_bytes: u64,
) -> Result<Option<Vec<u8>>> {
    use std::io::Read;

    let file = open_regular_under(dir, name)?;
    if file.metadata()?.len() > max_bytes {
        return Ok(None);
    }
    let mut data = Vec::new();
    file.take(max_bytes.saturating_add(1))
        .read_to_end(&mut data)?;
    if data.len() as u64 > max_bytes {
        return Ok(None);
    }
    Ok(Some(data))
}

// Unix : ouvrir un tube nommé en lecture attend un écrivain. `O_NONBLOCK`
// rend l'ouverture immédiate, sans effet sur la lecture d'un fichier
// ordinaire ; `O_NOFOLLOW` garde la règle de `open_under_base` (le dernier
// composant n'est jamais un lien suivi, issue 428).
#[cfg(unix)]
fn open_regular_under(dir: &std::path::Path, name: &str) -> Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;

    let path = syntheo_storage::safe_path::resolve_under_base(dir, name)
        .map_err(|error| Error::from(std::io::Error::from(error)))?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|error| {
            if error.raw_os_error() == Some(libc::ELOOP) {
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    syntheo_storage::safe_path::SYMLINK_NOT_ALLOWED,
                )
            } else {
                error
            }
        })?;
    ensure_regular(file)
}

// Windows : un tube nommé n'existe pas dans un dossier ordinaire ; le type
// est contrôlé sur le handle ouvert.
#[cfg(not(unix))]
fn open_regular_under(dir: &std::path::Path, name: &str) -> Result<std::fs::File> {
    let file = syntheo_storage::safe_path::open_under_base(
        dir,
        name,
        std::fs::OpenOptions::new().read(true),
    )
    .map_err(|error| Error::from(std::io::Error::from(error)))?;
    ensure_regular(file)
}

fn ensure_regular(file: std::fs::File) -> Result<std::fs::File> {
    if file.metadata()?.is_file() {
        Ok(file)
    } else {
        Err(Error::from(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "attachment is not a regular file",
        )))
    }
}

#[cfg(test)]
mod tests;
