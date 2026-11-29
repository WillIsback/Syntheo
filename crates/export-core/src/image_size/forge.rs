// Fichiers fabriqués pour les tests (issue 807) : flux zlib, blocs PNG avec
// leur CRC, PNG et JPEG entiers de grande taille pour la mesure du pic.
// Aucune crate d'encodage : tout s'écrit ici, à la main.

/// CRC-32 d'un bloc PNG (type et données), bit à bit.
pub(crate) fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// Bloc PNG complet : longueur, type, données, CRC.
pub(crate) fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut chunk = (data.len() as u32).to_be_bytes().to_vec();
    chunk.extend_from_slice(kind);
    chunk.extend_from_slice(data);
    chunk.extend_from_slice(&crc32(&chunk[4..]).to_be_bytes());
    chunk
}

/// PNG valide : signature, IHDR, les blocs donnés, IDAT, IEND.
pub(crate) fn png_file(ihdr: (u32, u32, u8, u8), before_idat: &[Vec<u8>], idat: &[u8]) -> Vec<u8> {
    let (width, height, depth, color) = ihdr;
    let mut header = width.to_be_bytes().to_vec();
    header.extend_from_slice(&height.to_be_bytes());
    header.extend_from_slice(&[depth, color, 0, 0, 0]);
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&png_chunk(b"IHDR", &header));
    for chunk in before_idat {
        bytes.extend_from_slice(chunk);
    }
    bytes.extend_from_slice(&png_chunk(b"IDAT", idat));
    bytes.extend_from_slice(&png_chunk(b"IEND", &[]));
    bytes
}

/// Données d'un bloc iCCP : nom, méthode 0, profil compressé.
pub(crate) fn iccp_data(zlib: &[u8]) -> Vec<u8> {
    let mut data = b"profil\0\0".to_vec();
    data.extend_from_slice(zlib);
    data
}

// Bits écrits du poids faible au poids fort, comme les lit deflate.
struct BitWriter {
    bytes: Vec<u8>,
    acc: u64,
    len: u32,
}

impl BitWriter {
    fn new() -> Self {
        Self {
            bytes: Vec::new(),
            acc: 0,
            len: 0,
        }
    }

    fn put(&mut self, value: u32, bits: u32) {
        self.acc |= u64::from(value) << self.len;
        self.len += bits;
        while self.len >= 8 {
            self.bytes.push(self.acc as u8);
            self.acc >>= 8;
            self.len -= 8;
        }
    }

    // Un code de Huffman s'écrit bit de poids fort d'abord.
    fn put_code(&mut self, code: u32, bits: u32) {
        self.put(code.reverse_bits() >> (32 - bits), bits);
    }

    // Bloc stocké : les bits en cours complètent leur octet.
    fn align(&mut self) {
        if self.len > 0 {
            self.bytes.push(self.acc as u8);
            self.acc = 0;
            self.len = 0;
        }
    }

    fn finish(mut self) -> Vec<u8> {
        if self.len > 0 {
            self.bytes.push(self.acc as u8);
        }
        self.bytes
    }
}

/// Flux zlib (Huffman fixe) qui se décompresse en `len` octets nuls : un
/// littéral, puis des copies de 258 octets à distance 1 (13 bits chacune).
pub(crate) fn zlib_zeros(len: u64) -> Vec<u8> {
    let mut bits = BitWriter::new();
    bits.put(1, 1);
    bits.put(1, 2);
    let mut left = len;
    if left > 0 {
        bits.put_code(0x30, 8);
        left -= 1;
    }
    while left >= 258 {
        bits.put_code(0xC5, 8);
        bits.put_code(0, 5);
        left -= 258;
    }
    for _ in 0..left {
        bits.put_code(0x30, 8);
    }
    bits.put_code(0, 7);
    let mut stream = vec![0x78, 0x01];
    stream.extend_from_slice(&bits.finish());
    let adler = ((len % 65_521) << 16 | 1) as u32;
    stream.extend_from_slice(&adler.to_be_bytes());
    stream
}

