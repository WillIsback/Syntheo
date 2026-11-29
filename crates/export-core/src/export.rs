use std::collections::HashMap;
use std::path::Path;

use typst::foundations::Bytes;
use typst::layout::PagedDocument;

use crate::{Error, ExportImages, ExportInput};

pub fn export_pdf(path: impl AsRef<Path>, input: impl Into<ExportInput>) -> Result<(), Error> {
    let pdf_bytes = render_pdf(input)?;
    std::fs::write(path.as_ref(), pdf_bytes)?;
    Ok(())
}

// Le PDF en mémoire, pour que l'appelant choisisse comment ouvrir le fichier.
pub fn render_pdf(input: impl Into<ExportInput>) -> Result<Vec<u8>, Error> {
    let input = input.into();
    let typst_content = crate::typst::build_typst_content(&input);
    crate::typst::compile_to_pdf(&typst_content)
}

// Images jointes (issue 807). Chaque image est d'abord compilée seule : une
// image que Typst ne décode pas est écartée seule et laisse son texte
// alternatif. Si le document complet échoue malgré tout avec des images, il
// est refait sans aucune image, en dernier recours, plutôt que de perdre le
// PDF : ce repli est tout ou rien (limite connue), chaque image ayant déjà
// passé la sonde seule.
pub fn render_pdf_with_images(
    input: impl Into<ExportInput>,
    images: &ExportImages,
) -> Result<Vec<u8>, Error> {
    // Purge à la sortie, quel que soit le chemin (succès, repli, erreur).
    let _evict = EvictTypstCaches;
    let input = input.into();
    if !images.is_empty() {
        match document_with_images(&input, images)
            .and_then(|doc| crate::typst::document_to_pdf(&doc))
        {
            Ok(pdf) => return Ok(pdf),
            Err(error) => eprintln!("[export] PDF with images failed, rendering without: {error}"),
        }
    }
    render_pdf(input)
}

// Typst mémoïse le décodage des images (comemo) dans un cache global jamais
// purgé : sans cette purge, les pixels décodés de chaque export resteraient
// en mémoire toute la vie du processus.
struct EvictTypstCaches;

impl Drop for EvictTypstCaches {
    fn drop(&mut self) {
        typst::comemo::evict(0);
    }
}

pub fn export_pdf_with_images(
    path: impl AsRef<Path>,
    input: impl Into<ExportInput>,
    images: &ExportImages,
) -> Result<(), Error> {
    let pdf_bytes = render_pdf_with_images(input, images)?;
    std::fs::write(path.as_ref(), pdf_bytes)?;
    Ok(())
}

// Nom virtuel plat, généré par Syntheo, extension tirée du format lu sur les
// octets : jamais le nom de la pièce jointe.
fn virtual_name(index: usize, format: crate::ImageFormat) -> String {
    format!("syntheo-image-{}.{}", index + 1, format.extension())
}

fn image_decodes(name: &str, bytes: &Bytes) -> bool {
    let files = HashMap::from([(name.to_string(), bytes.clone())]);
    let probe = format!("#image(\"{name}\")");
    crate::typst::compile_document(&probe, files).is_ok()
}

// Essai de décodage à la collecte, sous un nom virtuel plat. Les dimensions
// ont déjà été bornées par l'en-tête (`ExportImages::admit`).
pub(crate) fn image_bytes_decode(format: crate::ImageFormat, bytes: &Bytes) -> bool {
    image_decodes(&virtual_name(0, format), bytes)
}

pub(crate) fn document_with_images(
    input: &ExportInput,
    images: &ExportImages,
) -> Result<PagedDocument, Error> {
    let mut names = HashMap::new();
    let mut files = HashMap::new();
    for (index, image) in images.entries().iter().enumerate() {
        let name = virtual_name(index, image.format);
        let bytes = image.bytes.clone();
        if image.decodes || image_decodes(&name, &bytes) {
            names.insert(image.attachment_id.clone(), name.clone());
            files.insert(name, bytes);
        } else {
            eprintln!("[export] undecodable image left as alt text");
        }
    }
    let content = crate::typst::build_typst_content_with(input, &|id| names.get(id).cloned());
    crate::typst::compile_document(&content, files)
}

#[cfg(test)]
mod tests {
    use typst::layout::{Frame, FrameItem, PagedDocument};
    use typst::visualize::Image;

    use super::{document_with_images, render_pdf_with_images};
    use crate::{ExportImages, ExportInput};

    const WIDE_PNG: &[u8] = include_bytes!("../tests/fixtures/wide.png");
    const TALL_PNG: &[u8] = include_bytes!("../tests/fixtures/tall.png");
    const PHOTO_JPG: &[u8] = include_bytes!("../tests/fixtures/photo.jpg");
    const DOT_GIF: &[u8] = include_bytes!("../tests/fixtures/dot.gif");
    const GREY_WEBP: &[u8] = include_bytes!("../tests/fixtures/grey.webp");

