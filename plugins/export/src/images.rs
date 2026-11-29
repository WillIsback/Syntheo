// Images jointes du mémo et de la synthèse (issue 807), lues dans le dossier
// `attachments/` de la session par `read` (en pratique fs-sync). Pièce
// absente, illisible, qui n'est pas un fichier ordinaire ou plus grosse que
// le budget restant (jamais chargée en mémoire) : son texte alternatif. Sans
// session : aucune image, rien n'est lu.

use syntheo_export_core::{ExportImages, ExportInput, collect_export_images};

pub(crate) fn read_session_images<E: std::fmt::Display>(
    input: &ExportInput,
    session_id: Option<&str>,
    read: impl Fn(&str, &str, u64) -> Result<Option<Vec<u8>>, E>,
) -> ExportImages {
    let Some(session_id) = session_id.filter(|id| !id.is_empty()) else {
        return ExportImages::new();
    };
    collect_export_images(input, |attachment_id, max_bytes| {
        match read(
            session_id,
            attachment_id,
            u64::try_from(max_bytes).unwrap_or(u64::MAX),
        ) {
            Ok(Some(bytes)) => Some(bytes),
            Ok(None) => {
                eprintln!("[export] attachment image over the budget left as alt text");
                None
            }
            Err(error) => {
                eprintln!("[export] attachment image unreadable: {error}");
                None
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use syntheo_export_core::{ExportInput, MAX_TOTAL_IMAGE_BYTES};
    use tauri_plugin_fs_sync::FsSyncCore;

    use super::read_session_images;

    const WIDE_PNG: &[u8] = include_bytes!("../../../crates/export-core/tests/fixtures/wide.png");
    const DOT_GIF: &[u8] = include_bytes!("../../../crates/export-core/tests/fixtures/dot.gif");
    const SESSION: &str = "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c";

    fn input(md: &str) -> ExportInput {
        ExportInput {
            enhanced_md: md.to_string(),
            memo_md: Some("![m](attachment://memo.gif)".to_string()),
            transcript: None,
            metadata: None,
            labels: None,
        }
    }

    fn ids(images: &syntheo_export_core::ExportImages) -> Vec<&str> {
        images.attachment_ids().collect()
    }

    // Sans session (ou vide), rien n'est lu : l'image reste son texte.
    #[test]
    fn without_a_session_nothing_is_read() {
        for session in [None, Some("")] {
            let calls = RefCell::new(0);
            let images =
                read_session_images(&input("![a](attachment://a.png)"), session, |_, _, _| {
                    *calls.borrow_mut() += 1;
                    Ok::<_, String>(Some(WIDE_PNG.to_vec()))
                });
            assert!(images.is_empty());
            assert_eq!(*calls.borrow(), 0);
        }
    }

    // Le lecteur reçoit la session, l'identifiant décodé et le budget restant ;
    // une erreur ou un dépassement laissent le texte alternatif, sans arrêter
    // la lecture des pièces suivantes.
    #[test]
    fn reader_gets_session_id_and_budget_and_errors_are_alt_text() {
        let asked = RefCell::new(Vec::new());
        let images = read_session_images(
            &input(
                "![a](attachment://a%20b.png)\n\n![x](attachment://erreur.png)\n\n![g](attachment://gros.png)",
            ),
            Some(SESSION),
            |session, id, max| {
                asked
                    .borrow_mut()
                    .push((session.to_string(), id.to_string(), max));
                match id {
                    "erreur.png" => Err("illisible".to_string()),
                    "gros.png" => Ok(None),
                    "memo.gif" => Ok(Some(DOT_GIF.to_vec())),
                    _ => Ok(Some(WIDE_PNG.to_vec())),
                }
            },
        );
        assert_eq!(ids(&images), vec!["memo.gif", "a b.png"]);
        let budget = MAX_TOTAL_IMAGE_BYTES as u64;
        let after_memo = budget - DOT_GIF.len() as u64;
        let after_both = after_memo - WIDE_PNG.len() as u64;
        assert_eq!(
            *asked.borrow(),
            vec![
                (SESSION.to_string(), "memo.gif".to_string(), budget),
                (SESSION.to_string(), "a b.png".to_string(), after_memo),
                (SESSION.to_string(), "erreur.png".to_string(), after_both),
                (SESSION.to_string(), "gros.png".to_string(), after_both),
            ]
        );
    }

    // Avec le vrai lecteur de fs-sync sur un coffre temporaire : pièce lue,
    // pièce absente, dossier au nom d'une pièce, session invalide.
    #[test]
    fn reads_attachments_through_fs_sync() {
        let vault = tempfile::tempdir().unwrap();
        let attachments = vault
            .path()
            .join("sessions")
            .join(SESSION)
            .join("attachments");
        std::fs::create_dir_all(attachments.join("dossier.png")).unwrap();
        std::fs::write(attachments.join("capture 1.png"), WIDE_PNG).unwrap();
        std::fs::write(attachments.join("memo.gif"), DOT_GIF).unwrap();
        let core = FsSyncCore::new(vault.path().to_path_buf());
        let read =
            |session: &str, id: &str, max: u64| core.attachment_read_at_most(session, id, max);
        let md = "![c](attachment://capture%201.png)\n\n![d](attachment://dossier.png)\n\n![x](attachment://absente.png)";

        let images = read_session_images(&input(md), Some(SESSION), read);
        assert_eq!(ids(&images), vec!["memo.gif", "capture 1.png"]);
        assert_eq!(images.total_bytes(), WIDE_PNG.len() + DOT_GIF.len());

        let images = read_session_images(&input(md), Some("../sessions"), read);
        assert!(images.is_empty());
    }
}
