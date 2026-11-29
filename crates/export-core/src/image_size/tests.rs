// En-têtes fabriqués de quelques dizaines d'octets : ils annoncent des
// dimensions démesurées mais ne doivent JAMAIS atteindre un décodeur (il
// allouerait pour de bon). Seule la lecture d'en-tête les voit.

use super::*;

const WIDE_PNG: &[u8] = include_bytes!("../../tests/fixtures/wide.png");
const TALL_PNG: &[u8] = include_bytes!("../../tests/fixtures/tall.png");
const PHOTO_JPG: &[u8] = include_bytes!("../../tests/fixtures/photo.jpg");
const DOT_GIF: &[u8] = include_bytes!("../../tests/fixtures/dot.gif");
const GREY_WEBP: &[u8] = include_bytes!("../../tests/fixtures/grey.webp");

pub(crate) fn png_header(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    // 1 bit, niveaux de gris : le cas du PNG uni de 440 Ko qui écrit 3,6 Go.
    bytes.extend_from_slice(&[1, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Début des données : la lecture des blocs s'arrête là.
    bytes.extend_from_slice(b"\0\0\0\0IDAT\0\0\0\0");
    bytes
}

fn jpeg_header(sof: u8, width: u16, height: u16) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8];
    // APP0 (JFIF) à sauter, puis un octet de bourrage avant la trame.
    bytes.extend_from_slice(&[0xFF, 0xE0, 0x00, 0x10]);
    bytes.extend_from_slice(b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
    bytes.extend_from_slice(&[0xFF, 0xFF, sof, 0x00, 0x11, 0x08]);
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&[3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
    bytes.extend_from_slice(JPEG_SOS);
    bytes
}

// Balayage minimal à trois composantes : la lecture s'arrête là, comme celle
// de zune-jpeg.
pub(crate) const JPEG_SOS: &[u8] = &[
    0xFF, 0xDA, 0x00, 0x0C, 0x03, 1, 0x00, 2, 0x11, 3, 0x11, 0x00, 0x3F, 0x00,
];

// Trame à une composante (longueur 11), comme zune-jpeg l'exige.
pub(crate) fn jpeg_sof(width: u16, height: u16) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xC0, 0x00, 0x0B, 0x08];
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&[1, 1, 0x11, 0]);
    bytes
}

// Trame à trois composantes (longueur 17), puis le balayage.
pub(crate) fn jpeg_huge_tail() -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xC0, 0x00, 0x11, 0x08, 0xFF, 0xFF, 0xFF, 0xFF];
    bytes.extend_from_slice(&[3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
    bytes.extend_from_slice(JPEG_SOS);
    bytes
}

// Fichier de la revue (environ 65 Ko) : `FF D8`, un marqueur `FF xx` que
// l'ancienne lecture croyait sans longueur, une trame 1 × 1, du remplissage,
// puis une trame 65 535 × 65 535. zune-jpeg lit `FF C0` comme la longueur du
// marqueur (0xFFC0), saute la petite trame et tombe sur la grande, en 65 476.
pub(crate) fn jpeg_lengthless_marker(marker: u8) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8, 0xFF, marker];
    bytes.extend_from_slice(&jpeg_sof(1, 1));
    bytes.resize(4 + 0xFFC0, 0);
    bytes.extend_from_slice(&jpeg_huge_tail());
    bytes
}

// `FF 00 00 40` : zune-jpeg saute 00 comme un bourrage et lit le marqueur 0x40
// (longueur en 6, 14 octets : la grande trame en 20) ; l'ancienne lecture
// prenait 00 pour un marqueur de longueur 0x0040 et trouvait la petite trame
// en 68, après tout ce que zune-jpeg lit.
pub(crate) fn jpeg_stuffed_marker() -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8, 0xFF, 0x00, 0x00, 0x40, 0x00, 0x0E];
    bytes.resize(20, 0);
    bytes.extend_from_slice(&jpeg_huge_tail());
    bytes.resize(68, 0);
    bytes.extend_from_slice(&jpeg_sof(1, 1));
    bytes.extend_from_slice(JPEG_SOS);
    bytes
}

