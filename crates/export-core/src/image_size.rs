// Taille d'une image lue dans son en-tête, sans aucun décodeur (issue 807).
//
// Typst décode une image entière dès qu'elle est sondée, sans plafond de
// largeur ni de hauteur : un PNG de quelques dizaines d'octets peut annoncer
// 100 000 × 100 000 pixels, soit 40 Go à allouer, et un refus d'allocation
// arrête toute l'application. Les dimensions sont donc lues ici, à la main,
// avant toute sonde : une image dont l'en-tête ne se lit pas, ou qui dépasse
// les plafonds de pixels, reste son texte alternatif.

use crate::ImageFormat;

mod inflate;

/// Plafond par image, en pixels décodés : une photo de 12 Mpx, un écran 6K
/// (20 Mpx) ou une longue capture de page (1 290 × 30 000) passent ; un
/// décodage reste sous 160 Mo en RGBA 8 bits.
pub const MAX_IMAGE_PIXELS: u64 = 40_000_000;

/// Plafond cumulé d'un PDF, mémo et synthèse réunis : une douzaine de photos
/// de 12 Mpx, comme le budget de 48 Mio en octets. Pic de RSS mesuré pour un
/// export à ce plafond (images/peak.rs, quatre images de 40 Mpx, sonde puis
/// rendu, build de débogage) : 3 129 Mio en PNG RGBA 16 bits au pire cas,
/// soit le décodage sur 8 octets par pixel (1 221 Mio), la copie RGB 8 bits
/// et le canal alpha de typst-pdf (610 Mio) et un PDF de 610 Mio, car des
/// lignes de plus de 32 Kio que PNG compresse (filtre Up) ne se
/// recompressent pas dans le PDF ; 1 584 Mio pour des pixels uniformes.
/// Un profil iCCP est décompressé une seconde fois, en transitoire, par
/// png 0.17.16 (`png_dpi` de Typst), sauf s'il suit pHYs (avant pHYs ou
/// sans pHYs). En JPEG séquentiel (forge `jpeg_grey` : gris
/// uniforme, 8 000 × 5 000, 4:2:0, SOF0), 494 Mio, plus les octets des
/// fichiers recopiés dans le PDF. Un JPEG progressif alloue en plus ses
/// coefficients (zune-jpeg 0.5.15, mcu_prog.rs l. 99-106), en transitoire :
/// 594 Mio mesurés pour la même image en SOF2 (`jpeg_grey_progressive`,
/// 4:2:0, environ 114 Mio de coefficients) ; en 4:4:4, environ 229 Mio de
/// coefficients pour 40 Mpx (estimé). Le contrôle différentiel des tests
/// (differential.rs) ne vaut que pour JPEG et PNG, pas pour image-webp ni
/// GIF.
pub const MAX_TOTAL_IMAGE_PIXELS: u64 = 160_000_000;

/// Plafond d'un profil ICC qu'un décodeur alloue avant les pixels : PNG
/// (iCCP, décompressé par png) et WebP (ICCP, lu dans un tampon de la taille
/// déclarée par image-webp). Les profils courants font de 0,5 à 60 Kio ; les
/// plus gros profils d'imprimante quelques Mio.
pub(crate) const MAX_ICC_PROFILE_BYTES: u64 = 4 * 1024 * 1024;

/// Largeur et hauteur annoncées par l'en-tête, sans rien décoder. `None` :
/// en-tête tronqué, illisible ou dimension nulle.
pub fn image_dimensions(format: ImageFormat, bytes: &[u8]) -> Option<(u32, u32)> {
    header(format, bytes).map(|header| (header.width, header.height))
}

/// Ce que le décodage d'une image alloue, lu en un seul parcours de
/// l'en-tête.
pub(crate) struct DecodedCost {
    /// Pixels décodés. Pour un GIF, la première image peut sortir de
    /// l'écran logique : elle est alors décodée dans un tampon à part,
    /// compté en plus.
    pub(crate) pixels: u64,
    /// Octets que le décodeur garde avec l'image en plus des pixels et du
    /// fichier : le profil ICC décompressé d'un PNG. Celui d'un JPEG (APP2)
    /// ou d'un WebP est une copie d'octets du fichier, déjà comptés.
    pub(crate) icc_bytes: u64,
}

pub(crate) fn decoded_cost(format: ImageFormat, bytes: &[u8]) -> Option<DecodedCost> {
    let Header {
        width,
        height,
        icc_bytes,
    } = header(format, bytes)?;
    let screen = u64::from(width) * u64::from(height);
    let pixels = if format == ImageFormat::Gif {
        let frame = gif_first_frame(bytes)?;
        let covers_screen =
            frame.left == 0 && frame.width == width && frame.top + frame.height <= height;
        if covers_screen {
            screen
        } else {
            screen + u64::from(frame.width) * u64::from(frame.height)
        }
    } else {
        screen
    };
    Some(DecodedCost { pixels, icc_bytes })
}

