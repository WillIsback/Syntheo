// Taille décompressée d'un flux zlib, sans rien décompresser (issue 807).
//
// png décompresse le profil iCCP d'un PNG avant tout pixel, sans plafond.
// Ce décodeur deflate (RFC 1951, d'après puff de zlib) ne garde aucun octet :
// il compte ceux que le flux produirait et s'arrête dès que le compte dépasse
// le plafond. Un flux qu'il ne comprend pas n'a pas de taille.

use std::sync::OnceLock;

struct Bits<'a> {
    data: &'a [u8],
    // Position en bits.
    at: usize,
}

impl Bits<'_> {
    fn bit(&mut self) -> Option<u32> {
        let byte = *self.data.get(self.at / 8)?;
        let bit = (byte >> (self.at % 8)) & 1;
        self.at += 1;
        Some(u32::from(bit))
    }

    // `count` bits, poids faible d'abord.
    fn bits(&mut self, count: u32) -> Option<u32> {
        let mut value = 0;
        for shift in 0..count {
            value |= self.bit()? << shift;
        }
        Some(value)
    }
}

// Code de Huffman canonique : nombre de codes par longueur, symboles rangés
// par code croissant.
struct Huffman {
    counts: [u16; 16],
    symbols: Vec<u16>,
}

impl Huffman {
    fn new(lengths: &[u8]) -> Option<Self> {
        let mut counts = [0u16; 16];
        for &length in lengths {
            counts[usize::from(length)] += 1;
        }
        // Trop de codes pour une longueur : flux invalide.
        let mut left = 1i32;
        for &count in &counts[1..] {
            left = (left << 1) - i32::from(count);
            if left < 0 {
                return None;
            }
        }
        let mut offsets = [0u16; 16];
        for length in 1..15 {
            offsets[length + 1] = offsets[length] + counts[length];
        }
        let mut symbols = vec![0; lengths.len()];
        for (symbol, &length) in lengths.iter().enumerate() {
            if length != 0 {
                let slot = &mut offsets[usize::from(length)];
                symbols[usize::from(*slot)] = symbol as u16;
                *slot += 1;
            }
        }
        counts[0] = 0;
        Some(Self { counts, symbols })
    }

