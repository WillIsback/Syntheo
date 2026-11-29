// Pic mémoire d'un export au plafond de 80 Mpx (issue 807), mesuré à la
// demande, une mesure par processus :
//
//   cargo test -p export-core --lib peak_png -- --ignored --nocapture
//   cargo test -p export-core --lib images::peak::peak_jpeg -- --exact --ignored --nocapture
//   cargo test -p export-core --lib peak_jpeg_progressive -- --ignored --nocapture
//
// Deux images de 40 Mpx passent la collecte (sonde de chaque image seule)
// puis le rendu du PDF, comme dans l'application. Le pic est VmHWM, le RSS
// maximal du processus, lu dans /proc/self/status (Linux), et doit rester
// sous le chiffre écrit dans `MAX_TOTAL_IMAGE_PIXELS` et la doc.
//
// Le PNG est le pire cas : 40 000 × 1 000, chaque ligne la copie d'une
// première ligne de bruit. Le fichier tient en 2,5 Mo, mais aucune ligne de
// la copie RGB 8 bits ni du canal alpha ne se recompresse dans le PDF
// (fenêtre de 32 Kio) : le PDF s'ajoute en entier aux images décodées. Des
// pixels uniformes donnent un pic bien plus bas.

use crate::image_size::MAX_TOTAL_IMAGE_PIXELS;
use crate::image_size::forge::{jpeg_grey, jpeg_grey_progressive, png_rgba16_repeated_noise};
use crate::{ExportInput, collect_export_images, render_pdf_with_images};

/// Images de 40 Mpx qui remplissent le plafond cumulé.
const IMAGES: u8 = 2;

fn rss_kib(field: &str) -> u64 {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let line = status.lines().find(|line| line.starts_with(field)).unwrap();
    line.split_whitespace().nth(1).unwrap().parse().unwrap()
}

/// Pic mesuré en PNG RGBA 16 bits au pire cas, arrondi au-dessus (Mio).
const PEAK_PNG_RGBA16_MIB: u64 = 1_600;
/// Pic mesuré en JPEG séquentiel (SOF0) (Mio).
const PEAK_JPEG_MIB: u64 = 300;
/// Pic mesuré en JPEG progressif (SOF2) (Mio).
const PEAK_JPEG_PROGRESSIVE_MIB: u64 = 400;

// Fichiers distincts : Typst mémoïse le décodage d'octets identiques.
// Un commentaire (COM) porte le numéro.
fn jpeg_variant(image: &[u8], n: u8) -> Vec<u8> {
    [&image[..2], &[0xFF, 0xFE, 0x00, 0x03, n], &image[2..]].concat()
}

fn measure(label: &str, bound_mib: u64, image: impl Fn(u8) -> Vec<u8>) {
    let summary: String = (0..IMAGES)
        .map(|n| format!("![image {n}](attachment://{n}.img)\n\n"))
        .collect();
    let input = ExportInput {
        enhanced_md: summary,
        memo_md: None,
        transcript: None,
        metadata: None,
        labels: None,
    };
    let before = rss_kib("VmHWM:");
    let files: Vec<Vec<u8>> = (0..IMAGES).map(&image).collect();
    let images = collect_export_images(&input, |id, _| {
        Some(files[usize::from(id.as_bytes()[0] - b'0')].clone())
    });
    assert_eq!(
        images.len(),
        usize::from(IMAGES),
        "les images passent la sonde"
    );
    assert_eq!(images.total_pixels(), MAX_TOTAL_IMAGE_PIXELS);
    let pdf = render_pdf_with_images(input, &images).unwrap();
    let peak = rss_kib("VmHWM:");
    eprintln!(
        "{label} : fichier {} o, PDF {} o, RSS avant {} Mio, pic {} Mio",
        files[0].len(),
        pdf.len(),
        before / 1024,
        peak / 1024
    );
    assert!(
        peak / 1024 <= bound_mib,
        "{label} : pic {} Mio au-dessus des {bound_mib} Mio écrits",
        peak / 1024
    );
}

#[test]
#[ignore = "mesure du pic mémoire, environ 1,6 Gio"]
fn peak_png_rgba16() {
    measure("PNG RGBA 16 bits", PEAK_PNG_RGBA16_MIB, |n| {
        png_rgba16_repeated_noise(40_000, 1_000, 0x9E37_79B9 ^ (u32::from(n) << 16))
    });
}

#[test]
#[ignore = "mesure du pic mémoire"]
fn peak_jpeg() {
    let image = jpeg_grey(8_000, 5_000);
    measure("JPEG 4:2:0", PEAK_JPEG_MIB, |n| jpeg_variant(&image, n));
}

// Même image en JPEG progressif : zune-jpeg alloue en plus les coefficients
// de toute l'image (mcu_prog.rs l. 99-106).
#[test]
#[ignore = "mesure du pic mémoire"]
fn peak_jpeg_progressive() {
    let image = jpeg_grey_progressive(8_000, 5_000);
    measure("JPEG progressif 4:2:0", PEAK_JPEG_PROGRESSIVE_MIB, |n| {
        jpeg_variant(&image, n)
    });
}
