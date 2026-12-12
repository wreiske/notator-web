//! GEM GDOS bitmap fonts for the score. A song only refers to a file by
//! name. The caller supplies the font bytes separately, without altering
//! the score, its active flag, or the Atari font directory.
//!
//! See <https://temlib.org/AtariForumWiki/index.php/GDOS_Font_file_format>.

#[cfg(feature = "wasm")]
use serde::Serialize;

#[derive(Debug)]
#[cfg_attr(feature = "wasm", derive(Serialize), serde(rename_all = "camelCase"))]
pub struct BitmapFont {
    pub name: String,
    pub points: u16,
    pub baseline: u16,
    pub height: u16,
    pub stride: u16,
    pub first: u16,
    pub characters: String,
    /// Bit offsets, one per character and a final exclusive sentinel.
    pub offsets: Vec<u16>,
    pub advances: Vec<u16>,
    /// Scanlines, padded to whole words. Leftmost pixel is bit 7.
    pub pixels: Vec<u8>,
}

impl BitmapFont {
    /// Read the GDOS disk format, including variable-width faces, optional
    /// horizontal spacing and both word orders of the raster itself.
    pub fn parse(raw: &[u8]) -> Result<Self, &'static str> {
        let header = raw.get(..88).ok_or("Incomplete GDOS header")?;
        let word = |i| u16::from_le_bytes([header[i], header[i + 1]]);
        let address = |i| {
            u32::from_le_bytes([header[i], header[i + 1], header[i + 2], header[i + 3]]) as usize
        };
        let first = word(36);
        let last = word(38);
        let flags = word(66);
        let stride = word(80);
        let height = word(82);
        let baseline = word(40);
        if first > last
            || last > 255
            || stride == 0
            || stride % 2 != 0
            || stride > 8192
            || height == 0
            || height > 512
            || baseline >= height
            || flags & 0x20 != 0
        {
            return Err("Expected an uncompressed 8-bit GEM bitmap font");
        }
        let len = usize::from(stride) * usize::from(height);
        if len > 1_048_576 {
            return Err("GDOS bitmap exceeds one MiB");
        }
        let count = usize::from(last - first) + 1;
        let data = |start: usize, size: usize| {
            if start < 88 {
                return Err("GDOS table overlaps header");
            }
            let end = start.checked_add(size).ok_or("GDOS address overflow")?;
            raw.get(start..end).ok_or("Incomplete GDOS table")
        };
        let offsets: Vec<u16> = data(address(72), (count + 1) * 2)?
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        let horizontal = if flags & 2 != 0 {
            Some(data(address(68), count * 2)?)
        } else {
            None
        };
        let mut advances = Vec::with_capacity(count);
        for (i, pair) in offsets.windows(2).enumerate() {
            let width = pair[1]
                .checked_sub(pair[0])
                .ok_or("Reversed GDOS glyph offsets")?;
            if usize::from(pair[1]) > usize::from(stride) * 8 || width > 1024 {
                return Err("GDOS glyph outside scanline");
            }
            let delta = horizontal.map_or(0, |h| i16::from_le_bytes([h[2 * i], h[2 * i + 1]]));
            let advance = i32::from(width) + i32::from(delta);
            if !(0..=2048).contains(&advance) {
                return Err("Invalid GDOS spacing");
            }
            advances.push(advance as u16);
        }
        let mut pixels = data(address(76), len)?.to_vec();
        // Disk drivers use bit 2 for the GDOS standard form. Some ST fonts
        // already have high-byte-first scanlines with the bit clear. Swapping
        // those cuts letters at 8-pixel boundaries. Check the character table
        // for a strong difference before overriding the declared order.
        if flags & 4 == 0 && needs_swap(&pixels, usize::from(stride), &offsets) {
            for pair in pixels.chunks_exact_mut(2) {
                pair.swap(0, 1);
            }
        }
        let end = header[4..36].iter().position(|b| *b == 0).unwrap_or(32);
        Ok(Self {
            name: crate::options::decode_atari_st(&header[4..4 + end])
                .trim()
                .to_string(),
            points: word(2),
            first,
            baseline,
            stride,
            height,
            offsets,
            advances,
            characters: (first..=last)
                .map(|c| crate::options::atari_st_byte_to_char(c as u8))
                .collect(),
            pixels,
        })
    }
}

fn needs_swap(data: &[u8], stride: usize, offsets: &[u16]) -> bool {
    if offsets.len() < 9 {
        return true;
    }
    let crossings = |order: usize| -> usize {
        let mut count = 0;
        for row in data.chunks_exact(stride) {
            let ink = |x: usize| row[(x / 8) ^ order] & (0x80 >> (x % 8)) != 0;
            for &x in &offsets[1..offsets.len() - 1] {
                let x = usize::from(x);
                if x > 0 && x < stride * 8 && ink(x - 1) && ink(x) {
                    count += 1;
                }
            }
        }
        count
    };
    crossings(1) <= crossings(0) * 2 + 4
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        let mut b = vec![0; 102];
        b[2] = 12;
        b[4..8].copy_from_slice(b"Test");
        b[36] = b'A';
        b[38] = b'B';
        b[40] = 1;
        b[66] = 2;
        b[68] = 88;
        b[72] = 92;
        b[76] = 98;
        b[80] = 2;
        b[82] = 2;
        b[88..].copy_from_slice(&[1, 0, 255, 255, 0, 0, 5, 0, 11, 0, 0x40, 0xb2, 0xa0, 0x67]);
        b
    }

    #[test]
    fn byte_order_for_files_with_unreliable_standard_form_flag() {
        // Sixteen cells five pixels wide. No ink crosses a glyph boundary.
        let offsets: Vec<u16> = (0..=16).map(|i| i * 5).collect();
        let mut strip = vec![0; 80];
        for x in 0..640 {
            if x % 5 != 0 && x % 5 != 4 {
                strip[x / 8] |= 0x80 >> (x % 8);
            }
        }
        assert!(!needs_swap(&strip, 10, &offsets));
        for word in strip.chunks_exact_mut(2) {
            word.swap(0, 1);
        }
        assert!(needs_swap(&strip, 10, &offsets));
    }

    #[test]
    fn bit_order_spacing_and_truncation() {
        let mut b = fixture();
        let font = BitmapFont::parse(&b).unwrap();
        assert_eq!(font.name, "Test");
        assert_eq!(font.characters, "AB");
        assert_eq!(font.advances, [6, 5]);
        assert_eq!(font.pixels, [0xb2, 0x40, 0x67, 0xa0]);
        for end in 0..b.len() {
            assert!(BitmapFont::parse(&b[..end]).is_err());
        }
        b[66] = 4;
        let normal = BitmapFont::parse(&b).unwrap();
        assert_eq!(normal.advances, [5, 6]);
        assert_eq!(normal.pixels, b[98..]);
        b[76..80].fill(0xff);
        assert!(BitmapFont::parse(&b).is_err());
        b = fixture();
        b[96] = 17;
        assert!(BitmapFont::parse(&b).is_err());
        b[96] = 4;
        assert!(BitmapFont::parse(&b).is_err());
    }
}
