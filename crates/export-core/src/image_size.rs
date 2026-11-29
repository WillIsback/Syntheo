// Taille d'une image lue dans son en-tête, sans aucun décodeur (issue 807).
//
// Typst décode une image entière dès qu'elle est sondée, sans plafond de
// largeur ni de hauteur : un PNG de quelques dizaines d'octets peut annoncer
// 100 000 × 100 000 pixels, soit 40 Go à allouer, et un refus d'allocation
// arrête toute l'application. Les dimensions sont donc lues ici, à la main,
// avant toute sonde : une image dont l'en-tête ne se lit pas, ou qui dépasse
// les plafonds de pixels, reste son texte alternatif.

use crate::ImageFormat;

/// Plafond par image, en pixels décodés : une photo de 12 Mpx, un écran 6K
/// (20 Mpx) ou une longue capture de page (1 290 × 30 000) passent ; un
/// décodage reste sous 160 Mo en RGBA 8 bits.
pub const MAX_IMAGE_PIXELS: u64 = 40_000_000;

/// Plafond cumulé d'un PDF, mémo et synthèse réunis : une douzaine de photos
/// de 12 Mpx, comme le budget de 48 Mo en octets.
pub const MAX_TOTAL_IMAGE_PIXELS: u64 = 160_000_000;

/// Largeur et hauteur annoncées par l'en-tête, sans rien décoder. `None` :
/// en-tête tronqué, illisible ou dimension nulle.
pub fn image_dimensions(format: ImageFormat, bytes: &[u8]) -> Option<(u32, u32)> {
    let (width, height) = match format {
        ImageFormat::Png => png_dimensions(bytes),
        ImageFormat::Jpeg => jpeg_dimensions(bytes),
        ImageFormat::Gif => gif_screen(bytes).map(|screen| (screen.width, screen.height)),
        ImageFormat::Webp => webp_dimensions(bytes),
    }?;
    (width > 0 && height > 0).then_some((width, height))
}

/// Pixels que le décodage alloue. Pour un GIF, la première image peut sortir
/// de l'écran logique : elle est alors décodée dans un tampon à part, compté
/// en plus.
pub fn decoded_pixels(format: ImageFormat, bytes: &[u8]) -> Option<u64> {
    let (width, height) = image_dimensions(format, bytes)?;
    let screen = u64::from(width) * u64::from(height);
    if format != ImageFormat::Gif {
        return Some(screen);
    }
    let frame = gif_first_frame(bytes)?;
    let covers_screen =
        frame.left == 0 && frame.width == width && frame.top + frame.height <= height;
    if covers_screen {
        Some(screen)
    } else {
        Some(screen + u64::from(frame.width) * u64::from(frame.height))
    }
}

fn u16_be(bytes: &[u8], at: usize) -> Option<u32> {
    let pair = bytes.get(at..at + 2)?;
    Some(u32::from(u16::from_be_bytes([pair[0], pair[1]])))
}

fn u16_le(bytes: &[u8], at: usize) -> Option<u32> {
    let pair = bytes.get(at..at + 2)?;
    Some(u32::from(u16::from_le_bytes([pair[0], pair[1]])))
}

fn u24_le(bytes: &[u8], at: usize) -> Option<u32> {
    let triple = bytes.get(at..at + 3)?;
    Some(u32::from_le_bytes([triple[0], triple[1], triple[2], 0]))
}

fn u32_be(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn u32_le(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

// PNG : le bloc IHDR suit toujours la signature, largeur puis hauteur sur
// quatre octets. Une image animée (APNG) n'a pas d'image plus grande.
fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if u32_be(bytes, 8)? != 13 || bytes.get(12..16)? != b"IHDR" {
        return None;
    }
    Some((u32_be(bytes, 16)?, u32_be(bytes, 20)?))
}

// JPEG : segments parcourus jusqu'au balayage (SOS), sur la même chaîne que
// zune-jpeg, le décodeur de Typst, qui alloue d'après la trame (SOF) trouvée
// avant ce balayage. Tout ce que zune-jpeg lirait autrement n'a pas de taille
// (issue 807) : il donne une longueur aux marqueurs TEM (01), RSTn (D0-D7) et
// SOI (D8), saute 00 comme un bourrage, cherche le marqueur suivant octet par
// octet entre deux segments et saute comme un segment quelconque les trames
// autres que SOF0 à SOF2. D'où : ces marqueurs, un octet autre que 0xFF entre
// deux segments, une deuxième trame ou une trame sans balayage, pas de taille.
fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    let mut frame = None;
    loop {
        if *bytes.get(at)? != 0xFF {
            return None;
        }
        // Octets de remplissage 0xFF avant le marqueur.
        while *bytes.get(at + 1)? == 0xFF {
            at += 1;
        }
        let marker = *bytes.get(at + 1)?;
        at += 2;
        match marker {
            0xDA => return frame,
            // Bourrage, TEM, RSTn, SOI, EOI, DAC, DNL.
            0x00 | 0x01 | 0xD0..=0xD9 | 0xCC | 0xDC => return None,
            // Trames ; DHT (C4) et JPG (C8) n'en sont pas.
            0xC0..=0xCF if !matches!(marker, 0xC4 | 0xC8) => {
                if frame.is_some() {
                    return None;
                }
                frame = Some((u16_be(bytes, at + 5)?, u16_be(bytes, at + 3)?));
            }
            _ => {}
        }
        let length = usize::try_from(u16_be(bytes, at)?).ok()?;
        if length < 2 {
            return None;
        }
        at += length;
    }
}