/// Flux zlib de `count` blocs vides à Huffman fixe (10 bits chacun), le
/// dernier marqué final : aucun octet décompressé.
pub(crate) fn zlib_empty_fixed_blocks(count: u64) -> Vec<u8> {
    let mut bits = BitWriter::new();
    for index in 0..count {
        bits.put(u32::from(index + 1 == count), 1);
        bits.put(1, 2);
        bits.put_code(0, 7);
    }
    let mut stream = vec![0x78, 0x01];
    stream.extend_from_slice(&bits.finish());
    stream.extend_from_slice(&1u32.to_be_bytes());
    stream
}

/// Flux zlib en blocs stockés (sans compression).
pub(crate) fn zlib_stored(data: &[u8]) -> Vec<u8> {
    let mut stream = vec![0x78, 0x01];
    let blocks: Vec<&[u8]> = data.chunks(65_535).collect();
    for (index, block) in blocks.iter().enumerate() {
        stream.push(u8::from(index + 1 == blocks.len()));
        let len = block.len() as u16;
        stream.extend_from_slice(&len.to_le_bytes());
        stream.extend_from_slice(&(!len).to_le_bytes());
        stream.extend_from_slice(block);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &byte in data {
        a = (a + u32::from(byte)) % 65_521;
        b = (b + a) % 65_521;
    }
    stream.extend_from_slice(&(b << 16 | a).to_be_bytes());
    stream
}

/// Flux zlib à Huffman dynamique (zlib, niveau 9) : 100 octets décompressés.
pub(crate) const ZLIB_DYNAMIC_100: &[u8] = &[
    0x78, 0xDA, 0x3D, 0x8A, 0xC9, 0x09, 0x00, 0x40, 0x08, 0x03, 0x5B, 0xD9, 0xD6, 0x7C, 0xA4, 0x83,
    0xE9, 0x9F, 0x8D, 0x51, 0x14, 0x0C, 0x93, 0x43, 0x82, 0x92, 0x90, 0xFF, 0xE9, 0x2E, 0x1E, 0x5A,
    0x4C, 0x35, 0x1D, 0x86, 0x54, 0x09, 0x77, 0x65, 0xAD, 0xE3, 0x19, 0xA2, 0x0C, 0x1B, 0x92, 0x7E,
    0xDE, 0xD0, 0x27, 0xD8,
];

/// PNG RGBA 16 bits dont toutes les lignes répètent la première, faite de
/// bruit (graine `seed`) : png la compresse très bien (filtre Up, résidus
/// nuls, environ 2,5 Mo pour 40 Mpx), mais pas le deflate de la copie RGB
/// 8 bits et du canal alpha du PDF dès que la ligne dépasse la fenêtre de
/// 32 Kio (plus de 32 768 px de large pour l'alpha).
pub(crate) fn png_rgba16_repeated_noise(width: u32, height: u32, seed: u32) -> Vec<u8> {
    let row = width as usize * 8;
    let mut state = seed | 1;
    let mut first = vec![0u8];
    first.extend((0..row).map(|_| {
        // xorshift32.
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        (state >> 24) as u8
    }));
    let mut bits = BitWriter::new();
    // Première ligne (filtre None) en blocs stockés.
    for block in first.chunks(65_535) {
        bits.put(0, 1);
        bits.put(0, 2);
        bits.align();
        let len = block.len() as u16;
        bits.bytes.extend_from_slice(&len.to_le_bytes());
        bits.bytes.extend_from_slice(&(!len).to_le_bytes());
        bits.bytes.extend_from_slice(block);
    }
    // Lignes suivantes (filtre Up, résidus nuls) en un bloc final à Huffman
    // fixe : littéraux 2 et 0, puis copies de 258 octets à distance 1.
    bits.put(1, 1);
    bits.put(1, 2);
    for _ in 1..height {
        bits.put_code(0x32, 8);
        bits.put_code(0x30, 8);
        let mut left = row - 1;
        while left >= 258 {
            bits.put_code(0xC5, 8);
            bits.put_code(0, 5);
            left -= 258;
        }
        for _ in 0..left {
            bits.put_code(0x30, 8);
        }
    }
    bits.put_code(0, 7);
    let (mut a, mut b) = (1u64, 0u64);
    for &byte in &first {
        a = (a + u64::from(byte)) % 65_521;
        b = (b + a) % 65_521;
    }
    for _ in 1..height {
        a = (a + 2) % 65_521;
        b = (b + a + a * row as u64) % 65_521;
    }
    let mut stream = vec![0x78, 0x01];
    stream.extend_from_slice(&bits.finish());
    stream.extend_from_slice(&((b << 16 | a) as u32).to_be_bytes());
    png_file((width, height, 16, 6), &[], &stream)
}

/// JPEG de base 4:2:0 de la taille donnée, gris uniforme : chaque bloc 8 × 8
/// tient en deux bits (DC nul, fin de bloc), avec des tables de Huffman à un
/// seul code.
pub(crate) fn jpeg_grey(width: u16, height: u16) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8];
    let mut dqt = vec![0xFF, 0xDB, 0x00, 0x43, 0x00];
    dqt.extend_from_slice(&[1; 64]);
    bytes.extend_from_slice(&dqt);
    bytes.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x11, 0x08]);
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&[3, 1, 0x22, 0, 2, 0x11, 0, 3, 0x11, 0]);
    // Tables DC 0 et AC 0 : un seul code de longueur 1, le symbole 0.
    for class in [0x00, 0x10] {
        bytes.extend_from_slice(&[0xFF, 0xC4, 0x00, 0x14, class, 1]);
        bytes.extend_from_slice(&[0; 15]);
        bytes.push(0);
    }
    bytes.extend_from_slice(&[
        0xFF, 0xDA, 0x00, 0x0C, 3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0,
    ]);
    let mcus = u64::from(width.div_ceil(16)) * u64::from(height.div_ceil(16));
    // Six blocs par MCU, deux bits nuls chacun.
    let scan = (mcus * 6 * 2).div_ceil(8);
    bytes.resize(bytes.len() + scan as usize, 0);
    bytes.extend_from_slice(&[0xFF, 0xD9]);
    bytes
}