// Écran logique, palette globale de deux couleurs, une extension de contrôle,
// puis le descripteur de la première image.
pub(crate) fn gif_header(screen: (u16, u16), frame: (u16, u16, u16, u16)) -> Vec<u8> {
    let mut bytes = b"GIF89a".to_vec();
    bytes.extend_from_slice(&screen.0.to_le_bytes());
    bytes.extend_from_slice(&screen.1.to_le_bytes());
    bytes.extend_from_slice(&[0x80, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0xFF]);
    bytes.extend_from_slice(&[0x21, 0xF9, 0x04, 0, 0, 0, 0, 0x00]);
    bytes.push(0x2C);
    for value in [frame.0, frame.1, frame.2, frame.3] {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    bytes.push(0);
    bytes
}

fn webp_header(chunk: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut bytes = b"RIFF\0\0\0\0WEBP".to_vec();
    bytes.extend_from_slice(chunk);
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(data);
    bytes
}

pub(crate) fn webp_lossless_header(width: u32, height: u32) -> Vec<u8> {
    let bits = (width - 1) | ((height - 1) << 14);
    let mut data = vec![0x2F];
    data.extend_from_slice(&bits.to_le_bytes());
    webp_header(b"VP8L", &data)
}

fn webp_lossy_header(width: u16, height: u16) -> Vec<u8> {
    let mut data = vec![0, 0, 0, 0x9D, 0x01, 0x2A];
    data.extend_from_slice(&width.to_le_bytes());
    data.extend_from_slice(&height.to_le_bytes());
    webp_header(b"VP8 ", &data)
}

fn u24(value: u32) -> [u8; 3] {
    let [a, b, c, _] = value.to_le_bytes();
    [a, b, c]
}

// Bloc RIFF complété à une taille paire.
pub(crate) fn riff(chunk: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut bytes = chunk.to_vec();
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(data);
    if data.len() % 2 == 1 {
        bytes.push(0);
    }
    bytes
}

fn vp8_frame(width: u16, height: u16) -> Vec<u8> {
    webp_lossy_header(width, height)[20..].to_vec()
}

pub(crate) fn webp_vp8_chunk(width: u16, height: u16) -> Vec<u8> {
    riff(b"VP8 ", &vp8_frame(width, height))
}

fn vp8l_frame(width: u32, height: u32) -> Vec<u8> {
    webp_lossless_header(width, height)[20..].to_vec()
}

// Canevas VP8X (drapeau 0x02 : animation), puis les blocs donnés.
pub(crate) fn webp_extended(flags: u8, canvas: (u32, u32), chunks: &[Vec<u8>]) -> Vec<u8> {
    let mut data = vec![flags, 0, 0, 0];
    data.extend_from_slice(&u24(canvas.0 - 1));
    data.extend_from_slice(&u24(canvas.1 - 1));
    let mut bytes = webp_header(b"VP8X", &data);
    for chunk in chunks {
        bytes.extend_from_slice(chunk);
    }
    bytes
}

// Trame d'animation : position nulle, taille, durée, drapeaux, puis l'image.
pub(crate) fn anmf(frame: (u32, u32), inner: &[Vec<u8>]) -> Vec<u8> {
    let mut data = vec![0; 6];
    data.extend_from_slice(&u24(frame.0 - 1));
    data.extend_from_slice(&u24(frame.1 - 1));
    data.extend_from_slice(&[100, 0, 0, 0]);
    for chunk in inner {
        data.extend_from_slice(chunk);
    }
    riff(b"ANMF", &data)
}

pub(crate) fn detected(bytes: &[u8]) -> Option<(u32, u32)> {
    image_dimensions(ImageFormat::detect(bytes)?, bytes)
}

#[test]
fn real_fixtures_give_their_dimensions() {
    assert_eq!(detected(WIDE_PNG), Some((16, 12)));
    assert_eq!(detected(TALL_PNG), Some((20, 400)));
    assert_eq!(detected(PHOTO_JPG), Some((16, 12)));
    assert_eq!(detected(DOT_GIF), Some((4, 4)));
    assert_eq!(detected(GREY_WEBP), Some((8, 8)));
    assert_eq!(decoded_pixels(ImageFormat::Gif, DOT_GIF), Some(16));
}

#[test]
fn forged_headers_give_their_announced_dimensions() {
    assert_eq!(
        detected(&png_header(100_000, 100_000)),
        Some((100_000, 100_000))
    );
    assert_eq!(detected(&png_header(u32::MAX, 7)), Some((u32::MAX, 7)));
    for sof in [0xC0, 0xC1, 0xC2] {
        assert_eq!(
            detected(&jpeg_header(sof, 65_535, 60_000)),
            Some((65_535, 60_000)),
            "SOF {sof:#x}"
        );
    }
    assert_eq!(
        detected(&gif_header((65_535, 65_535), (0, 0, 1, 1))),
        Some((65_535, 65_535))
    );
    assert_eq!(
        detected(&webp_lossy_header(16_383, 16_383)),
        Some((16_383, 16_383))
    );
    assert_eq!(
        detected(&webp_lossless_header(16_384, 16_384)),
        Some((16_384, 16_384))
    );
    let vp8 = riff(b"VP8 ", &vp8_frame(16_383, 16_383));
    assert_eq!(
        detected(&webp_extended(0x10, (16_383, 16_383), &[vp8])),
        Some((16_383, 16_383))
    );
}

// Plus de 4 Gpx : le compte tient sur 64 bits sans déborder.
#[test]
fn pixel_count_does_not_overflow() {
    let bytes = png_header(u32::MAX, u32::MAX);
    assert_eq!(
        decoded_pixels(ImageFormat::Png, &bytes),
        Some(u64::from(u32::MAX) * u64::from(u32::MAX))
    );
}

// Une première image qui sort de l'écran logique est décodée dans un tampon
// à part : ses pixels comptent en plus.
#[test]
fn gif_first_frame_outside_the_screen_is_counted() {
    let inside = gif_header((100, 50), (0, 10, 100, 40));
    assert_eq!(decoded_pixels(ImageFormat::Gif, &inside), Some(5_000));
    let outside = gif_header((1, 1), (0, 0, 65_535, 65_535));
    assert_eq!(
        decoded_pixels(ImageFormat::Gif, &outside),
        Some(1 + 65_535 * 65_535)
    );
    // Sans descripteur d'image : rien à décoder, rien à admettre.
    let mut no_frame = inside[..inside.len() - 10].to_vec();
    no_frame.push(0x3B);
    assert_eq!(decoded_pixels(ImageFormat::Gif, &no_frame), None);
}

// En-tête tronqué, incohérent ou dimension nulle : pas de taille.
#[test]
fn unreadable_headers_have_no_size() {
    let png = png_header(10, 10);
    for end in [0, 8, 16, 20, 23] {
        assert_eq!(
            image_dimensions(ImageFormat::Png, &png[..end]),
            None,
            "{end}"
        );
    }
    let mut not_ihdr = png.clone();
    not_ihdr[12..16].copy_from_slice(b"IDAT");
    assert_eq!(image_dimensions(ImageFormat::Png, &not_ihdr), None);
    assert_eq!(image_dimensions(ImageFormat::Png, &png_header(0, 10)), None);

    let jpeg = jpeg_header(0xC0, 10, 10);
    for end in [2, 4, 10, 29] {
        assert_eq!(
            image_dimensions(ImageFormat::Jpeg, &jpeg[..end]),
            None,
            "{end}"
        );
    }
    // Balayage avant toute trame, longueur de segment invalide, hauteur nulle.
    assert_eq!(
        image_dimensions(ImageFormat::Jpeg, &[0xFF, 0xD8, 0xFF, 0xDA]),
        None
    );
    assert_eq!(
        image_dimensions(ImageFormat::Jpeg, &[0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x01]),
        None
    );
    assert_eq!(
        image_dimensions(ImageFormat::Jpeg, &jpeg_header(0xC0, 10, 0)),
        None
    );
    // DHT (0xC4) n'est pas une trame : elle est sautée.
    let mut dht_first = vec![0xFF, 0xD8, 0xFF, 0xC4, 0x00, 0x02];
    dht_first.extend_from_slice(&jpeg_header(0xC0, 7, 9)[2..]);
    assert_eq!(
        image_dimensions(ImageFormat::Jpeg, &dht_first),
        Some((7, 9))
    );

    assert_eq!(image_dimensions(ImageFormat::Gif, b"GIF89a\x01"), None);
    let mut bad_vp8 = webp_lossy_header(10, 10);
    bad_vp8[23] = 0;
    assert_eq!(image_dimensions(ImageFormat::Webp, &bad_vp8), None);
    let mut bad_vp8l = webp_lossless_header(10, 10);
    bad_vp8l[20] = 0;
    assert_eq!(image_dimensions(ImageFormat::Webp, &bad_vp8l), None);
    assert_eq!(
        image_dimensions(ImageFormat::Webp, &webp_header(b"ALPH", &[0; 10])),
        None
    );
    assert_eq!(
        image_dimensions(ImageFormat::Webp, b"RIFF\0\0\0\0WEBP"),
        None
    );
}

// Revue, issue 807 : la lecture JPEG doit suivre la même chaîne de segments
// que zune-jpeg (le décodeur de Typst), sinon un fichier annonce 1 × 1 au
// plafond et fait allouer 65 535 × 65 535 × 3 (12,9 Go) à la sonde. Tout ce
// que zune-jpeg lit autrement que nous n'a pas de taille.
#[test]
fn jpeg_tem_and_restart_markers_are_unreadable() {
    for marker in [0x01, 0xD0, 0xD7] {
        assert_eq!(
            detected(&jpeg_lengthless_marker(marker)),
            None,
            "FF {marker:02X}"
        );
    }
}

#[test]
fn jpeg_stuffed_marker_is_unreadable() {
    assert_eq!(detected(&jpeg_stuffed_marker()), None);
}

// zune-jpeg ne connaît que SOF0 à SOF2 et saute les autres trames comme des
// segments quelconques : deux trames avant le balayage, pas de taille.
#[test]
fn jpeg_second_frame_before_the_scan_is_unreadable() {
    let mut bytes = vec![0xFF, 0xD8];
    let mut small = jpeg_sof(1, 1);
    small[1] = 0xC3;
    bytes.extend_from_slice(&small);
    bytes.extend_from_slice(&jpeg_huge_tail());
    assert_eq!(detected(&bytes), None);
}

// zune-jpeg cherche le marqueur suivant octet par octet : un octet autre que
// 0xFF entre deux segments, ou une trame sans balayage, pas de taille.
#[test]
fn jpeg_junk_or_missing_scan_is_unreadable() {
    let mut junk = vec![0xFF, 0xD8];
    junk.extend_from_slice(&jpeg_sof(1, 1));
    junk.push(0x00);
    junk.extend_from_slice(&jpeg_huge_tail());
    assert_eq!(detected(&junk), None);

    let mut no_scan = vec![0xFF, 0xD8];
    no_scan.extend_from_slice(&jpeg_sof(1, 1));
    assert_eq!(detected(&no_scan), None);

    let mut eoi = no_scan.clone();
    eoi.extend_from_slice(&[0xFF, 0xD9]);
    assert_eq!(detected(&eoi), None);

    let mut ok = no_scan;
    ok.extend_from_slice(JPEG_SOS);
    assert_eq!(detected(&ok), Some((1, 1)));
}

// image-webp 0.2.4 alloue d'après l'en-tête de l'image VP8 intérieure et ne
// le compare au canevas qu'après décodage : une image intérieure d'une autre
// taille que le canevas (ou que la trame d'une animation) n'a pas de taille.
#[test]
fn webp_extended_inner_image_must_match_the_canvas() {
    let huge = webp_vp8_chunk(16_383, 16_383);
    let alph = riff(b"ALPH", &[0; 5]);
    let iccp = riff(b"ICCP", &[0; 3]);
    assert_eq!(
        detected(&webp_extended(0x10, (1, 1), std::slice::from_ref(&huge))),
        None
    );
    assert_eq!(
        detected(&webp_extended(
            0x30,
            (1, 1),
            &[iccp.clone(), alph.clone(), huge.clone()]
        )),
        None
    );
    let anim = riff(b"ANIM", &[0; 6]);
    let frame = anmf((1, 1), std::slice::from_ref(&huge));
    assert_eq!(
        detected(&webp_extended(0x02, (1, 1), &[anim.clone(), frame])),
        None
    );
    let frame = anmf((1, 1), &[alph.clone(), huge]);
    assert_eq!(
        detected(&webp_extended(0x12, (1, 1), &[anim.clone(), frame])),
        None
    );
    // Sans image du tout, rien à admettre.
    assert_eq!(
        detected(&webp_extended(0x10, (1, 1), std::slice::from_ref(&iccp))),
        None
    );
}

#[test]
fn webp_extended_inner_image_of_the_canvas_size_is_read() {
    let vp8 = riff(b"VP8 ", &vp8_frame(30, 20));
    let vp8l = riff(b"VP8L", &vp8l_frame(30, 20));
    let alph = riff(b"ALPH", &[0; 5]);
    assert_eq!(
        detected(&webp_extended(0, (30, 20), std::slice::from_ref(&vp8))),
        Some((30, 20))
    );
    assert_eq!(
        detected(&webp_extended(0, (30, 20), std::slice::from_ref(&vp8l))),
        Some((30, 20))
    );
    assert_eq!(
        detected(&webp_extended(0x10, (30, 20), &[alph.clone(), vp8.clone()])),
        Some((30, 20))
    );
    let anim = riff(b"ANIM", &[0; 6]);
    let lossless = anmf((10, 5), &[riff(b"VP8L", &vp8l_frame(10, 5))]);
    let lossy = anmf((10, 5), &[alph, riff(b"VP8 ", &vp8_frame(10, 5))]);
    for frame in [lossless, lossy] {
        assert_eq!(
            detected(&webp_extended(0x12, (30, 20), &[anim.clone(), frame])),
            Some((30, 20))
        );
    }
}
