//! `syntheo meetings attachment` (issue 833) : écrit dans un fichier une image
//! jointe à une réunion. La lecture est confinée par `agent-access` ; la
//! réponse ne donne ni le chemin du coffre ni celui du fichier écrit.

use std::path::Path;

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{Args, Result, db, output};

#[derive(Serialize)]
struct AttachmentWritten<'a> {
    attachment_id: &'a str,
    mime_type: &'a str,
    size_bytes: usize,
    sha256: String,
}

pub async fn run(
    args: &Args,
    meeting_id: String,
    attachment_id: String,
    path: &Path,
    force: bool,
    json: bool,
) -> Result<()> {
    let db = db::open(args).await?;
    let base = db::vault_base(args)?;
    let image = syntheo_agent_access::read_meeting_attachment_image(
        db.pool(),
        &base,
        syntheo_agent_access::GetMeetingAttachmentInput {
            meeting_id,
            attachment_id,
        },
    )
    .await?;
    output::write_file(&image.bytes, path, force)?;
    let written = AttachmentWritten {
        attachment_id: &image.attachment_id,
        mime_type: image.mime_type,
        size_bytes: image.bytes.len(),
        sha256: Sha256::digest(&image.bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
    };
    output::emit(&if json {
        output::json("meetings.attachment", &written, None)?
    } else {
        format!(
            "Wrote {} ({}, {} bytes)",
            written.attachment_id, written.mime_type, written.size_bytes
        )
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::{Args, Error, cli, run};

    const MEETING: &str = "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c";
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfictif";

    fn args(base: &std::path::Path, attachment_id: &str, output: std::path::PathBuf) -> Args {
        Args {
            base: Some(base.to_path_buf()),
            db_path: None,
            json: true,
            command: cli::Command::Meetings {
                source: cli::MeetingSource::Local,
                command: cli::MeetingCommand::Attachment {
                    id: MEETING.into(),
                    attachment_id: attachment_id.into(),
                    output,
                    force: false,
                },
            },
        }
    }

    // La commande lit sous `--base` (dossier de `app.db`), écrit les octets
    // tels quels, refuse d'écraser un fichier et n'expose aucun chemin.
    #[tokio::test]
    async fn writes_the_attachment_bytes_and_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let db = syntheo_db_core::Db::connect_local_plain(&base.join("app.db"))
            .await
            .unwrap();
        syntheo_db_app::prepare_schema(&db).await.unwrap();
        sqlx::query(
            "INSERT INTO sessions (id, title, started_at) VALUES (?, 'Revue', '2026-12-01')",
        )
        .bind(MEETING)
        .execute(db.pool())
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO session_attachments (id, session_id, filename, relative_path)
             VALUES ('a1', ?, 'plan v2.png', 'attachments/plan v2.png')",
        )
        .bind(MEETING)
        .execute(db.pool())
        .await
        .unwrap();
        let attachments = base.join("sessions").join(MEETING).join("attachments");
        std::fs::create_dir_all(&attachments).unwrap();
        std::fs::write(attachments.join("plan v2.png"), PNG).unwrap();
        drop(db);

        let output = base.join("copie.png");
        assert_eq!(
            run(args(&base, "plan%20v2.png", output.clone()))
                .await
                .unwrap(),
            0
        );
        assert_eq!(std::fs::read(&output).unwrap(), PNG);

        let again = run(args(&base, "plan%20v2.png", output.clone())).await;
        assert!(matches!(again, Err(Error::OutputExists(_))));

        let forged = run(args(&base, "..%2Fapp.db", base.join("x.png")))
            .await
            .unwrap_err()
            .to_string();
        assert!(!forged.contains(base.to_str().unwrap()), "{forged}");
        assert!(!base.join("x.png").exists());
    }
}