/// Même image que [`jpeg_grey`], en JPEG progressif (SOF2) : un seul
/// balayage, celui des coefficients DC des trois composantes, un bit nul
/// par bloc. zune-jpeg alloue pourtant tous les coefficients de l'image
/// (mcu_prog.rs l. 99-106) avant de rendre les pixels.
pub(crate) fn jpeg_grey_progressive(width: u16, height: u16) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xD8];
    let mut dqt = vec![0xFF, 0xDB, 0x00, 0x43, 0x00];
    dqt.extend_from_slice(&[1; 64]);
    bytes.extend_from_slice(&dqt);
    bytes.extend_from_slice(&[0xFF, 0xC2, 0x00, 0x11, 0x08]);
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&[3, 1, 0x22, 0, 2, 0x11, 0, 3, 0x11, 0]);
    // Table DC 0 : un seul code de longueur 1, le symbole 0.
    bytes.extend_from_slice(&[0xFF, 0xC4, 0x00, 0x14, 0x00, 1]);
    bytes.extend_from_slice(&[0; 15]);
    bytes.push(0);
    // Balayage DC (Ss = Se = 0, Ah = Al = 0), trois composantes.
    bytes.extend_from_slice(&[
        0xFF, 0xDA, 0x00, 0x0C, 3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 0, 0,
    ]);
    let mcus = u64::from(width.div_ceil(16)) * u64::from(height.div_ceil(16));
    // Six blocs par MCU, un bit nul chacun.
    let scan = (mcus * 6).div_ceil(8);
    bytes.resize(bytes.len() + scan as usize, 0);
    bytes.extend_from_slice(&[0xFF, 0xD9]);
    bytes
}
