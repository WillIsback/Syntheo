// Images jointes d'un export Markdown ou Org (issue 832). Le texte reçu de
// l'interface porte, à la place de chaque image jointe, un repère
// `\u{E002}<rang>\u{E003}` qui renvoie à `ExportImageSlot`. Chaque pièce
// lisible est copiée telle quelle (format lu sur ses octets) dans un dossier
// voisin du fichier exporté, `<nom sans extension>_images`, et le repère
// devient un lien relatif ; une pièce absente, illisible ou d'un format
// inconnu laisse son rendu sans image (`fallback`).
//
// Le dossier est dérivé ici du chemin déjà autorisé, jamais reçu de
// l'interface. Il est toujours neuf : `create_dir` refuse un dossier, un
// fichier ou un lien existant à ce nom, et l'on essaie alors `_images-2`,
// `_images-3`… Les fichiers y sont créés en `create_new`. Aucun dossier n'est
// créé sans image à y écrire, ni pour un export `.txt`.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fmt::Display;
use std::io::Write;
use std::path::{Path, PathBuf};

use syntheo_export_core::{ExportImageSlot, ImageFormat, MAX_TOTAL_IMAGE_BYTES};

const SLOT_OPEN: char = '\u{E002}';
const SLOT_CLOSE: char = '\u{E003}';
const MAX_FOLDER_ATTEMPTS: u32 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TextFormat {
    Markdown,
    Org,
    Plain,
}

impl TextFormat {
    pub(crate) fn of(path: &Path) -> Self {
        let extension = path
            .extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase);
        match extension.as_deref() {
            Some("md") => Self::Markdown,
            Some("org") => Self::Org,
            _ => Self::Plain,
        }
    }
}

// Dossier et fichiers écrits, à retirer si l'export lui-même échoue.
#[derive(Debug, Default)]
pub(crate) struct WrittenImages {
    folder: Option<PathBuf>,
    files: Vec<PathBuf>,
}

impl WrittenImages {
    // Lu par les tests seuls : `discard` lit le champ directement.
    #[cfg(test)]
    pub(crate) fn folder(&self) -> Option<&Path> {
        self.folder.as_deref()
    }

    // Retire seulement ce qui a été créé ici : jamais `remove_dir_all`.
    pub(crate) fn discard(self) {
        for file in &self.files {
            let _ = std::fs::remove_file(file);
        }
        if let Some(folder) = &self.folder {
            let _ = std::fs::remove_dir(folder);
        }
    }
}

// Dossier neuf voisin de `export_path`, et son nom (UTF-8, pour le lien).
fn create_images_folder(export_path: &Path) -> Option<(PathBuf, String)> {
    let parent = export_path.parent()?;
    let stem = export_path.file_stem()?;
    for attempt in 1..=MAX_FOLDER_ATTEMPTS {
        let mut name = OsString::from(stem);
        name.push("_images");
        if attempt > 1 {
            name.push(format!("-{attempt}"));
        }
        let Some(utf8) = name.to_str().map(str::to_string) else {
            eprintln!("[export] export file name is not valid UTF-8: images left as alt text");
            return None;
        };
        let folder = parent.join(&name);
        match std::fs::create_dir(&folder) {
            Ok(()) => return Some((folder, utf8)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => {
                eprintln!("[export] failed to create the images folder: {error}");
                return None;
            }
        }
    }
    eprintln!("[export] no free images folder name: images left as alt text");
    None
}

fn write_new_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    if written.is_err() {
        drop(file);
        let _ = std::fs::remove_file(path);
    }
    written
}