    fn input(memo: Option<&str>, summary: &str) -> ExportInput {
        ExportInput {
            enhanced_md: summary.to_string(),
            memo_md: memo.map(str::to_string),
            transcript: None,
            metadata: None,
            labels: None,
        }
    }

    fn collect(frame: &Frame, images: &mut Vec<(Image, typst::layout::Size)>, text: &mut String) {
        for (_, item) in frame.items() {
            match item {
                FrameItem::Group(group) => collect(&group.frame, images, text),
                FrameItem::Image(image, size, _) => images.push((image.clone(), *size)),
                FrameItem::Text(item) => text.push_str(item.text.as_str()),
                _ => {}
            }
        }
    }

    fn contents(document: &PagedDocument) -> (Vec<(Image, typst::layout::Size)>, String) {
        let mut images = Vec::new();
        let mut text = String::new();
        for page in &document.pages {
            collect(&page.frame, &mut images, &mut text);
        }
        (images, text)
    }

    #[test]
    fn every_supported_format_is_embedded() {
        let mut images = ExportImages::new();
        images.add("a.png", WIDE_PNG.to_vec()).unwrap();
        images.add("b.jpg", PHOTO_JPG.to_vec()).unwrap();
        images.add("c.gif", DOT_GIF.to_vec()).unwrap();
        images.add("d.webp", GREY_WEBP.to_vec()).unwrap();
        let document = document_with_images(
            &input(
                Some("![mémo](attachment://d.webp)"),
                "![a](attachment://a.png)\n\n![b](attachment://b.jpg)\n\n- ![c](attachment://c.gif)",
            ),
            &images,
        )
        .unwrap();
        let (embedded, _) = contents(&document);
        assert_eq!(embedded.len(), 4);
    }

    // Typst lit le format sur l'extension du nom virtuel : un JPEG enregistré
    // sous un nom en .png doit quand même sortir.
    #[test]
    fn extension_follows_the_bytes_not_the_name() {
        let mut images = ExportImages::new();
        images.add("photo.png", PHOTO_JPG.to_vec()).unwrap();
        let document =
            document_with_images(&input(None, "![photo](attachment://photo.png)"), &images)
                .unwrap();
        assert_eq!(contents(&document).0.len(), 1);
    }

    // Une image fautive est écartée seule : les autres restent, elle laisse
    // son texte alternatif.
    #[test]
    fn a_broken_image_is_dropped_alone() {
        // En-tête PNG complet (16 × 12), données illisibles.
        let mut broken = WIDE_PNG[..33].to_vec();
        broken.extend_from_slice(b"\0\0\0\x0dIDATpas une image\0\0\0\0");
        let mut images = ExportImages::new();
        images.add("bonne.png", WIDE_PNG.to_vec()).unwrap();
        images.add("cassee.png", broken).unwrap();
        let document = document_with_images(
            &input(
                None,
                "![Bonne image](attachment://bonne.png)\n\n![Image cassée](attachment://cassee.png)",
            ),
            &images,
        )
        .unwrap();
        let (embedded, text) = contents(&document);
        assert_eq!(embedded.len(), 1);
        assert!(text.contains("Image cassée"), "{text}");
        assert!(!text.contains("Bonne image"), "{text}");
    }

    // Largeur ET hauteur bornées : une capture haute tient dans la page, une
    // image large prend la largeur demandée.
    #[test]
    fn width_and_height_are_bounded() {
        let mut images = ExportImages::new();
        images.add("haute.png", TALL_PNG.to_vec()).unwrap();
        images.add("large.png", WIDE_PNG.to_vec()).unwrap();
        let document = document_with_images(
            &input(
                None,
                "![h](attachment://haute.png \"char-editor-width=100\")\n\n![l](attachment://large.png \"char-editor-width=50\")",
            ),
            &images,
        )
        .unwrap();
        let (embedded, _) = contents(&document);
        assert_eq!(embedded.len(), 2);
        let max_height = typst::layout::Abs::cm(20.0);
        // A4 moins les marges de 2,2 cm : 16,6 cm de large.
        let text_width = typst::layout::Abs::cm(21.0 - 4.4);
        for (_, size) in &embedded {
            assert!(
                size.y <= max_height + typst::layout::Abs::pt(0.5),
                "{size:?}"
            );
            assert!(
                size.x <= text_width + typst::layout::Abs::pt(0.5),
                "{size:?}"
            );
        }
        let (_, tall) = embedded[0];
        assert!(
            tall.y >= max_height - typst::layout::Abs::pt(0.5),
            "{tall:?}"
        );
        let (_, wide) = embedded[1];
        let half = text_width * 0.5;
        assert!(
            (wide.x - half).abs() < typst::layout::Abs::pt(1.0),
            "{wide:?}"
        );
    }

