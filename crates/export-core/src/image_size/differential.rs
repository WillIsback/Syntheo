// Contrôle différentiel (issue 807) : la lecture d'en-tête face au vrai
// décodeur de Typst (typst-library 0.14.2 → image 0.25.10 → zune-jpeg 0.5.15
// et png 0.18.1), appelé par `RasterImage`. Pour chaque fichier fabriqué, la
// lecture ne rend rien, ou exactement les dimensions que Typst décode.
//
// Toutes les trames posées sont minuscules et de tailles distinctes : une
// divergence se voit à la taille rendue, sans jamais rien allouer de gros.
// `assert_small_frames` le vérifie avant chaque décodage.

use typst::foundations::Bytes;
use typst::visualize::{ExchangeFormat, RasterImage};

use super::forge::{ZLIB_DYNAMIC_100, iccp_data, png_chunk, zlib_zeros};
use super::*;

const PHOTO_JPG: &[u8] = include_bytes!("../../tests/fixtures/photo.jpg");
const WIDE_PNG: &[u8] = include_bytes!("../../tests/fixtures/wide.png");
const TALL_PNG: &[u8] = include_bytes!("../../tests/fixtures/tall.png");

// photo.jpg : APP0 et deux DQT, puis la trame (158..177), puis quatre DHT,
// le balayage et la fin d'image.
fn photo_head() -> &'static [u8] {
    &PHOTO_JPG[2..158]
}

fn photo_tail() -> &'static [u8] {
    &PHOTO_JPG[177..]
}

const A: (u16, u16) = (9, 7);
const B: (u16, u16) = (13, 11);

// La trame de photo.jpg (trois composantes, 4:2:0), autre marqueur, autre
// taille.
fn frame(marker: u8, (width, height): (u16, u16)) -> Vec<u8> {
    let mut sof = PHOTO_JPG[158..177].to_vec();
    sof[1] = marker;
    sof[5..7].copy_from_slice(&height.to_be_bytes());
    sof[7..9].copy_from_slice(&width.to_be_bytes());
    sof
}

// Segment `FF marker` dont la longueur couvre `inner`.
fn segment(marker: u8, inner: &[u8]) -> Vec<u8> {
    let mut bytes = vec![0xFF, marker];
    bytes.extend_from_slice(&(2 + inner.len() as u16).to_be_bytes());
    bytes.extend_from_slice(inner);
    bytes
}

fn jpeg(parts: &[&[u8]]) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8];
    bytes.extend_from_slice(photo_head());
    for part in parts {
        bytes.extend_from_slice(part);
    }
    bytes.extend_from_slice(photo_tail());
    bytes
}

fn jpeg_cases() -> Vec<(String, Vec<u8>)> {
    let a = frame(0xC0, A);
    let b = frame(0xC0, B);
    // Trame A dont le segment couvre la trame B.
    let cover = segment(0xC0, &[&a[4..], b.as_slice()].concat());
    let mut cases = vec![("photo".to_string(), PHOTO_JPG.to_vec())];
    for length in 2..=17u16 {
        let app0 = segment(0xE0, &vec![0; usize::from(length) - 2]);
        cases.push((format!("APP0 {length}"), jpeg(&[&app0, &a])));
        cases.push((format!("APP0 {length} couvrant"), jpeg(&[&app0, &cover])));
        cases.push((format!("APP0 {length} puis B"), jpeg(&[&app0, &a, &b])));
    }
    for marker in 0x01..=0xFEu8 {
        cases.push((
            format!("FF {marker:02X} vide"),
            jpeg(&[&segment(marker, &[]), &a]),
        ));
        cases.push((
            format!("FF {marker:02X} couvrant B"),
            jpeg(&[&segment(marker, &b), &a]),
        ));
        let other = frame(marker, B);
        cases.push((
            format!("FF {marker:02X} trame B puis A"),
            jpeg(&[&other, &a]),
        ));
        cases.push((
            format!("A puis FF {marker:02X} trame B"),
            jpeg(&[&a, &other]),
        ));
    }
    for fill in [
        &[0xFF][..],
        &[0xFF, 0xFF],
        &[0xFF, 0xFF, 0xFF],
        &[0xFF, 0x00],
        &[0x00],
        &[0x00, 0xFF],
        &[0xFF, 0x00, 0xFF],
        &[0x12, 0x34],
    ] {
        cases.push((format!("bourrage {fill:02X?}"), jpeg(&[fill, &a])));
        cases.push((format!("A, bourrage {fill:02X?}"), jpeg(&[&a, fill])));
    }
    let icc = |seq: u8| {
        segment(
            0xE2,
            &[b"ICC_PROFILE\0".as_slice(), &[seq, 2], &[0; 40]].concat(),
        )
    };
    let exif = segment(0xE1, &[b"Exif\0\0".as_slice(), &[0; 20]].concat());
    let xmp = segment(
        0xE1,
        &[b"http://ns.adobe.com/xap/1.0/\0".as_slice(), b"<x/>"].concat(),
    );
    let adobe = segment(
        0xEE,
        &[b"Adobe".as_slice(), &[0, 100, 0, 0, 0, 0, 1]].concat(),
    );
    let iptc = segment(0xED, &[b"Photoshop 3.0\0".as_slice(), &[0; 8]].concat());
    let dri = segment(0xDD, &[0, 4]);
    let com = segment(0xFE, b"note");
    for (name, extra) in [
        ("ICC", [icc(1), icc(2)].concat()),
        ("Exif", exif),
        ("XMP", xmp),
        ("Adobe", adobe),
        ("IPTC", iptc),
        ("DRI", dri),
        ("COM", com),
    ] {
        cases.push((format!("{name} avant A"), jpeg(&[&extra, &a])));
        cases.push((format!("A puis {name}"), jpeg(&[&a, &extra])));
    }
    cases
}

