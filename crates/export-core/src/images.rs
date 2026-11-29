// Images jointes du PDF et de l'impression (issue 807).
//
// Le Markdown exporté désigne une image jointe par `attachment://<id>`, où
// l'identifiant est le nom du fichier dans `attachments/`, encodé en
// pourcentage (packages/editor/src/attachment-image.ts). Seules ces images
// entrent dans le PDF : une adresse distante, `file:` ou `data:` reste son
// texte alternatif. L'appelant lit les octets de chaque pièce ; ce module
// vérifie le format sur les octets et tient le budget total en octets, sans
// plafond de nombre.

use std::collections::HashSet;

use pulldown_cmark::{Event, Options, Parser, Tag};

pub const ATTACHMENT_IMAGE_PREFIX: &str = "attachment://";

/// Budget total des images d'un PDF, mémo et synthèse réunis. Une pièce
/// passe par l'IPC plafonnée à 4 Mo : une douzaine de photos lourdes tiennent.
pub const MAX_TOTAL_IMAGE_BYTES: usize = 48 * 1024 * 1024;

/// Formats que Typst décode et que l'éditeur accepte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Jpeg,
    Gif,
    Webp,
}

impl ImageFormat {
    /// Format lu sur les premiers octets, jamais sur le nom du fichier :
    /// Typst prend l'extension du nom virtuel avant le contenu.
    pub fn detect(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(Self::Jpeg)
        } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Gif => "gif",
            Self::Webp => "webp",
        }
    }
}

/// Identifiant d'une adresse `attachment://`, décodé comme le fait
/// `attachmentIdFromImageSrc` (decodeURIComponent), sinon `None`.
pub fn attachment_id_from_image_src(src: &str) -> Option<String> {
    let encoded = src.strip_prefix(ATTACHMENT_IMAGE_PREFIX)?;
    let id = decode_uri_component(encoded)?;
    // Garde de md2json (packages/editor/src/markdown.ts) : un identifiant est
    // un nom de fichier, jamais un chemin.
    if id.is_empty() || id.contains(['/', '\\', '\0']) || id == "." || id == ".." {
        return None;
    }
    Some(id)
}