/// Pixels que le décodage alloue (voir [`DecodedCost`]).
#[cfg(test)]
pub(crate) fn decoded_pixels(format: ImageFormat, bytes: &[u8]) -> Option<u64> {
    decoded_cost(format, bytes).map(|cost| cost.pixels)
}

/// Profil ICC décompressé que le décodeur garde (voir [`DecodedCost`]).
#[cfg(test)]
pub(crate) fn decoded_icc_bytes(format: ImageFormat, bytes: &[u8]) -> Option<u64> {
    decoded_cost(format, bytes).map(|cost| cost.icc_bytes)
}

struct Header {
    width: u32,
    height: u32,
    icc_bytes: u64,
}

fn header(format: ImageFormat, bytes: &[u8]) -> Option<Header> {
    let header = match format {
        ImageFormat::Png => png_header(bytes)?,
        ImageFormat::Jpeg => without_icc(jpeg_dimensions(bytes)?),
        ImageFormat::Gif => {
            let screen = gif_screen(bytes)?;
            without_icc((screen.width, screen.height))
        }
        ImageFormat::Webp => without_icc(webp_dimensions(bytes)?),
    };
    (header.width > 0 && header.height > 0).then_some(header)
}

fn without_icc((width, height): (u32, u32)) -> Header {
    Header {
        width,
        height,
        icc_bytes: 0,
    }
}

// Positions issues de longueurs lues du fichier : sur une cible 32 bits,
// elles peuvent approcher la fin de `usize`. Additions vérifiées, refus en
// cas de dépassement.
fn u16_be(bytes: &[u8], at: usize) -> Option<u32> {
    let pair = bytes.get(at..at.checked_add(2)?)?;
    Some(u32::from(u16::from_be_bytes([pair[0], pair[1]])))
}

fn u16_le(bytes: &[u8], at: usize) -> Option<u32> {
    let pair = bytes.get(at..at.checked_add(2)?)?;
    Some(u32::from(u16::from_le_bytes([pair[0], pair[1]])))
}

fn u24_le(bytes: &[u8], at: usize) -> Option<u32> {
    let triple = bytes.get(at..at.checked_add(3)?)?;
    Some(u32::from_le_bytes([triple[0], triple[1], triple[2], 0]))
}