struct GifScreen {
    width: u32,
    height: u32,
}

struct GifFrame {
    left: u32,
    top: u32,
    width: u32,
    height: u32,
}

fn gif_screen(bytes: &[u8]) -> Option<GifScreen> {
    Some(GifScreen {
        width: u16_le(bytes, 6)?,
        height: u16_le(bytes, 8)?,
    })
}

// GIF : la palette globale et les extensions (sous-blocs terminés par une
// longueur nulle) sont sautées jusqu'au premier descripteur d'image, le seul
// que Typst décode.
fn gif_first_frame(bytes: &[u8]) -> Option<GifFrame> {
    let packed = *bytes.get(10)?;
    let mut at = 13;
    if packed & 0x80 != 0 {
        at += 3 << ((packed & 0x07) + 1);
    }
    loop {
        match *bytes.get(at)? {
            0x2C => {
                return Some(GifFrame {
                    left: u16_le(bytes, at + 1)?,
                    top: u16_le(bytes, at + 3)?,
                    width: u16_le(bytes, at + 5)?,
                    height: u16_le(bytes, at + 7)?,
                });
            }
            0x21 => {
                at += 2;
                loop {
                    let length = usize::from(*bytes.get(at)?);
                    at += 1 + length;
                    if length == 0 {
                        break;
                    }
                }
            }
            _ => return None,
        }
    }
}

// WebP : premier bloc après « WEBP ». VP8 (avec perte) et VP8L (sans perte)
// portent la taille de l'image, VP8X celle du canevas.
fn webp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let (chunk, data, size) = riff_chunk(bytes, 12)?;
    match chunk {
        b"VP8X" => webp_extended_dimensions(bytes, data, size),
        _ => webp_image_dimensions(bytes, chunk, data),
    }
}

/// Bloc RIFF qui commence en `at` : type, début des données, taille déclarée.
fn riff_chunk(bytes: &[u8], at: usize) -> Option<(&[u8], usize, usize)> {
    let chunk = bytes.get(at..at + 4)?;
    let size = usize::try_from(u32_le(bytes, at + 4)?).ok()?;
    Some((chunk, at + 8, size))
}

/// Début du bloc suivant : les données sont complétées à une taille paire.
fn next_chunk(data: usize, size: usize) -> Option<usize> {
    data.checked_add(size)?.checked_add(size & 1)
}

fn webp_image_dimensions(bytes: &[u8], chunk: &[u8], data: usize) -> Option<(u32, u32)> {
    match chunk {
        b"VP8 " => {
            if bytes.get(data + 3..data + 6)? != [0x9D, 0x01, 0x2A] {
                return None;
            }
            Some((
                u16_le(bytes, data + 6)? & 0x3FFF,
                u16_le(bytes, data + 8)? & 0x3FFF,
            ))
        }
        b"VP8L" => {
            if *bytes.get(data)? != 0x2F {
                return None;
            }
            let bits = u32_le(bytes, data + 1)?;
            Some(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
        }
        _ => None,
    }
}

// VP8X : image-webp 0.2.4 alloue d'après l'en-tête de l'image intérieure et
// ne le compare au canevas (ou à la trame d'une animation) qu'après décodage
// (issue 807). L'image décodée est le premier bloc VP8 ou VP8L, ou pour une
// animation l'image de la première trame (ANMF) ; d'une autre taille que le
// canevas ou que la trame, pas de taille.
fn webp_extended_dimensions(bytes: &[u8], data: usize, size: usize) -> Option<(u32, u32)> {
    let animated = *bytes.get(data)? & 0x02 != 0;
    let canvas = (u24_le(bytes, data + 4)? + 1, u24_le(bytes, data + 7)? + 1);
    let mut at = next_chunk(data, size)?;
    loop {
        let (chunk, inner, inner_size) = riff_chunk(bytes, at)?;
        match (animated, chunk) {
            (false, b"VP8 " | b"VP8L") => {
                let image = webp_image_dimensions(bytes, chunk, inner)?;
                return (image == canvas).then_some(canvas);
            }
            (true, b"ANMF") => {
                let frame = (u24_le(bytes, inner + 6)? + 1, u24_le(bytes, inner + 9)? + 1);
                let image = webp_frame_image(bytes, inner + 16)?;
                return (image == frame).then_some(canvas);
            }
            _ => at = next_chunk(inner, inner_size)?,
        }
    }
}

// Image d'une trame d'animation, après les 16 octets de l'en-tête de trame.
// Une couche alpha (ALPH) peut la précéder : le bloc suivant est alors
// décodé comme VP8 quel que soit son type, il doit donc en être un.
fn webp_frame_image(bytes: &[u8], at: usize) -> Option<(u32, u32)> {
    let (chunk, data, size) = riff_chunk(bytes, at)?;
    if chunk != b"ALPH" {
        return webp_image_dimensions(bytes, chunk, data);
    }
    let (chunk, data, _) = riff_chunk(bytes, next_chunk(data, size)?)?;
    (chunk == b"VP8 ")
        .then(|| webp_image_dimensions(bytes, chunk, data))
        .flatten()
}

#[cfg(test)]
pub(crate) mod tests;
