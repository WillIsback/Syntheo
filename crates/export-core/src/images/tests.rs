use super::*;
use crate::ExportInput;
use crate::image_size::tests::{
    gif_header, jpeg_lengthless_marker, jpeg_stuffed_marker, png_header, webp_extended,
    webp_lossless_header, webp_vp8_chunk,
};

const WIDE_PNG: &[u8] = include_bytes!("../../tests/fixtures/wide.png");
const PHOTO_JPG: &[u8] = include_bytes!("../../tests/fixtures/photo.jpg");
const DOT_GIF: &[u8] = include_bytes!("../../tests/fixtures/dot.gif");
const GREY_WEBP: &[u8] = include_bytes!("../../tests/fixtures/grey.webp");

// Table commune avec l'encodeur TypeScript : le décodeur Rust doit rendre
// chaque identifiant à partir de sa forme encodée.
#[test]
fn decoder_matches_the_shared_cases() {
    let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(
        "../../../../packages/editor/src/attachment-image-cases.json"
    ))
    .unwrap();
    assert!(cases.len() >= 10);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let id = case["id"].as_str().unwrap();
        let encoded = case["encoded"].as_str().unwrap();
        // « / » et « \ » : refusés comme dans md2json (issue 800), même
        // décodés.
        let expected = (!case["refusedByMd2json"].as_bool().unwrap_or(false)).then_some(id);
        assert_eq!(
            attachment_id_from_image_src(encoded).as_deref(),
            expected,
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
        enhanced_md:
            "![s](attachment://s.png)\n\n![m](attachment://m.gif)\n\n![x](attachment://absente.png)"
                .to_string(),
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
    // En-tête PNG complet (16 × 12) et bloc de données, illisible : l'en-tête
    // passe les contrôles, seule la sonde (le décodage par Typst) le refuse.
    let mut broken = WIDE_PNG[..33].to_vec();
    broken.extend_from_slice(b"\0\0\0\x0dIDATpas une image\0\0\0\0");
    assert!(ExportImages::new().admit("cassee.png", &broken).is_ok());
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

fn input_with(ids: &[&str]) -> ExportInput {
    ExportInput {
        enhanced_md: ids
            .iter()
            .map(|id| format!("![{id}](attachment://{id})"))
            .collect::<Vec<_>>()
            .join("\n\n"),
        memo_md: None,
        transcript: None,
        metadata: None,
        labels: None,
    }
}

// Plafonds en pixels, vérifiés sur l'en-tête seul : ces en-têtes fabriqués
// ne sont jamais décodés (`add` ne sonde rien).
#[test]
fn add_refuses_images_over_the_pixel_caps() {
    let mut images = ExportImages::new();
    assert_eq!(
        images.add("geant.png", png_header(100_000, 100_000)),
        Err(ImageRejection::TooManyPixels)
    );
    assert_eq!(
        images.add("geant.webp", webp_lossless_header(16_384, 16_384)),
        Err(ImageRejection::TooManyPixels)
    );
    assert_eq!(
        images.add("geant.gif", gif_header((1, 1), (0, 0, 65_535, 65_535))),
        Err(ImageRejection::TooManyPixels)
    );
    let mut unreadable = b"\x89PNG\r\n\x1a\n".to_vec();
    unreadable.extend_from_slice(b"rien de lisible");
    assert_eq!(
        images.add("illisible.png", unreadable),
        Err(ImageRejection::UnknownSize)
    );
    // Pile au plafond par image : admise, deux fois, puis le cumul est plein.
    for n in 0..2 {
        assert_eq!(
            images.add(format!("{n}.png"), png_header(8_000, 5_000)),
            Ok(())
        );
    }
    assert_eq!(images.total_pixels(), MAX_TOTAL_IMAGE_PIXELS);
    assert_eq!(
        images.add("petite.png", WIDE_PNG.to_vec()),
        Err(ImageRejection::OverPixelBudget)
    );
    assert_eq!(images.len(), 2);
}

// Décision 0.8.4, issue 807 : 80 Mpx par document. Un document pile à
// 80 Mpx passe ; un pixel de plus reste le texte alternatif.
#[test]
fn the_document_pixel_cap_is_80_megapixels() {
    assert_eq!(MAX_TOTAL_IMAGE_PIXELS, 80_000_000);
    let mut images = ExportImages::new();
    assert_eq!(images.add("a.png", png_header(8_000, 5_000)), Ok(()));
    assert_eq!(images.add("b.png", png_header(7_999, 5_000)), Ok(()));
    assert_eq!(images.add("c.png", png_header(5_000, 1)), Ok(()));
    assert_eq!(images.total_pixels(), 80_000_000);
    assert_eq!(
        images.add("d.png", png_header(1, 1)),
        Err(ImageRejection::OverPixelBudget)
    );

    // 80 Mpx + 1 : la dernière image, qui porterait le cumul à 80 000 001
    // pixels, est refusée.
    let mut over = ExportImages::new();
    assert_eq!(over.add("a.png", png_header(8_000, 5_000)), Ok(()));
    assert_eq!(over.add("b.png", png_header(39_999_999, 1)), Ok(()));
    assert_eq!(
        over.add("c.png", png_header(2, 1)),
        Err(ImageRejection::OverPixelBudget)
    );
    assert_eq!(over.total_pixels(), 79_999_999);
}

// Test rouge du bloquant : une image hors plafond n'atteint jamais la sonde
// (qui décode tout). La sonde est ici un compteur, jamais Typst.
#[test]
fn collect_never_probes_an_image_over_the_caps() {
    let input = input_with(&[
        "geant.png",
        "geant.gif",
        "geant.webp",
        "illisible.png",
        "bonne.png",
    ]);
    let mut probed = Vec::new();
    let images = collect_export_images_with(
        &input,
        |id, _| {
            Some(match id {
                "geant.png" => png_header(100_000, 100_000),
                "geant.gif" => gif_header((1, 1), (0, 0, 65_535, 65_535)),
                "geant.webp" => webp_lossless_header(16_384, 16_384),
                "illisible.png" => b"\x89PNG\r\n\x1a\nrien".to_vec(),
                _ => WIDE_PNG.to_vec(),
            })
        },
        |format, bytes| {
            probed.push((format, bytes.len()));
            true
        },
    );
    assert_eq!(probed, vec![(ImageFormat::Png, WIDE_PNG.len())]);
    assert_eq!(
        images.attachment_ids().collect::<Vec<_>>(),
        vec!["bonne.png"]
    );
}

// Revue, issue 807 : un en-tête que le décodeur lit autrement que nous (JPEG
// à marqueur sans longueur ou bourré, VP8X dont l'image intérieure n'a pas la
// taille du canevas) n'atteint jamais la sonde. La sonde est un compteur.
#[test]
fn collect_never_probes_a_header_the_decoder_reads_otherwise() {
    let input = input_with(&["tem.jpg", "rst.jpg", "bourre.jpg", "canevas.webp"]);
    let mut probes = 0;
    let images = collect_export_images_with(
        &input,
        |id, _| {
            Some(match id {
                "tem.jpg" => jpeg_lengthless_marker(0x01),
                "rst.jpg" => jpeg_lengthless_marker(0xD0),
                "bourre.jpg" => jpeg_stuffed_marker(),
                _ => webp_extended(0, (1, 1), &[webp_vp8_chunk(16_383, 16_383)]),
            })
        },
        |_, _| {
            probes += 1;
            true
        },
    );
    assert_eq!(probes, 0);
    assert_eq!(images.len(), 0);
}

// Plafond cumulé : deux images au plafond passent, la troisième et toute
// image suivante restent leur texte alternatif, sans sonde.
#[test]
fn collect_keeps_the_total_pixel_budget() {
    let input = input_with(&["1.png", "2.png", "3.png", "petite.png"]);
    let mut probes = 0;
    let images = collect_export_images_with(
        &input,
        |id, _| {
            Some(match id {
                "petite.png" => WIDE_PNG.to_vec(),
                _ => png_header(8_000, 5_000),
            })
        },
        |_, _| {
            probes += 1;
            true
        },
    );
    assert_eq!(probes, 2);
    assert_eq!(
        images.attachment_ids().collect::<Vec<_>>(),
        vec!["1.png", "2.png"]
    );
    assert_eq!(images.total_pixels(), MAX_TOTAL_IMAGE_PIXELS);
}

// Une image que la sonde refuse ne consomme pas le budget de pixels.
#[test]
fn a_refused_probe_takes_no_pixel_budget() {
    let input = input_with(&["refusee.png", "bonne.png"]);
    let mut calls = 0;
    let images = collect_export_images_with(
        &input,
        |_, _| Some(png_header(8_000, 5_000)),
        |_, _| {
            // Seule la première est refusée.
            calls += 1;
            calls > 1
        },
    );
    assert_eq!(
        images.attachment_ids().collect::<Vec<_>>(),
        vec!["bonne.png"]
    );
    assert_eq!(images.total_pixels(), 40_000_000);
}

// Reprise 2, issue 807 : le profil ICC qu'un PNG fait décompresser reste en
// mémoire avec l'image décodée ; il compte dans le budget en octets, sinon
// des milliers de petits PNG à profil de 4 Mio passeraient sous 48 Mio.
#[test]
fn png_icc_profile_counts_in_the_byte_budget() {
    use crate::image_size::MAX_ICC_PROFILE_BYTES;
    use crate::image_size::forge::{iccp_data, png_chunk, png_file, zlib_stored, zlib_zeros};

    let iccp = png_chunk(b"iCCP", &iccp_data(&zlib_zeros(MAX_ICC_PROFILE_BYTES)));
    let png = png_file((1, 1, 8, 0), &[iccp], &zlib_stored(&[0, 0]));
    let cost = png.len() + MAX_ICC_PROFILE_BYTES as usize;
    let mut images = ExportImages::new();
    let fits = MAX_TOTAL_IMAGE_BYTES / cost;
    for n in 0..fits {
        assert_eq!(images.add(format!("{n}.png"), png.clone()), Ok(()));
    }
    assert_eq!(images.total_bytes(), fits * cost);
    assert_eq!(
        images.add("de-trop.png", png),
        Err(ImageRejection::OverBudget)
    );
    assert_eq!(images.len(), fits);
}