    #[test]
    fn without_images_the_alt_text_stays() {
        let document = document_with_images(
            &input(None, "![Capture supprimée](attachment://a.png)"),
            &ExportImages::new(),
        )
        .unwrap();
        let (embedded, text) = contents(&document);
        assert!(embedded.is_empty());
        assert!(text.contains("Capture supprimée"), "{text}");
    }

    fn has_image_xobject(pdf: &[u8]) -> bool {
        pdf.windows(b"/Subtype /Image".len())
            .any(|w| w == b"/Subtype /Image")
    }

    // L'aide `syntheo-image` compilée pour de bon hors d'un paragraphe : titre,
    // cellule de tableau, citation, tâche.
    #[test]
    fn images_compile_in_every_block() {
        let mut images = ExportImages::new();
        for id in ["titre.png", "cellule.jpg", "citation.gif", "tache.webp"] {
            let bytes = match id {
                "titre.png" => WIDE_PNG,
                "cellule.jpg" => PHOTO_JPG,
                "citation.gif" => DOT_GIF,
                _ => GREY_WEBP,
            };
            images.add(id, bytes.to_vec()).unwrap();
        }
        let document = document_with_images(
            &input(
                None,
                "# Titre ![t](attachment://titre.png)\n\n| Image | Note |\n| --- | --- |\n| ![c](attachment://cellule.jpg \"char-editor-width=30\") | ok |\n\n> Citée ![q](attachment://citation.gif)\n\n- [ ] Tâche ![k](attachment://tache.webp)",
            ),
            &images,
        )
        .unwrap();
        let (embedded, text) = contents(&document);
        assert_eq!(embedded.len(), 4);
        assert!(text.contains("Titre"), "{text}");
        assert!(text.contains("Tâche"), "{text}");
    }

    // Repli de dernier recours : si le document complet échoue avec ses
    // images, le PDF sort quand même, sans AUCUNE image (tout ou rien, limite
    // connue). Ici la sonde est trompée pour qu'une image cassée passe.
    #[test]
    fn a_failing_document_falls_back_to_no_images() {
        let mut broken = WIDE_PNG[..33].to_vec();
        broken.extend_from_slice(b"\0\0\0\x0dIDATpas une image\0\0\0\0");
        let input = input(
            None,
            "![Bonne](attachment://bonne.png)\n\n![Cassée](attachment://cassee.png)",
        );
        let images = crate::images::collect_export_images_with(
            &input,
            |id, _| {
                Some(if id == "cassee.png" {
                    broken.clone()
                } else {
                    WIDE_PNG.to_vec()
                })
            },
            |_, _| true,
        );
        assert_eq!(images.len(), 2);
        assert!(document_with_images(&input, &images).is_err());

        let pdf = render_pdf_with_images(input.clone(), &images).unwrap();
        assert!(pdf.starts_with(b"%PDF"));
        assert!(!has_image_xobject(&pdf));

        // Témoin : la bonne image seule entre bien dans le PDF.
        let mut good = ExportImages::new();
        good.add("bonne.png", WIDE_PNG.to_vec()).unwrap();
        assert!(has_image_xobject(
            &render_pdf_with_images(input, &good).unwrap()
        ));
    }

    // Typst mémoïse le décodage dans un cache global : après l'export, une
    // nouvelle demande de la même image doit décoder à nouveau (les pixels de
    // l'export ne sont plus retenus), sur le chemin nominal comme sur le repli.
    #[test]
    fn decoded_pixels_do_not_outlive_the_export() {
        use std::sync::Arc;
        use typst::foundations::Bytes;
        use typst::visualize::{ExchangeFormat, RasterImage};

        let decode =
            || RasterImage::plain(Bytes::new(TALL_PNG.to_vec()), ExchangeFormat::Png).unwrap();
        let mut images = ExportImages::new();
        images.add("haute.png", TALL_PNG.to_vec()).unwrap();

        let before = decode();
        render_pdf_with_images(input(None, "![h](attachment://haute.png)"), &images).unwrap();
        assert!(!Arc::ptr_eq(before.dynamic(), decode().dynamic()));

        // Repli : une image cassée (sonde trompée) fait échouer le document,
        // rendu sans image ; la purge a lieu quand même.
        let mut broken = WIDE_PNG[..33].to_vec();
        broken.extend_from_slice(b"\0\0\0\x0dIDATpas une image\0\0\0\0");
        let input = input(
            None,
            "![h](attachment://haute.png)\n\n![x](attachment://cassee.png)",
        );
        let images = crate::images::collect_export_images_with(
            &input,
            |id, _| {
                Some(if id == "cassee.png" {
                    broken.clone()
                } else {
                    TALL_PNG.to_vec()
                })
            },
            |_, _| true,
        );
        let before = decode();
        let pdf = render_pdf_with_images(input, &images).unwrap();
        assert!(!has_image_xobject(&pdf));
        assert!(!Arc::ptr_eq(before.dynamic(), decode().dynamic()));
    }
}