    fn decode(&self, bits: &mut Bits) -> Option<u16> {
        let (mut code, mut first, mut index) = (0i32, 0i32, 0i32);
        for &count in &self.counts[1..] {
            code |= bits.bit()? as i32;
            let count = i32::from(count);
            if code - first < count {
                return self.symbols.get((index + code - first) as usize).copied();
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        None
    }
}

const LENGTH_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LENGTH_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
const CODE_LENGTH_ORDER: [usize; 19] = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

/// Octets que le flux zlib `data` produirait, s'ils ne dépassent pas
/// `limit`. `None` : en-tête zlib refusé, flux invalide ou tronqué, ou plus
/// de `limit` octets.
pub(super) fn zlib_inflated_len(data: &[u8], limit: u64) -> Option<u64> {
    let (method, flags) = (*data.first()?, *data.get(1)?);
    let header_ok = method & 0x0F == 8
        && method >> 4 <= 7
        && (u16::from(method) << 8 | u16::from(flags)) % 31 == 0
        && flags & 0x20 == 0;
    if !header_ok {
        return None;
    }
    let mut bits = Bits { data, at: 16 };
    let mut total = 0u64;
    loop {
        let last = bits.bit()? == 1;
        match bits.bits(2)? {
            0 => total += stored_block(&mut bits)?,
            1 => total = codes(&mut bits, fixed().as_ref()?, total, limit)?,
            2 => {
                let tables = dynamic(&mut bits)?;
                total = codes(&mut bits, &tables, total, limit)?;
            }
            _ => return None,
        }
        if total > limit {
            return None;
        }
        if last {
            return Some(total);
        }
    }
}

fn stored_block(bits: &mut Bits) -> Option<u64> {
    let start = bits.at.div_ceil(8);
    let header = bits.data.get(start..start + 4)?;
    let len = u16::from_le_bytes([header[0], header[1]]);
    if len != !u16::from_le_bytes([header[2], header[3]]) {
        return None;
    }
    let end = start + 4 + usize::from(len);
    bits.data.get(..end)?;
    bits.at = end * 8;
    Some(u64::from(len))
}

// Tables du Huffman fixe, construites une seule fois : un flux de blocs
// fixes vides (10 bits chacun) les reconstruirait à chaque bloc.
fn fixed() -> &'static Option<(Huffman, Huffman)> {
    static FIXED: OnceLock<Option<(Huffman, Huffman)>> = OnceLock::new();
    FIXED.get_or_init(|| {
        let mut lengths = [8u8; 288];
        lengths[144..256].fill(9);
        lengths[256..280].fill(7);
        Some((Huffman::new(&lengths)?, Huffman::new(&[5; 30])?))
    })
}

fn dynamic(bits: &mut Bits) -> Option<(Huffman, Huffman)> {
    let literals = bits.bits(5)? as usize + 257;
    let distances = bits.bits(5)? as usize + 1;
    let code_lengths = bits.bits(4)? as usize + 4;
    if literals > 286 || distances > 30 {
        return None;
    }
    let mut order = [0u8; 19];
    for &slot in &CODE_LENGTH_ORDER[..code_lengths] {
        order[slot] = bits.bits(3)? as u8;
    }
    let lengths_code = Huffman::new(&order)?;
    let mut lengths = Vec::with_capacity(literals + distances);
    while lengths.len() < literals + distances {
        let symbol = lengths_code.decode(bits)?;
        let (value, repeat) = match symbol {
            0..=15 => (symbol as u8, 1),
            16 => (*lengths.last()?, 3 + bits.bits(2)?),
            17 => (0, 3 + bits.bits(3)?),
            _ => (0, 11 + bits.bits(7)?),
        };
        for _ in 0..repeat {
            lengths.push(value);
        }
    }
    if lengths.len() != literals + distances || lengths[256] == 0 {
        return None;
    }
    let (literal_lengths, distance_lengths) = lengths.split_at(literals);
    Some((
        Huffman::new(literal_lengths)?,
        Huffman::new(distance_lengths)?,
    ))
}

// Symboles d'un bloc compressé jusqu'à la fin de bloc : un littéral compte
// un octet, une copie sa longueur. Les distances sont lues, jamais suivies.
fn codes(
    bits: &mut Bits,
    (literal, distance): &(Huffman, Huffman),
    mut total: u64,
    limit: u64,
) -> Option<u64> {
    loop {
        let symbol = usize::from(literal.decode(bits)?);
        match symbol {
            0..=255 => total += 1,
            256 => return Some(total),
            _ => {
                let index = symbol.checked_sub(257).filter(|index| *index < 29)?;
                let extra = bits.bits(u32::from(LENGTH_EXTRA[index]))?;
                total += u64::from(LENGTH_BASE[index]) + u64::from(extra);
                let code = usize::from(distance.decode(bits)?);
                bits.bits(u32::from(*DISTANCE_EXTRA.get(code)?))?;
            }
        }
        if total > limit {
            return None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::forge::{ZLIB_DYNAMIC_100, zlib_stored, zlib_zeros};
    use super::zlib_inflated_len;

    #[test]
    fn counts_fixed_stored_and_dynamic_blocks() {
        for len in [0, 1, 2, 258, 259, 1_000, 70_000] {
            assert_eq!(
                zlib_inflated_len(&zlib_zeros(len), u64::MAX),
                Some(len),
                "{len}"
            );
        }
        let data: Vec<u8> = (0..150_000u32).map(|n| n as u8).collect();
        assert_eq!(
            zlib_inflated_len(&zlib_stored(&data), u64::MAX),
            Some(150_000)
        );
        assert_eq!(zlib_inflated_len(ZLIB_DYNAMIC_100, u64::MAX), Some(100));
    }

    #[test]
    fn stops_at_the_limit() {
        let stream = zlib_zeros(1 << 30);
        assert_eq!(zlib_inflated_len(&stream, 1_000_000), None);
        assert_eq!(
            zlib_inflated_len(&zlib_zeros(1_000_000), 1_000_000),
            Some(1_000_000)
        );
    }

    #[test]
    fn refuses_broken_streams() {
        let stream = zlib_zeros(10_000);
        assert_eq!(
            zlib_inflated_len(&stream[..stream.len() / 2], u64::MAX),
            None
        );
        assert_eq!(zlib_inflated_len(&[0x78, 0x02, 0x03, 0x00], u64::MAX), None);
        assert_eq!(zlib_inflated_len(&[0x78, 0x01, 0x07], u64::MAX), None);
        assert_eq!(zlib_inflated_len(&[], u64::MAX), None);
    }
}
