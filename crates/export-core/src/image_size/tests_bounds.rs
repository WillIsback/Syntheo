// Reprise 2 de la revue, issue 807 : ce que le décodeur alloue avant ou
// pendant les pixels, au-delà de la taille de l'image. Fichiers fabriqués,
// jamais décodés ici.

use super::forge::{
    iccp_data, png_chunk, png_file, zlib_empty_fixed_blocks, zlib_stored, zlib_zeros,
};
use super::tests::{JPEG_SOS, anmf, detected, jpeg_sof, riff, webp_extended, webp_vp8_chunk};
use super::*;

const MIB: u64 = 1024 * 1024;

fn jpeg(segments: &[&[u8]]) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8];
    for segment in segments {
        bytes.extend_from_slice(segment);
    }
    bytes
}

fn app0(length: u16) -> Vec<u8> {
    let mut segment = vec![0xFF, 0xE0];
    segment.extend_from_slice(&length.to_be_bytes());
    segment.resize(2 + usize::from(length), 0);
    segment
}

// Fichier de la revue : APP0 de longueur 6, puis une trame 1 × 1 dont le
// segment couvre une trame 65 535 × 65 535. zune-jpeg 0.5.15 consomme 7
// octets pour cet APP0 (decoder.rs l. 571-592), avale le marqueur de la
// petite trame et décode la grande : 12,9 Go à la sonde.
#[test]
fn jpeg_app0_of_length_six_is_unreadable() {
    let mut cover = vec![0xFF, 0xC0, 0x00, 0x1E, 0x08, 0, 1, 0, 1, 1, 1, 0x11, 0];
    cover.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x11, 0x08, 0xFF, 0xFF, 0xFF, 0xFF]);
    cover.extend_from_slice(&[3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
    let bytes = jpeg(&[&app0(6), &cover, JPEG_SOS]);
    assert_eq!(bytes.len(), 56);
    assert_eq!(detected(&bytes), None);
    // Les autres longueurs se lisent comme zune-jpeg les lit.
    for length in (2..=17).filter(|length| *length != 6) {
        assert_eq!(
            detected(&jpeg(&[&app0(length), &jpeg_sof(3, 5), JPEG_SOS])),
            Some((3, 5)),
            "APP0 de longueur {length}"
        );
    }
}

// Chaque marqueur refusé, suivi d'une longueur valable puis d'une trame et
// du balayage : sans le refus, la lecture rendrait 3 × 5.
#[test]
fn jpeg_refused_markers_have_no_size_even_with_a_length() {
    let refused = [0x00, 0x01, 0xCC, 0xDC].into_iter().chain(0xD0..=0xD9);
    for marker in refused {
        let segment = [0xFF, marker, 0x00, 0x04, 0x00, 0x00];
        assert_eq!(
            detected(&jpeg(&[&segment, &jpeg_sof(3, 5), JPEG_SOS])),
            None,
            "FF {marker:02X}"
        );
    }
    // Un octet hors segment, entre la trame et le balayage.
    assert_eq!(detected(&jpeg(&[&jpeg_sof(3, 5), &[0x00], JPEG_SOS])), None);
}

// zune-jpeg ne décode que SOF0 à SOF2 : SOF3 et SOF5 à SOF15 sont pour lui
// des segments quelconques, sautés sans trame. Pas de taille.
#[test]
fn jpeg_frames_zune_does_not_decode_have_no_size() {
    let frames = [0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF];
    for marker in frames {
        let mut sof = jpeg_sof(3, 5);
        sof[1] = marker;
        assert_eq!(detected(&jpeg(&[&sof, JPEG_SOS])), None, "FF {marker:02X}");
        // Suivie d'une trame SOF0, que zune-jpeg décode : sans le refus,
        // la lecture rendrait 7 × 9.
        let bytes = jpeg(&[&sof, &jpeg_sof(7, 9), JPEG_SOS]);
        assert_eq!(detected(&bytes), None, "FF {marker:02X} puis SOF0");
    }
    // DHT (C4) et JPG (C8) ne sont pas des trames : sautés.
    for marker in [0xC4, 0xC8] {
        let segment = [0xFF, marker, 0x00, 0x02];
        assert_eq!(
            detected(&jpeg(&[&segment, &jpeg_sof(3, 5), JPEG_SOS])),
            Some((3, 5))
        );
    }
}

fn png_with(chunks: &[Vec<u8>]) -> Vec<u8> {
    png_file((1, 1, 8, 0), chunks, &zlib_stored(&[0, 0]))
}

// Fichier de la revue : PNG 1 × 1 dont le profil iCCP se décompresse en
// 512 Mio, avant le moindre pixel (png 0.18.1, stream.rs l. 1726, sans
// plafond). Le profil décompressé est mesuré ici, plafonné.
#[test]
fn png_icc_profile_over_the_cap_has_no_size() {
    let bomb = png_with(&[png_chunk(b"iCCP", &iccp_data(&zlib_zeros(512 * MIB)))]);
    assert!(bomb.len() < 4 * MIB as usize);
    assert_eq!(detected(&bomb), None);
    let over = png_with(&[png_chunk(
        b"iCCP",
        &iccp_data(&zlib_zeros(MAX_ICC_PROFILE_BYTES + 1)),
    )]);
    assert_eq!(detected(&over), None);

    let at_cap = png_with(&[png_chunk(
        b"iCCP",
        &iccp_data(&zlib_zeros(MAX_ICC_PROFILE_BYTES)),
    )]);
    assert_eq!(detected(&at_cap), Some((1, 1)));
    assert_eq!(
        decoded_icc_bytes(ImageFormat::Png, &at_cap),
        Some(MAX_ICC_PROFILE_BYTES)
    );
    assert_eq!(decoded_icc_bytes(ImageFormat::Png, &png_with(&[])), Some(0));
}

// Reprise 3 : un profil vide fait de millions de blocs vides (10 bits
// chacun) se décompresse en 0 octet, mais chaque bloc coûte un passage du
// compteur. Un profil compressé de plus de 4 Mio n'a pas de taille, sans
// être parcouru.
#[test]
fn png_icc_stream_over_the_cap_has_no_size() {
    let blocks = (MAX_ICC_PROFILE_BYTES * 8).div_ceil(10) + 1_000;
    let stream = zlib_empty_fixed_blocks(blocks);
    assert!(stream.len() as u64 > MAX_ICC_PROFILE_BYTES);
    let long = png_with(&[png_chunk(b"iCCP", &iccp_data(&stream))]);
    assert_eq!(detected(&long), None);
    assert_eq!(decoded_icc_bytes(ImageFormat::Png, &long), None);
    let short = png_with(&[png_chunk(
        b"iCCP",
        &iccp_data(&zlib_empty_fixed_blocks(1_000)),
    )]);
    assert_eq!(detected(&short), Some((1, 1)));
    assert_eq!(decoded_icc_bytes(ImageFormat::Png, &short), Some(0));
}

#[test]
fn png_icc_profile_must_be_readable_and_single() {
    let small = png_chunk(b"iCCP", &iccp_data(&zlib_zeros(3_000)));
    assert_eq!(
        detected(&png_with(std::slice::from_ref(&small))),
        Some((1, 1))
    );
    // Deux profils, un profil illisible ou tronqué : pas de taille.
    assert_eq!(detected(&png_with(&[small.clone(), small.clone()])), None);
    let mut broken = iccp_data(&zlib_zeros(3_000));
    broken[8] = 0x77;
    assert_eq!(detected(&png_with(&[png_chunk(b"iCCP", &broken)])), None);
    let mut no_name = iccp_data(&zlib_zeros(3_000));
    no_name.drain(..6);
    assert_eq!(detected(&png_with(&[png_chunk(b"iCCP", &no_name)])), None);
    let truncated = png_with(std::slice::from_ref(&small));
    assert_eq!(detected(&truncated[..40]), None);
    // Après les données, png refuse le bloc sans le décompresser.
    let mut after = png_with(&[]);
    let end = after.len() - 12;
    after.splice(end..end, small);
    assert_eq!(detected(&after), Some((1, 1)));
    // Texte compressé : gardé tel quel par png, jamais décompressé par Typst.
    let ztxt = png_chunk(
        b"zTXt",
        &[b"Comment\0\0".as_slice(), &zlib_zeros(512 * MIB)].concat(),
    );
    assert_eq!(detected(&png_with(&[ztxt])), Some((1, 1)));
}

// image-webp 0.2.4 lit le bloc ICCP d'un VP8X dans un tampon de la taille
// déclarée (decoder.rs l. 622-644, sans plafond) : jusqu'à 4 Gio pour un
// fichier de 50 octets.
#[test]
fn webp_icc_chunk_over_the_cap_has_no_size() {
    let mut huge = b"ICCP".to_vec();
    huge.extend_from_slice(&0xFFFF_FFF0u32.to_le_bytes());
    let vp8 = webp_vp8_chunk(1, 1);
    let bytes = webp_extended(0x20, (1, 1), &[vp8.clone(), huge.clone()]);
    assert!(bytes.len() < 64);
    assert_eq!(detected(&bytes), None);

    let over = (MAX_ICC_PROFILE_BYTES + 1) as u32;
    let mut header = b"ICCP".to_vec();
    header.extend_from_slice(&over.to_le_bytes());
    assert_eq!(
        detected(&webp_extended(0x20, (1, 1), &[vp8.clone(), header])),
        None
    );

    let small = riff(b"ICCP", &[0; 3_000]);
    assert_eq!(
        detected(&webp_extended(0x20, (1, 1), &[small, vp8.clone()])),
        Some((1, 1))
    );
    // image-webp lit aussi les deux premiers sous-blocs de la première trame.
    let anim = riff(b"ANIM", &[0; 6]);
    let vp8l = riff(b"VP8L", &webp_lossless(1, 1));
    let frame = anmf((1, 1), &[vp8l, huge]);
    assert_eq!(detected(&webp_extended(0x22, (1, 1), &[anim, frame])), None);
}

fn webp_lossless(width: u32, height: u32) -> Vec<u8> {
    super::tests::webp_lossless_header(width, height)[20..].to_vec()
}

fn iccp_named(name: &[u8], method: u8) -> Vec<u8> {
    let mut data = name.to_vec();
    data.extend_from_slice(&[0, method]);
    data.extend_from_slice(&zlib_zeros(100));
    png_chunk(b"iCCP", &data)
}

// png 0.18.1 refuse une méthode de compression autre que 0.
#[test]
fn png_icc_method_other_than_zero_has_no_size() {
    assert_eq!(
        detected(&png_with(&[iccp_named(b"profil", 0)])),
        Some((1, 1))
    );
    for method in [1, 8, 0xFF] {
        assert_eq!(
            detected(&png_with(&[iccp_named(b"profil", method)])),
            None,
            "méthode {method}"
        );
    }
}

// Nom de 1 à 79 octets : 80 octets, pas de taille.
#[test]
fn png_icc_name_of_eighty_bytes_has_no_size() {
    assert_eq!(
        detected(&png_with(&[iccp_named(&[b'n'; 1], 0)])),
        Some((1, 1))
    );
    assert_eq!(
        detected(&png_with(&[iccp_named(&[b'n'; 79], 0)])),
        Some((1, 1))
    );
    assert_eq!(detected(&png_with(&[iccp_named(&[b'n'; 80], 0)])), None);
}

// Flux zlib en blocs stockés de `len` octets exactement : il se décompresse
// en moins de `len` octets (5 octets d'en-tête par bloc de 64 Kio, 6 pour
// zlib), la seule borne en jeu est donc celle du flux compressé.
fn stored_stream_of(len: u64) -> Vec<u8> {
    let blocks = len.div_ceil(65_535 + 5);
    let data = vec![0u8; (len - 6 - 5 * blocks) as usize];
    let stream = zlib_stored(&data);
    assert_eq!(stream.len() as u64, len);
    stream
}

#[test]
fn png_icc_stream_bound_is_exactly_four_mib() {
    let at_cap = png_with(&[png_chunk(
        b"iCCP",
        &iccp_data(&stored_stream_of(MAX_ICC_PROFILE_BYTES)),
    )]);
    assert_eq!(detected(&at_cap), Some((1, 1)));
    let over = png_with(&[png_chunk(
        b"iCCP",
        &iccp_data(&stored_stream_of(MAX_ICC_PROFILE_BYTES + 1)),
    )]);
    assert_eq!(detected(&over), None);
}

#[test]
fn webp_icc_bound_is_exactly_four_mib() {
    let iccp = |size: u64| {
        let mut header = b"ICCP".to_vec();
        header.extend_from_slice(&(size as u32).to_le_bytes());
        header
    };
    let vp8 = webp_vp8_chunk(1, 1);
    let at_cap = webp_extended(0x20, (1, 1), &[vp8.clone(), iccp(MAX_ICC_PROFILE_BYTES)]);
    assert_eq!(detected(&at_cap), Some((1, 1)));
    let over = webp_extended(0x20, (1, 1), &[vp8, iccp(MAX_ICC_PROFILE_BYTES + 1)]);
    assert_eq!(detected(&over), None);
}

// Longueurs lues du fichier : sur une cible 32 bits, un bloc proche de 4 Gio
// mène la position au bout de `usize`. Lecture refusée, sans débordement.
#[test]
fn offsets_near_the_end_of_usize_are_refused() {
    let bytes = [0u8; 16];
    for at in usize::MAX - 4..=usize::MAX {
        assert_eq!(u16_be(&bytes, at), None);
        assert_eq!(u16_le(&bytes, at), None);
        assert_eq!(u24_le(&bytes, at), None);
        assert_eq!(u32_be(&bytes, at), None);
        assert_eq!(u32_le(&bytes, at), None);
    }
    for at in usize::MAX - 8..=usize::MAX {
        assert!(riff_chunk(&bytes, at).is_none());
    }
    let mut huge = png_with(&[]);
    huge.splice(
        33..33,
        0xFFFF_FFF0u32.to_be_bytes().into_iter().chain(*b"teSt"),
    );
    assert_eq!(detected(&huge), None);
}
