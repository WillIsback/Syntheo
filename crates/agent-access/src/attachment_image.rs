//! Lecture d'une image jointe à une réunion par le CLI et le MCP (issue 833).
//!
//! L'identifiant est celui de l'adresse `attachment://<identifiant>` du
//! Markdown rendu aux agents : le nom du fichier joint, encodé en pourcentage.
//! Il est décodé une fois puis refusé s'il pourrait sortir du dossier des
//! pièces jointes (séparateur, `.`/`..`, caractère de contrôle). La pièce doit
//! être cataloguée pour cette réunion, non supprimée, et la réunion non
//! supprimée. Le fichier est lu sous `sessions/…/<réunion>/attachments`, sans
//! suivre de lien, fichier ordinaire seulement, et sa taille est bornée. Seuls
//! les formats PNG, JPEG, GIF et WebP, reconnus sur les octets, sont rendus.
//! Aucun message d'erreur ne contient de chemin.

use std::io::Read;
use std::path::Path;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Error, Result};

/// Taille maximale d'une image rendue.
pub const MAX_ATTACHMENT_IMAGE_BYTES: u64 = 16 * 1024 * 1024;

const ATTACHMENT_PREFIX: &str = "attachment://";
const ATTACHMENTS_DIR: &str = "attachments";
const SESSIONS_DIR: &str = "sessions";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub struct GetMeetingAttachmentInput {
    #[schemars(description = "Meeting id from list_meetings")]
    pub meeting_id: String,
    #[schemars(
        description = "Image identifier from ![alt](attachment://<identifier>) in a note or summary, copied as written (percent-encoded). The attachment:// prefix is optional."
    )]
    pub attachment_id: String,
}

/// Description de l'image rendue, sans ses octets ni aucun chemin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct MeetingAttachmentInfo {
    /// Identifiant décodé (nom du fichier joint).
    pub attachment_id: String,
    pub mime_type: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeetingAttachmentImage {
    /// Identifiant décodé (nom du fichier joint).
    pub attachment_id: String,
    pub mime_type: &'static str,
    pub bytes: Vec<u8>,
}

impl MeetingAttachmentImage {
    pub fn info(&self) -> MeetingAttachmentInfo {
        MeetingAttachmentInfo {
            attachment_id: self.attachment_id.clone(),
            mime_type: self.mime_type.to_string(),
            size_bytes: self.bytes.len() as u64,
        }
    }
}

fn invalid_id() -> Error {
    Error::Invalid(
        "Invalid attachment identifier: copy it from ![alt](attachment://<identifier>)".into(),
    )
}

fn not_found() -> Error {
    Error::NotFound("attachment".into())
}

fn hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Identifiant décodé, ou refus : décodage strict (un `%` non suivi de deux
/// chiffres hexadécimaux est refusé), UTF-8, puis un seul nom de fichier.
pub fn decode_attachment_id(raw: &str) -> Result<String> {
    let raw = raw.trim();
    let raw = raw.strip_prefix(ATTACHMENT_PREFIX).unwrap_or(raw);
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let high = bytes.get(index + 1).copied().and_then(hex);
            let low = bytes.get(index + 2).copied().and_then(hex);
            let (Some(high), Some(low)) = (high, low) else {
                return Err(invalid_id());
            };
            decoded.push(high * 16 + low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    let name = String::from_utf8(decoded).map_err(|_| invalid_id())?;
    let forbidden =
        |c: char| c == '/' || c == '\\' || c.is_control() || (cfg!(windows) && c == ':');
    if name.is_empty() || name == "." || name == ".." || name.contains(forbidden) {
        return Err(invalid_id());
    }
    Ok(name)
}

/// Format d'image lu sur les premiers octets.
pub fn image_mime_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

async fn is_cataloged(pool: &sqlx::SqlitePool, meeting_id: &str, name: &str) -> Result<bool> {
    let relative_path = format!("{ATTACHMENTS_DIR}/{name}");
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
           SELECT 1 FROM session_attachments a
           JOIN sessions s ON s.id = a.session_id
           LEFT JOIN attachment_local_state l ON l.attachment_id = a.id
           WHERE a.session_id = ?1
             AND a.deleted_at IS NULL
             AND s.deleted_at IS NULL
             AND (a.relative_path = ?2 OR l.relative_path = ?2))",
    )
    .bind(meeting_id)
    .bind(relative_path)
    .fetch_one(pool)
    .await
    .map_err(|source| Error::Database {
        action: "load meeting attachment",
        source,
    })
}