fn u32_be(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

fn u32_le(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

// PNG : le bloc IHDR suit toujours la signature, largeur puis hauteur sur
// quatre octets. Une image animée (APNG) n'a pas d'image plus grande.
//
// png 0.18.1 (image 0.25.10, `Limits::no_limits`) lit tous les blocs
// jusqu'aux données (IDAT) avant le moindre pixel. Seul iCCP s'y décompresse
// (stream.rs l. 1701-1740, sans plafond) ; zTXt et iTXt restent compressés
// tant qu'on ne demande pas leur texte, ce que Typst ne fait pas. Les blocs
// sont donc parcourus jusqu'aux données, et un seul profil est admis, dont
// la taille décompressée, mesurée sans rien décompresser, reste sous
// `MAX_ICC_PROFILE_BYTES`. Après les données, png refuse un iCCP sans le
// lire. Sans données, profil illisible ou en double : pas de taille.
fn png_header(bytes: &[u8]) -> Option<Header> {
    if u32_be(bytes, 8)? != 13 || bytes.get(12..16)? != b"IHDR" {
        return None;
    }
    let (width, height) = (u32_be(bytes, 16)?, u32_be(bytes, 20)?);
    let mut icc_bytes = None;
    let mut at = 8usize;
    loop {
        let length = usize::try_from(u32_be(bytes, at)?).ok()?;
        let data = at.checked_add(8)?;
        let end = data.checked_add(length)?;
        match bytes.get(at.checked_add(4)?..data)? {
            b"IDAT" => {
                let icc_bytes = icc_bytes.unwrap_or(0);
                return Some(Header {
                    width,
                    height,
                    icc_bytes,
                });
            }
            b"iCCP" if icc_bytes.is_some() => return None,
            b"iCCP" => icc_bytes = Some(png_icc_bytes(bytes.get(data..end)?)?),
            _ => {}
        }
        // Données puis CRC.
        at = end.checked_add(4)?;
    }
}

// iCCP : nom de 1 à 79 octets terminé par un octet nul, méthode 0, profil
// compressé (zlib). Un profil compressé de plus de `MAX_ICC_PROFILE_BYTES`
// n'est pas parcouru : le compteur s'arrête au plafond d'octets produits,
// pas au nombre de blocs, et des millions de blocs vides le tiendraient des
// secondes. Seul un profil incompressible juste sous le plafond (moins de
// 5 octets d'en-tête par bloc stocké de 64 Kio) est perdu.
fn png_icc_bytes(chunk: &[u8]) -> Option<u64> {
    let name = chunk.iter().position(|byte| *byte == 0)?;
    if !(1..=79).contains(&name) || *chunk.get(name + 1)? != 0 {
        return None;
    }
    let profile = &chunk[name + 2..];
    if profile.len() as u64 > MAX_ICC_PROFILE_BYTES {
        return None;
    }
    inflate::zlib_inflated_len(profile, MAX_ICC_PROFILE_BYTES)
}

// JPEG : segments parcourus jusqu'au balayage (SOS), sur la même chaîne que
// zune-jpeg 0.5.15, le décodeur de Typst (par image 0.25.10, et krilla pour
// le PDF), qui alloue d'après la trame (SOF) trouvée avant ce balayage
// (decoder.rs l. 402-541). Tout ce que zune-jpeg lirait autrement n'a pas de
// taille (issue 807) : il donne une longueur aux marqueurs TEM (01), RSTn
// (D0-D7) et SOI (D8), saute 00 comme un bourrage, cherche le marqueur
// suivant octet par octet entre deux segments, saute comme un segment
// quelconque les trames autres que SOF0 à SOF2 (marker.rs : `UNKNOWN`) et
// consomme 7 octets pour un APP0 de longueur 6 (decoder.rs l. 571-592 : 5
// octets lus, puis la longueur réduite de 5 sautée moins 2). D'où : ces
// marqueurs, un octet autre que 0xFF entre deux segments, une trame SOF3 ou
// SOF5 à SOF15, un APP0 de longueur 6, une deuxième trame ou une trame sans
// balayage, pas de taille. Les autres segments qu'il lit (APP1, APP2, APP13,
// APP14, DQT, DHT, DRI, SOF0 à SOF2, SOS) consomment exactement leur longueur
// ou font échouer l'en-tête (headers.rs) ; le contrôle différentiel des
// tests le vérifie. Le profil ICC (APP2) est une copie des segments, bornée
// par la taille du fichier.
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
            // Trames que zune-jpeg ne décode pas (SOF3, SOF5 à SOF15).
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => return None,
            0xC0..=0xC2 => {
                if frame.is_some() {
                    return None;
                }
                frame = Some((u16_be(bytes, at + 5)?, u16_be(bytes, at + 3)?));
            }
            0xE0 if u16_be(bytes, at)? == 6 => return None,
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
    let data = at.checked_add(8)?;
    let chunk = bytes.get(at..data - 4)?;
    let size = usize::try_from(u32_le(bytes, data - 4)?).ok()?;
    Some((chunk, data, size))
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
// canevas ou que la trame, pas de taille. Un profil ICC trop grand non plus.
fn webp_extended_dimensions(bytes: &[u8], data: usize, size: usize) -> Option<(u32, u32)> {
    let animated = *bytes.get(data)? & 0x02 != 0;
    let canvas = (u24_le(bytes, data + 4)? + 1, u24_le(bytes, data + 7)? + 1);
    let mut at = next_chunk(data, size)?;
    if !webp_icc_is_bounded(bytes, at) {
        return None;
    }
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

// image-webp 0.2.4 lit le profil (`icc_profile`, que Typst appelle) dans un
// tampon de la taille déclarée par le bloc ICCP, jusqu'à 4 Gio, sans la
// comparer au fichier (decoder.rs l. 622-644). Il retient le premier bloc de
// chaque type parmi tous les blocs qui suivent VP8X, puis parmi les deux
// premiers sous-blocs de la première trame (l. 432-541). Tout bloc ICCP
// rencontré sur ce parcours reste sous `MAX_ICC_PROFILE_BYTES`. EXIF et XMP
// sont lus de même, mais Typst ne les demande pas à image-webp.
fn webp_icc_is_bounded(bytes: &[u8], mut at: usize) -> bool {
    let within =
        |chunk: &[u8], size: usize| chunk != b"ICCP" || size as u64 <= MAX_ICC_PROFILE_BYTES;
    let mut first_frame = None;
    while let Some((chunk, data, size)) = riff_chunk(bytes, at) {
        if !within(chunk, size) {
            return false;
        }
        if chunk == b"ANMF" && first_frame.is_none() {
            first_frame = Some(data);
        }
        let Some(next) = next_chunk(data, size) else {
            break;
        };
        at = next;
    }
    let Some(mut at) = first_frame.map(|data| data + 16) else {
        return true;
    };
    for _ in 0..2 {
        let Some((chunk, data, size)) = riff_chunk(bytes, at) else {
            break;
        };
        if !within(chunk, size) {
            return false;
        }
        let Some(next) = next_chunk(data, size) else {
            break;
        };
        at = next;
    }
    true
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
mod differential;
#[cfg(test)]
pub(crate) mod forge;
#[cfg(test)]
pub(crate) mod tests;
#[cfg(test)]
mod tests_bounds;