// Destination d'image Markdown entre chevrons : `<`, `>` et `\` y demandent
// un échappement (CommonMark), et `|` couperait une cellule de tableau (GFM).
fn markdown_destination(relative: &str) -> String {
    let mut out = String::with_capacity(relative.len() + 2);
    out.push('<');
    for c in relative.chars() {
        if matches!(c, '<' | '>' | '\\' | '|') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('>');
    out
}

// Lien Org : les crochets y sont échappés par une barre oblique.
fn org_destination(relative: &str) -> String {
    let mut out = String::with_capacity(relative.len());
    for c in relative.chars() {
        if matches!(c, '[' | ']') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

fn link(format: TextFormat, slot: &ExportImageSlot, relative: &str) -> String {
    match format {
        TextFormat::Markdown => format!("![{}]({})", slot.fallback, markdown_destination(relative)),
        TextFormat::Org => format!("[[file:{}]]", org_destination(relative)),
        TextFormat::Plain => slot.fallback.clone(),
    }
}

// Remplace chaque repère bien formé dont le rang est connu ; tout autre
// caractère est recopié.
fn fill_slots(content: &str, rendered: &[String]) -> String {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    while let Some(open) = rest.find(SLOT_OPEN) {
        out.push_str(&rest[..open]);
        let after = &rest[open + SLOT_OPEN.len_utf8()..];
        let digits = after.len() - after.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let closed = digits > 0 && after[digits..].starts_with(SLOT_CLOSE);
        let replacement = closed
            .then(|| after[..digits].parse::<usize>().ok())
            .flatten()
            .and_then(|index| rendered.get(index));
        match replacement {
            Some(text) => {
                out.push_str(text);
                rest = &after[digits + SLOT_CLOSE.len_utf8()..];
            }
            None => {
                out.push(SLOT_OPEN);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Écrit les images lisibles à côté de `export_path` et renvoie le texte aux
/// repères remplacés. `read` reçoit l'identifiant de la pièce et la taille
/// maximale à lire ; `Ok(None)` (trop grosse) ou une erreur laissent le
/// rendu sans image. Une même pièce citée plusieurs fois n'est écrite qu'une
/// fois.
pub(crate) fn resolve_image_slots<E: Display>(
    export_path: &Path,
    format: TextFormat,
    content: &str,
    slots: &[ExportImageSlot],
    read: impl Fn(&str, u64) -> Result<Option<Vec<u8>>, E>,
) -> (String, WrittenImages) {
    let mut written = WrittenImages::default();
    let mut folder_name: Option<String> = None;
    let mut folder_failed = format == TextFormat::Plain;
    let mut by_attachment: HashMap<&str, Option<String>> = HashMap::new();
    let mut rendered = Vec::with_capacity(slots.len());

    for slot in slots {
        if folder_failed {
            rendered.push(slot.fallback.clone());
            continue;
        }
        if let Some(known) = by_attachment.get(slot.attachment_id.as_str()) {
            rendered.push(match known {
                Some(relative) => link(format, slot, relative),
                None => slot.fallback.clone(),
            });
            continue;
        }
        let bytes = match read(&slot.attachment_id, MAX_TOTAL_IMAGE_BYTES as u64) {
            Ok(Some(bytes)) => Some(bytes),
            Ok(None) => {
                eprintln!("[export] attachment image too large: left as alt text");
                None
            }
            Err(error) => {
                eprintln!("[export] attachment image unreadable: {error}");
                None
            }
        };
        let image = bytes.and_then(|bytes| ImageFormat::detect(&bytes).map(|kind| (bytes, kind)));
        let Some((bytes, kind)) = image else {
            by_attachment.insert(&slot.attachment_id, None);
            rendered.push(slot.fallback.clone());
            continue;
        };
        if written.folder.is_none() {
            match create_images_folder(export_path) {
                Some((folder, name)) => {
                    written.folder = Some(folder);
                    folder_name = Some(name);
                }
                None => {
                    folder_failed = true;
                    rendered.push(slot.fallback.clone());
                    continue;
                }
            }
        }
        let (Some(folder), Some(name)) = (written.folder.as_ref(), folder_name.as_ref()) else {
            rendered.push(slot.fallback.clone());
            continue;
        };
        let file_name = format!("image-{}.{}", written.files.len() + 1, kind.extension());
        let path = folder.join(&file_name);
        match write_new_file(&path, &bytes) {
            Ok(()) => {
                written.files.push(path);
                let relative = format!("{name}/{file_name}");
                rendered.push(link(format, slot, &relative));
                by_attachment.insert(&slot.attachment_id, Some(relative));
            }
            Err(error) => {
                eprintln!("[export] failed to write an attachment image: {error}");
                by_attachment.insert(&slot.attachment_id, None);
                rendered.push(slot.fallback.clone());
            }
        }
    }

    (fill_slots(content, &rendered), written)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    const WIDE_PNG: &[u8] = include_bytes!("../../../crates/export-core/tests/fixtures/wide.png");
    const DOT_GIF: &[u8] = include_bytes!("../../../crates/export-core/tests/fixtures/dot.gif");

    fn slot(id: &str, fallback: &str) -> ExportImageSlot {
        ExportImageSlot {
            attachment_id: id.to_string(),
            fallback: fallback.to_string(),
        }
    }

    fn mark(index: usize) -> String {
        format!("{SLOT_OPEN}{index}{SLOT_CLOSE}")
    }

    fn reader(id: &str, _max: u64) -> Result<Option<Vec<u8>>, String> {
        match id {
            "plan.png" => Ok(Some(WIDE_PNG.to_vec())),
            "dot.gif" => Ok(Some(DOT_GIF.to_vec())),
            "texte.png" => Ok(Some(b"pas une image".to_vec())),
            "gros.png" => Ok(None),
            _ => Err("absente".to_string()),
        }
    }

    fn export_in(dir: &tempfile::TempDir, name: &str) -> PathBuf {
        dir.path().join(name)
    }

    #[test]
    fn markdown_images_are_written_next_to_the_export() {
        let dir = tempfile::tempdir().unwrap();
        let path = export_in(&dir, "Revue projet.md");
        let content = format!("A {}\n\nB {}\n\nC {}", mark(0), mark(1), mark(2));
        let slots = [
            slot("plan.png", "Plan \\[v2\\]"),
            slot("dot.gif", ""),
            slot("plan.png", "encore"),
        ];

        let (text, written) =
            resolve_image_slots(&path, TextFormat::Markdown, &content, &slots, reader);

        assert_eq!(
            text,
            "A ![Plan \\[v2\\]](<Revue projet_images/image-1.png>)\n\n\
             B ![](<Revue projet_images/image-2.gif>)\n\n\
             C ![encore](<Revue projet_images/image-1.png>)"
        );
        let folder = dir.path().join("Revue projet_images");
        assert_eq!(written.folder(), Some(folder.as_path()));
        assert_eq!(std::fs::read(folder.join("image-1.png")).unwrap(), WIDE_PNG);
        assert_eq!(std::fs::read(folder.join("image-2.gif")).unwrap(), DOT_GIF);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 2);
    }

    #[test]
    fn org_images_are_file_links() {
        let dir = tempfile::tempdir().unwrap();
        let path = export_in(&dir, "Note [brouillon].org");
        let (text, _) = resolve_image_slots(
            &path,
            TextFormat::Org,
            &mark(0),
            &[slot("plan.png", "Plan")],
            reader,
        );
        assert_eq!(text, "[[file:Note \\[brouillon\\]_images/image-1.png]]");
        assert!(
            dir.path()
                .join("Note [brouillon]_images/image-1.png")
                .is_file()
        );
    }

    #[test]
    fn unreadable_images_keep_their_alt_text_and_create_no_folder() {
        let dir = tempfile::tempdir().unwrap();
        let path = export_in(&dir, "Note.md");
        let content = format!("{} {} {}", mark(0), mark(1), mark(2));
        let slots = [
            slot("absente.png", "a"),
            slot("gros.png", "b"),
            slot("texte.png", "c"),
        ];

        let (text, written) =
            resolve_image_slots(&path, TextFormat::Markdown, &content, &slots, reader);

        assert_eq!(text, "a b c");
        assert!(written.folder().is_none());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn plain_text_reads_nothing_and_creates_no_folder() {
        let dir = tempfile::tempdir().unwrap();
        let calls = RefCell::new(0);
        let (text, written) = resolve_image_slots(
            &export_in(&dir, "Note.txt"),
            TextFormat::Plain,
            &mark(0),
            &[slot("plan.png", "Plan")],
            |id, max| {
                *calls.borrow_mut() += 1;
                reader(id, max)
            },
        );
        assert_eq!(text, "Plan");
        assert_eq!(*calls.borrow(), 0);
        assert!(written.folder().is_none());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    // Un dossier, un fichier ou un lien déjà présent au nom attendu n'est
    // jamais suivi ni complété : un nom suffixé est pris.
    #[test]
    fn an_existing_folder_file_or_link_is_never_reused() {
        let dir = tempfile::tempdir().unwrap();
        let path = export_in(&dir, "Note.md");
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Note_images")).unwrap();
        std::fs::write(dir.path().join("Note_images-2"), b"x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), dir.path().join("Note_images-3")).unwrap();
        #[cfg(not(unix))]
        std::fs::create_dir(dir.path().join("Note_images-3")).unwrap();

        let (text, written) = resolve_image_slots(
            &path,
            TextFormat::Markdown,
            &mark(0),
            &[slot("plan.png", "Plan")],
            reader,
        );

        assert_eq!(text, "![Plan](<Note_images-4/image-1.png>)");
        assert_eq!(
            written.folder(),
            Some(dir.path().join("Note_images-4").as_path())
        );
        assert_eq!(
            std::fs::read_dir(dir.path().join("Note_images"))
                .unwrap()
                .count(),
            0
        );
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn discard_removes_only_what_was_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = export_in(&dir, "Note.md");
        let (_, written) = resolve_image_slots(
            &path,
            TextFormat::Markdown,
            &mark(0),
            &[slot("plan.png", "Plan")],
            reader,
        );
        written.discard();
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn malformed_or_unknown_marks_are_copied() {
        let rendered = vec!["X".to_string()];
        let text = format!(
            "{SLOT_OPEN}{SLOT_CLOSE} {SLOT_OPEN}9{SLOT_CLOSE} {SLOT_OPEN}0 {}",
            mark(0)
        );
        assert_eq!(
            fill_slots(&text, &rendered),
            format!("{SLOT_OPEN}{SLOT_CLOSE} {SLOT_OPEN}9{SLOT_CLOSE} {SLOT_OPEN}0 X")
        );
    }

    #[test]
    fn markdown_destination_escapes_angles() {
        assert_eq!(
            markdown_destination("a<b>\\c|d/e.png"),
            "<a\\<b\\>\\\\c\\|d/e.png>"
        );
    }

    #[test]
    fn format_follows_the_extension() {
        assert_eq!(TextFormat::of(Path::new("/x/a.MD")), TextFormat::Markdown);
        assert_eq!(TextFormat::of(Path::new("/x/a.org")), TextFormat::Org);
        assert_eq!(TextFormat::of(Path::new("/x/a.txt")), TextFormat::Plain);
    }
}