// Lecture confinée, sans chemin dans l'erreur rendue.
fn read_confined(vault_base: &Path, meeting_id: &str, name: &str) -> Result<Vec<u8>> {
    let sessions = vault_base.join(SESSIONS_DIR);
    let session_dir = syntheo_storage::session_tree::find_session_dir(&sessions, meeting_id)
        .map_err(|_| not_found())?;
    let path =
        syntheo_storage::safe_path::resolve_under_base(&session_dir.join(ATTACHMENTS_DIR), name)
            .map_err(|_| not_found())?;
    // Un tube nommé bloquerait l'ouverture : seul un fichier ordinaire est
    // ouvert, contrôlé avant et sur le descripteur, sans suivre de lien.
    let regular = std::fs::symlink_metadata(&path).map_err(|_| not_found())?;
    if !regular.file_type().is_file() {
        return Err(not_found());
    }
    let file =
        syntheo_storage::safe_path::open_no_follow(&path, std::fs::OpenOptions::new().read(true))
            .map_err(|_| not_found())?;
    let metadata = file.metadata().map_err(|_| not_found())?;
    if !metadata.is_file() {
        return Err(not_found());
    }
    let too_large = || {
        Error::Invalid(format!(
            "Attachment image is larger than {} MiB",
            MAX_ATTACHMENT_IMAGE_BYTES / (1024 * 1024)
        ))
    };
    if metadata.len() > MAX_ATTACHMENT_IMAGE_BYTES {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    file.take(MAX_ATTACHMENT_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| not_found())?;
    if bytes.len() as u64 > MAX_ATTACHMENT_IMAGE_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

/// Image jointe `attachment_id` de la réunion `meeting_id`, lue sous
/// `vault_base` (le dossier de données de Syntheo, qui contient `app.db`).
pub async fn read_meeting_attachment_image(
    pool: &sqlx::SqlitePool,
    vault_base: &Path,
    input: GetMeetingAttachmentInput,
) -> Result<MeetingAttachmentImage> {
    let meeting_id = input.meeting_id.trim().to_string();
    if uuid::Uuid::try_parse(&meeting_id).is_err() {
        return Err(Error::NotFound("meeting".into()));
    }
    let name = decode_attachment_id(&input.attachment_id)?;
    if !is_cataloged(pool, &meeting_id, &name).await? {
        return Err(not_found());
    }
    let base = vault_base.to_path_buf();
    let (id, file) = (meeting_id.clone(), name.clone());
    let bytes = tokio::task::spawn_blocking(move || read_confined(&base, &id, &file))
        .await
        .map_err(|_| not_found())??;
    let mime_type = image_mime_type(&bytes)
        .ok_or_else(|| Error::Invalid("Attachment is not a PNG, JPEG, GIF or WebP image".into()))?;
    Ok(MeetingAttachmentImage {
        attachment_id: name,
        mime_type,
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MEETING: &str = "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c";
    const OTHER: &str = "1c9d3b8f-4a5e-4f6b-8c7d-8e9f0a1b2c3d";
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfictif";

    struct Fixture {
        _dir: tempfile::TempDir,
        base: std::path::PathBuf,
        db: syntheo_db_core::Db,
    }

    impl Fixture {
        fn attachments(&self, meeting: &str) -> std::path::PathBuf {
            self.base.join("sessions").join(meeting).join("attachments")
        }

        async fn catalog(&self, meeting: &str, name: &str, deleted: bool) {
            sqlx::query(
                "INSERT INTO session_attachments (id, session_id, filename, relative_path, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .bind(format!("{meeting}:{name}"))
            .bind(meeting)
            .bind(name)
            .bind(format!("attachments/{name}"))
            .bind(deleted.then_some("2026-12-01T00:00:00Z"))
            .execute(self.db.pool())
            .await
            .unwrap();
        }

        async fn read(&self, meeting: &str, id: &str) -> Result<MeetingAttachmentImage> {
            read_meeting_attachment_image(
                self.db.pool(),
                &self.base,
                GetMeetingAttachmentInput {
                    meeting_id: meeting.into(),
                    attachment_id: id.into(),
                },
            )
            .await
        }
    }

    async fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let db = syntheo_db_core::Db::connect_memory_plain().await.unwrap();
        syntheo_db_app::prepare_schema(&db).await.unwrap();
        for id in [MEETING, OTHER] {
            sqlx::query(
                "INSERT INTO sessions (id, title, started_at) VALUES (?, 'Revue', '2026-12-01')",
            )
            .bind(id)
            .execute(db.pool())
            .await
            .unwrap();
        }
        let fixture = Fixture {
            _dir: dir,
            base,
            db,
        };
        for id in [MEETING, OTHER] {
            std::fs::create_dir_all(fixture.attachments(id)).unwrap();
        }
        fixture
    }

    fn message(error: Error) -> String {
        error.to_string()
    }

    #[tokio::test]
    async fn reads_the_exact_bytes_of_a_cataloged_image() {
        let f = fixture().await;
        std::fs::write(f.attachments(MEETING).join("capture 1.png"), PNG).unwrap();
        f.catalog(MEETING, "capture 1.png", false).await;

        for id in [
            "capture%201.png",
            "attachment://capture%201.png",
            "capture 1.png",
        ] {
            let image = f.read(MEETING, id).await.unwrap();
            assert_eq!(image.bytes, PNG);
            assert_eq!(image.mime_type, "image/png");
            assert_eq!(image.attachment_id, "capture 1.png");
        }
    }

    #[tokio::test]
    async fn another_meeting_deleted_or_uncataloged_attachments_are_not_found() {
        let f = fixture().await;
        std::fs::write(f.attachments(OTHER).join("autre.png"), PNG).unwrap();
        f.catalog(OTHER, "autre.png", false).await;
        std::fs::write(f.attachments(MEETING).join("supprimee.png"), PNG).unwrap();
        f.catalog(MEETING, "supprimee.png", true).await;
        std::fs::write(f.attachments(MEETING).join("orpheline.png"), PNG).unwrap();
        f.catalog(MEETING, "absente.png", false).await;

        for id in ["autre.png", "supprimee.png", "orpheline.png", "absente.png"] {
            let error = message(f.read(MEETING, id).await.unwrap_err());
            assert_eq!(error, "attachment not found", "{id}");
        }
        assert_eq!(
            message(f.read("../x", "autre.png").await.unwrap_err()),
            "meeting not found"
        );
    }

    #[tokio::test]
    async fn forged_identifiers_are_refused_without_a_path() {
        let f = fixture().await;
        for id in [
            "../autre.png",
            "..",
            "%2e%2e",
            "%2e%2e%2fapp.db",
            "a%2Fb.png",
            "a%5Cb.png",
            "a%00.png",
            "%zz.png",
            "%C3.png",
            "",
        ] {
            let error = message(f.read(MEETING, id).await.unwrap_err());
            assert!(
                error.starts_with("Invalid attachment identifier"),
                "{id}: {error}"
            );
            assert!(!error.contains(f.base.to_str().unwrap()));
        }
    }

    #[tokio::test]
    async fn a_non_image_or_a_link_is_refused() {
        let f = fixture().await;
        std::fs::write(f.attachments(MEETING).join("compte-rendu.pdf"), b"%PDF-1.7").unwrap();
        f.catalog(MEETING, "compte-rendu.pdf", false).await;
        let error = message(f.read(MEETING, "compte-rendu.pdf").await.unwrap_err());
        assert_eq!(error, "Attachment is not a PNG, JPEG, GIF or WebP image");

        #[cfg(unix)]
        {
            let outside = f.base.join("secret.png");
            std::fs::write(&outside, PNG).unwrap();
            std::os::unix::fs::symlink(&outside, f.attachments(MEETING).join("lien.png")).unwrap();
            f.catalog(MEETING, "lien.png", false).await;
            let error = message(f.read(MEETING, "lien.png").await.unwrap_err());
            assert_eq!(error, "attachment not found");
        }
    }

    #[test]
    fn decoding_matches_the_shared_encoder_cases() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../packages/editor/src/attachment-image-cases.json"
        ))
        .unwrap();
        for case in cases {
            let id = case["id"].as_str().unwrap();
            let encoded = case["encoded"].as_str().unwrap();
            match decode_attachment_id(encoded) {
                Ok(decoded) => assert_eq!(decoded, id, "{}", case["name"]),
                // Un nom que la lecture refuse (séparateur, contrôle) ne peut
                // pas désigner un fichier du dossier des pièces jointes.
                Err(_) => assert!(
                    id.contains(['/', '\\']) || id.chars().any(char::is_control) || id == "..",
                    "{}",
                    case["name"]
                ),
            }
        }
    }

    #[test]
    fn image_formats_are_read_from_bytes() {
        assert_eq!(image_mime_type(PNG), Some("image/png"));
        assert_eq!(
            image_mime_type(&[0xFF, 0xD8, 0xFF, 0xE0]),
            Some("image/jpeg")
        );
        assert_eq!(image_mime_type(b"GIF89a.."), Some("image/gif"));
        assert_eq!(image_mime_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(image_mime_type(b"<svg/>"), None);
    }
}
