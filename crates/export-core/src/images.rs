// Images jointes du PDF et de l'impression (issue 807).
//
// Le Markdown exporté désigne une image jointe par `attachment://<id>`, où
// l'identifiant est le nom du fichier dans `attachments/`, encodé en
// pourcentage (packages/editor/src/attachment-image.ts). Seules ces images
// entrent dans le PDF : une adresse distante, `file:` ou `data:` reste son
// texte alternatif. L'appelant lit les octets de chaque pièce ; ce module
// vérifie le format sur les octets, lit les dimensions dans l'en-tête et
// tient les budgets en octets et en pixels décodés, sans plafond de nombre.
// Aucun octet n'atteint un décodeur avant ces contrôles.

use std::collections::HashSet;

use pulldown_cmark::{Event, Options, Parser, Tag};
use typst::foundations::Bytes;

use crate::image_size::{DecodedCost, MAX_IMAGE_PIXELS, MAX_TOTAL_IMAGE_PIXELS, decoded_cost};

pub const ATTACHMENT_IMAGE_PREFIX: &str = "attachment://";

/// Budget total des images d'un PDF, mémo et synthèse réunis, 48 Mio : les
/// octets des fichiers, plus le profil ICC décompressé de chaque PNG. Une
/// pièce passe par l'IPC plafonnée à 4 Mo : une douzaine de photos lourdes
/// tiennent.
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
    /// En-tête illisible : dimensions inconnues, l'image n'est pas décodée.
    UnknownSize,
    /// Plus de [`MAX_IMAGE_PIXELS`] pixels décodés.
    TooManyPixels,
    OverBudget,
    /// Dépasse le reste de [`MAX_TOTAL_IMAGE_PIXELS`].
    OverPixelBudget,
    AlreadyAdded,
}

#[derive(Debug, Clone)]
pub(crate) struct ExportImage {
    pub attachment_id: String,
    pub format: ImageFormat,
    // Partagés (compteur de références) avec la sonde et le monde Typst : un
    // seul exemplaire des octets en mémoire.
    pub bytes: Bytes,
    // Déjà compilée seule par `collect_export_images` : pas de second essai.
    pub decodes: bool,
}

// Ce qu'une image coûterait, vérifié sans la décoder.
struct Admission {
    format: ImageFormat,
    total_bytes: usize,
    total_pixels: u64,
}

/// Images lues pour un export, par identifiant de pièce jointe.
#[derive(Debug, Clone, Default)]
pub struct ExportImages {
    entries: Vec<ExportImage>,
    total_bytes: usize,
    total_pixels: u64,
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
        let attachment_id = attachment_id.into();
        let admission = self.admit(&attachment_id, &bytes)?;
        self.insert(attachment_id, Bytes::new(bytes), admission, false);
        Ok(())
    }

    // Doublon, format, dimensions lues dans l'en-tête, plafonds : tout ce qui
    // se contrôle avant la moindre sonde.
    fn admit(&self, attachment_id: &str, bytes: &[u8]) -> Result<Admission, ImageRejection> {
        if self
            .entries
            .iter()
            .any(|entry| entry.attachment_id == attachment_id)
        {
            return Err(ImageRejection::AlreadyAdded);
        }
        let format = ImageFormat::detect(bytes).ok_or(ImageRejection::UnsupportedFormat)?;
        // Un seul parcours de l'en-tête pour les pixels et le profil ICC.
        let DecodedCost { pixels, icc_bytes } =
            decoded_cost(format, bytes).ok_or(ImageRejection::UnknownSize)?;
        if pixels > MAX_IMAGE_PIXELS {
            return Err(ImageRejection::TooManyPixels);
        }
        // Le profil ICC décompressé d'un PNG reste en mémoire avec l'image :
        // compté comme des octets du fichier.
        let icc_bytes = usize::try_from(icc_bytes).map_err(|_| ImageRejection::UnknownSize)?;
        let total_bytes = self
            .total_bytes
            .checked_add(bytes.len())
            .and_then(|total| total.checked_add(icc_bytes))
            .filter(|total| *total <= MAX_TOTAL_IMAGE_BYTES)
            .ok_or(ImageRejection::OverBudget)?;
        let total_pixels = self
            .total_pixels
            .checked_add(pixels)
            .filter(|total| *total <= MAX_TOTAL_IMAGE_PIXELS)
            .ok_or(ImageRejection::OverPixelBudget)?;
        Ok(Admission {
            format,
            total_bytes,
            total_pixels,
        })
    }

    fn insert(&mut self, attachment_id: String, bytes: Bytes, admission: Admission, decodes: bool) {
        self.total_bytes = admission.total_bytes;
        self.total_pixels = admission.total_pixels;
        self.entries.push(ExportImage {
            attachment_id,
            format: admission.format,
            bytes,
            decodes,
        });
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

    pub fn total_pixels(&self) -> u64 {
        self.total_pixels
    }

    /// Identifiants des images retenues, dans l'ordre.
    pub fn attachment_ids(&self) -> impl Iterator<Item = &str> {
        self.entries
            .iter()
            .map(|entry| entry.attachment_id.as_str())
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
    read: impl FnMut(&str, usize) -> Option<Vec<u8>>,
) -> ExportImages {
    collect_export_images_with(input, read, crate::export::image_bytes_decode)
}

// `probe` compile l'image seule (Typst la décode entièrement) : elle n'est
// appelée qu'après les contrôles d'en-tête et des plafonds.
pub(crate) fn collect_export_images_with(
    input: &crate::ExportInput,
    mut read: impl FnMut(&str, usize) -> Option<Vec<u8>>,
    mut probe: impl FnMut(ImageFormat, &Bytes) -> bool,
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
        let admission = match images.admit(&id, &bytes) {
            Ok(admission) => admission,
            Err(reason) => {
                eprintln!("[export] image left as alt text: {reason:?}");
                continue;
            }
        };
        // Essai de décodage avant de compter les octets : une image fautive
        // ne prend pas la place d'une image valide dans les budgets.
        let bytes = Bytes::new(bytes);
        if !probe(admission.format, &bytes) {
            eprintln!("[export] undecodable image left as alt text");
            continue;
        }
        images.insert(id, bytes, admission, true);
    }
    images
}

#[cfg(test)]
mod peak;
#[cfg(test)]
mod tests;