// Garde-fou : toute trame que zune-jpeg pourrait accepter (FF C0 à FF C2 à
// n'importe quel décalage, précision 8, longueur 8 + 3 × composantes,
// headers.rs l. 182-300) est minuscule.
fn assert_small_frames(bytes: &[u8]) {
    for at in 0..bytes.len().saturating_sub(9) {
        let length = u16::from_be_bytes([bytes[at + 2], bytes[at + 3]]);
        let accepted = bytes[at] == 0xFF
            && (0xC0..=0xC2).contains(&bytes[at + 1])
            && bytes[at + 4] == 8
            && length == 8 + 3 * u16::from(bytes[at + 9]);
        if accepted {
            let height = u16::from_be_bytes([bytes[at + 5], bytes[at + 6]]);
            let width = u16::from_be_bytes([bytes[at + 7], bytes[at + 8]]);
            assert!(
                width <= 64 && height <= 64,
                "trame {width} × {height} en {at}"
            );
        }
    }
}

fn typst_dimensions(format: ExchangeFormat, bytes: &[u8]) -> Option<(u32, u32)> {
    let image = RasterImage::plain(Bytes::new(bytes.to_vec()), format).ok()?;
    Some((image.width(), image.height()))
}

#[test]
fn jpeg_reading_never_differs_from_typst() {
    let mut agree = 0;
    let mut ours_only = 0;
    let mut typst_only = 0;
    for (name, bytes) in jpeg_cases() {
        assert_small_frames(&bytes);
        let ours = image_dimensions(ImageFormat::Jpeg, &bytes);
        let theirs = typst_dimensions(ExchangeFormat::Jpg, &bytes);
        match (ours, theirs) {
            (Some(ours), Some(theirs)) => {
                assert_eq!(ours, theirs, "{name}");
                agree += 1;
            }
            // Typst refuse l'en-tête : rien n'est décodé.
            (Some(_), None) => ours_only += 1,
            (None, Some(_)) => typst_only += 1,
            (None, None) => {}
        }
    }
    typst::comemo::evict(0);
    eprintln!(
        "JPEG : {agree} accords, {ours_only} refusés par Typst seul, {typst_only} par nous seuls"
    );
    // Le contrôle n'est pas vide : la plupart des marqueurs se lisent des
    // deux côtés.
    assert!(agree >= 400, "{agree} accords seulement");
}

fn png_after_ihdr(png: &[u8], chunks: &[Vec<u8>]) -> Vec<u8> {
    let mut bytes = png[..33].to_vec();
    for chunk in chunks {
        bytes.extend_from_slice(chunk);
    }
    bytes.extend_from_slice(&png[33..]);
    bytes
}

#[test]
fn png_reading_never_differs_from_typst() {
    let text = png_chunk(b"tEXt", b"Title\0Syntheo");
    let ztxt = png_chunk(
        b"zTXt",
        &[b"Comment\0\0".as_slice(), &zlib_zeros(64)].concat(),
    );
    let itxt = png_chunk(b"iTXt", b"XML:com.adobe.xmp\0\0\0\0\0<x/>");
    let icc = png_chunk(b"iCCP", &iccp_data(&zlib_zeros(560)));
    let dynamic = png_chunk(b"iCCP", &iccp_data(ZLIB_DYNAMIC_100));
    let phys = png_chunk(b"pHYs", &[0, 0, 0x0B, 0x13, 0, 0, 0x0B, 0x13, 1]);
    let private = png_chunk(b"teSt", &[0; 10]);
    let mut agree = 0;
    for png in [WIDE_PNG, TALL_PNG] {
        for chunks in [
            vec![],
            vec![text.clone(), ztxt.clone(), itxt.clone()],
            vec![icc.clone()],
            vec![dynamic.clone(), phys.clone()],
            vec![private.clone(), icc.clone(), text.clone()],
        ] {
            let bytes = png_after_ihdr(png, &chunks);
            let ours = image_dimensions(ImageFormat::Png, &bytes);
            let theirs = typst_dimensions(ExchangeFormat::Png, &bytes);
            assert!(theirs.is_some());
            assert_eq!(ours, theirs, "{} blocs", chunks.len());
            agree += 1;
        }
        let bytes = png_after_ihdr(png, std::slice::from_ref(&dynamic));
        assert_eq!(decoded_icc_bytes(ImageFormat::Png, &bytes), Some(100));
    }
    typst::comemo::evict(0);
    assert_eq!(agree, 10);
}