// Même règle que `decodeURIComponent` : chaque `%XX` devient un octet, les
// autres caractères restent tels quels ; un `%` sans deux chiffres
// hexadécimaux ou une suite d'octets qui n'est pas de l'UTF-8 valide
// (tronquée, surlongue, demi-paire de substitution) fait échouer le tout.
fn decode_uri_component(encoded: &str) -> Option<String> {
    fn hex(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }

    let bytes = encoded.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let high = hex(*bytes.get(index + 1)?)?;
            let low = hex(*bytes.get(index + 2)?)?;
            decoded.push(high << 4 | low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

pub(crate) fn markdown_options() -> Options {
    let mut options = Options::empty();
    options.insert(Options::ENABLE_TABLES);
    options.insert(Options::ENABLE_STRIKETHROUGH);
    options.insert(Options::ENABLE_TASKLISTS);
    options
}

/// Identifiants des images jointes d'un Markdown, dans l'ordre, sans doublon.
pub fn attachment_image_ids(md: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    Parser::new_ext(md, markdown_options())
        .filter_map(|event| match event {
            Event::Start(Tag::Image { dest_url, .. }) => attachment_id_from_image_src(&dest_url),
            _ => None,
        })
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

/// Raison pour laquelle une image n'entre pas dans le PDF.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageRejection {
    UnsupportedFormat,
    OverBudget,
    AlreadyAdded,
}

#[derive(Debug, Clone)]
pub(crate) struct ExportImage {
    pub attachment_id: String,
    pub format: ImageFormat,
    pub bytes: Vec<u8>,
    // Déjà compilée seule par `collect_export_images` : pas de second essai.
    pub decodes: bool,
}

/// Images lues pour un export, par identifiant de pièce jointe.
#[derive(Debug, Clone, Default)]
pub struct ExportImages {
    entries: Vec<ExportImage>,
    total_bytes: usize,
}

impl ExportImages {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(
        &mut self,
        attachment_id: impl Into<String>,
        bytes: Vec<u8>,
    ) -> Result<(), ImageRejection> {
        self.push(attachment_id.into(), bytes, false)
    }

    fn push(
        &mut self,
        attachment_id: String,
        bytes: Vec<u8>,
        decodes: bool,
    ) -> Result<(), ImageRejection> {
        if self
            .entries
            .iter()
            .any(|entry| entry.attachment_id == attachment_id)
        {
            return Err(ImageRejection::AlreadyAdded);
        }
        let format = ImageFormat::detect(&bytes).ok_or(ImageRejection::UnsupportedFormat)?;
        let total_bytes = self
            .total_bytes
            .checked_add(bytes.len())
            .filter(|total| *total <= MAX_TOTAL_IMAGE_BYTES)
            .ok_or(ImageRejection::OverBudget)?;
        self.total_bytes = total_bytes;
        self.entries.push(ExportImage {
            attachment_id,
            format,
            bytes,
            decodes,
        });
        Ok(())
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn total_bytes(&self) -> usize {
        self.total_bytes
    }

    /// Octets encore libres dans le budget.
    pub fn remaining_bytes(&self) -> usize {
        MAX_TOTAL_IMAGE_BYTES.saturating_sub(self.total_bytes)
    }

    pub(crate) fn entries(&self) -> &[ExportImage] {
        &self.entries
    }
}

/// Images jointes du mémo puis de la synthèse, lues par `read`, qui reçoit
/// l'identifiant et le budget encore libre en octets (pièce absente,
/// illisible ou plus grosse que ce budget : `None`, l'image reste son texte
/// alternatif, sans être chargée en mémoire).
pub fn collect_export_images(
    input: &crate::ExportInput,
    mut read: impl FnMut(&str, usize) -> Option<Vec<u8>>,
) -> ExportImages {
    let mut images = ExportImages::new();
    let markdowns = input
        .memo_md
        .iter()
        .chain(std::iter::once(&input.enhanced_md));
    let mut seen = HashSet::new();
    for id in markdowns.flat_map(|md| attachment_image_ids(md)) {
        if !seen.insert(id.clone()) {
            continue;
        }
        let Some(bytes) = read(&id, images.remaining_bytes()) else {
            continue;
        };
        // Essai de décodage avant de compter les octets : une image fautive
        // ne prend pas la place d'une image valide dans le budget.
        let decodes = ImageFormat::detect(&bytes)
            .is_some_and(|format| crate::export::image_bytes_decode(format, &bytes));
        if !decodes {
            eprintln!("[export] undecodable image left as alt text");
            continue;
        }
        if let Err(reason) = images.push(id, bytes, true) {
            eprintln!("[export] image left as alt text: {reason:?}");
        }
    }
    images
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ExportInput;

    const WIDE_PNG: &[u8] = include_bytes!("../tests/fixtures/wide.png");
    const PHOTO_JPG: &[u8] = include_bytes!("../tests/fixtures/photo.jpg");
    const DOT_GIF: &[u8] = include_bytes!("../tests/fixtures/dot.gif");
    const GREY_WEBP: &[u8] = include_bytes!("../tests/fixtures/grey.webp");

    // Table commune avec l'encodeur TypeScript : le décodeur Rust doit rendre
    // chaque identifiant à partir de sa forme encodée.
    #[test]
    fn decoder_matches_the_shared_cases() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../packages/editor/src/attachment-image-cases.json"
        ))
        .unwrap();
        assert!(cases.len() >= 10);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let id = case["id"].as_str().unwrap();
            let encoded = case["encoded"].as_str().unwrap();
            assert_eq!(
                attachment_id_from_image_src(encoded).as_deref(),
                Some(id),
                "{name}"
            );
        }
    }

    #[test]
    fn decoder_refuses_what_decode_uri_component_refuses() {
        for src in [
            "attachment://",
            "attachment://%",
            "attachment://a%2",
            "attachment://a%zz.png",
            "attachment://%C3",
            "attachment://%C3%28.png",
            "attachment://%ED%A0%80.png",
            "attachment://%C0%AF.png",
        ] {
            assert_eq!(attachment_id_from_image_src(src), None, "{src}");
        }
    }

    #[test]
    fn decoder_keeps_literal_characters() {
        assert_eq!(
            attachment_id_from_image_src("attachment://schéma 1.png").as_deref(),
            Some("schéma 1.png")
        );
        assert_eq!(
            attachment_id_from_image_src("attachment://a+b.png").as_deref(),
            Some("a+b.png")
        );
    }

    // Garde du parseur de l'éditeur (md2json) : jamais de chemin.
    #[test]
    fn decoder_refuses_paths() {
        for src in [
            "attachment://..%2Fsecret.png",
            "attachment://a%5Cb.png",
            "attachment://a%00.png",
            "attachment://.",
            "attachment://..",
            "attachment://%2E%2E",
        ] {
            assert_eq!(attachment_id_from_image_src(src), None, "{src}");
        }
    }

    #[test]
    fn only_attachment_sources_are_decoded() {
        for src in [
            "https://exemple.test/a.png",
            "file:///tmp/a.png",
            "data:image/png;base64,AAAA",
            "ATTACHMENT://a.png",
            "a.png",
        ] {
            assert_eq!(attachment_id_from_image_src(src), None, "{src}");
        }
    }

    #[test]
    fn format_is_read_from_the_bytes() {
        assert_eq!(ImageFormat::detect(WIDE_PNG), Some(ImageFormat::Png));
        assert_eq!(ImageFormat::detect(PHOTO_JPG), Some(ImageFormat::Jpeg));
        assert_eq!(ImageFormat::detect(DOT_GIF), Some(ImageFormat::Gif));
        assert_eq!(ImageFormat::detect(GREY_WEBP), Some(ImageFormat::Webp));
        assert_eq!(ImageFormat::detect(b"<svg xmlns=\"x\"/>"), None);
        assert_eq!(ImageFormat::detect(b"RIFF\0\0\0\0WAVE"), None);
        assert_eq!(ImageFormat::detect(b""), None);
        assert_eq!(ImageFormat::Png.extension(), "png");
        assert_eq!(ImageFormat::Jpeg.extension(), "jpg");
        assert_eq!(ImageFormat::Gif.extension(), "gif");
        assert_eq!(ImageFormat::Webp.extension(), "webp");
    }

    #[test]
    fn ids_are_collected_once_in_order() {
        let md = "![b](attachment://b%201.png)\n\n- ![a](attachment://a.png \"char-editor-width=40\")\n\n![b encore](attachment://b%201.png)\n\n![distante](https://exemple.test/c.png)\n\n![](attachment://..%2Fx.png)\n\n> ![c](attachment://c.gif)";
        assert_eq!(attachment_image_ids(md), vec!["b 1.png", "a.png", "c.gif"]);
    }

    #[test]
    fn add_checks_the_format_and_refuses_duplicates() {
        let mut images = ExportImages::new();
        assert_eq!(images.add("a.png", WIDE_PNG.to_vec()), Ok(()));
        assert_eq!(
            images.add("a.png", WIDE_PNG.to_vec()),
            Err(ImageRejection::AlreadyAdded)
        );
        assert_eq!(
            images.add("b.svg", b"<svg/>".to_vec()),
            Err(ImageRejection::UnsupportedFormat)
        );
        // Un JPEG nommé .png garde son vrai format.
        assert_eq!(images.add("photo.png", PHOTO_JPG.to_vec()), Ok(()));
        assert_eq!(images.len(), 2);
        assert_eq!(images.entries()[1].format, ImageFormat::Jpeg);
        assert_eq!(images.total_bytes(), WIDE_PNG.len() + PHOTO_JPG.len());
    }

    // Budget en octets, sans plafond de nombre : douze images passent, celle
    // qui dépasse est écartée seule et une plus petite entre encore après.
    #[test]
    fn budget_is_in_bytes_without_a_count_cap() {
        let mut images = ExportImages::new();
        for n in 0..12 {
            assert_eq!(images.add(format!("{n}.gif"), DOT_GIF.to_vec()), Ok(()));
        }
        let mut big = WIDE_PNG.to_vec();
        big.resize(MAX_TOTAL_IMAGE_BYTES, 0);
        assert_eq!(images.add("big.png", big), Err(ImageRejection::OverBudget));
        assert_eq!(images.add("small.gif", DOT_GIF.to_vec()), Ok(()));
        assert_eq!(images.len(), 13);
        assert!(images.total_bytes() <= MAX_TOTAL_IMAGE_BYTES);
    }

    #[test]
    fn collect_reads_memo_then_summary_and_skips_unreadable() {
        let input = ExportInput {
            enhanced_md: "![s](attachment://s.png)\n\n![m](attachment://m.gif)\n\n![x](attachment://absente.png)".to_string(),
            memo_md: Some("![m](attachment://m.gif)".to_string()),
            transcript: None,
            metadata: None,
            labels: None,
        };
        let mut asked = Vec::new();
        let images = collect_export_images(&input, |id, _max_bytes| {
            asked.push(id.to_string());
            match id {
                "s.png" => Some(WIDE_PNG.to_vec()),
                "m.gif" => Some(DOT_GIF.to_vec()),
                _ => None,
            }
        });
        assert_eq!(asked, vec!["m.gif", "s.png", "absente.png"]);
        let ids: Vec<_> = images
            .entries()
            .iter()
            .map(|image| image.attachment_id.as_str())
            .collect();
        assert_eq!(ids, vec!["m.gif", "s.png"]);
    }
    // Le lecteur reçoit le budget encore libre : il peut écarter une pièce
    // trop grosse sans la charger en mémoire.
    #[test]
    fn collect_tells_the_reader_the_budget_left() {
        let input = ExportInput {
            enhanced_md:
                "![a](attachment://a.png)\n\n![b](attachment://b.gif)\n\n![c](attachment://c.gif)"
                    .to_string(),
            memo_md: None,
            transcript: None,
            metadata: None,
            labels: None,
        };
        let mut budgets = Vec::new();
        let images = collect_export_images(&input, |id, max_bytes| {
            budgets.push((id.to_string(), max_bytes));
            match id {
                "a.png" => Some(WIDE_PNG.to_vec()),
                // Le lecteur refuse la pièce trop grosse : rien n'est compté.
                "b.gif" => None,
                _ => Some(DOT_GIF.to_vec()),
            }
        });
        assert_eq!(
            budgets,
            vec![
                ("a.png".to_string(), MAX_TOTAL_IMAGE_BYTES),
                ("b.gif".to_string(), MAX_TOTAL_IMAGE_BYTES - WIDE_PNG.len()),
                ("c.gif".to_string(), MAX_TOTAL_IMAGE_BYTES - WIDE_PNG.len()),
            ]
        );
        assert_eq!(images.total_bytes(), WIDE_PNG.len() + DOT_GIF.len());
    }

    // Une image que Typst ne décode pas est écartée à la collecte : elle ne
    // consomme pas le budget des images valides.
    #[test]
    fn an_undecodable_image_takes_no_budget() {
        let mut broken = WIDE_PNG[..16].to_vec();
        broken.extend_from_slice(b"pas une image");
        let input = ExportInput {
            enhanced_md: "![x](attachment://cassee.png)\n\n![a](attachment://a.png)".to_string(),
            memo_md: None,
            transcript: None,
            metadata: None,
            labels: None,
        };
        let mut budgets = Vec::new();
        let images = collect_export_images(&input, |id, max_bytes| {
            budgets.push(max_bytes);
            match id {
                "cassee.png" => Some(broken.clone()),
                _ => Some(WIDE_PNG.to_vec()),
            }
        });
        assert_eq!(budgets, vec![MAX_TOTAL_IMAGE_BYTES, MAX_TOTAL_IMAGE_BYTES]);
        let ids: Vec<_> = images
            .entries()
            .iter()
            .map(|image| image.attachment_id.as_str())
            .collect();
        assert_eq!(ids, vec!["a.png"]);
        assert_eq!(images.total_bytes(), WIDE_PNG.len());
    }
}
