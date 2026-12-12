//! Monochrome GEM .IMG output. See docs/re/score-image.md for the printer
//! measurements and the way the reference files are checked.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct ImgPrinter {
    pub width: u16,
    pub height: u16,
    pub dpi: u16,
    /// Bit pattern in the original big-endian header. Not a physical size.
    pub pixel_word: u16,
}

impl ImgPrinter {
    /// Read the Slot 6 printer **body**, excluding its track header.
    pub fn from_slot(b: &[u8]) -> Option<Self> {
        if b.len() < 12 || b[2] != 4 || b[9] != 1 {
            return None;
        }
        let width = u16::from_be_bytes([b[0], b[1]]) & !7;
        let height = u16::from_be_bytes([b[4], b[5]]);
        if width == 0 || height == 0 {
            return None;
        }
        let dpi = match (b[11] >> 4) & 3 {
            1 => 72,
            2 => 180,
            _ => 300,
        };
        // The 3.21 IMG driver signs the low byte before storing a word.
        let microns = (25400 + dpi / 2) / dpi;
        let pixel_word = microns as i8 as i16 as u16;
        Some(Self {
            width,
            height,
            dpi,
            pixel_word,
        })
    }
}

/// Encode one byte-aligned scanline. The reference driver uses solid runs
/// for every 00 or FF byte, even singletons. Other bytes form literal runs.
/// No two-byte pattern packets are needed.
fn scanline(out: &mut Vec<u8>, mut input: &[u8]) {
    while let Some(&first) = input.first() {
        let n;
        if first == 0 || first == 255 {
            n = input.iter().take(127).take_while(|&&b| b == first).count();
            out.push((first & 0x80) | n as u8);
        } else {
            n = input
                .iter()
                .take(255)
                .take_while(|&&b| b != 0 && b != 255)
                .count();
            out.extend_from_slice(&[0x80, n as u8]);
            out.extend_from_slice(&input[..n]);
        }
        input = &input[n..];
    }
}

/// Packed black pixels, most significant bit at the left. Each scanline
/// starts on a new byte. Output includes the eight-word version 1 header.
pub fn encode(
    pixels: &[u8],
    width: u16,
    height: u16,
    pixel_word: u16,
) -> Result<Vec<u8>, &'static str> {
    let stride = (width as usize).div_ceil(8);
    if stride == 0 || height == 0 || pixel_word == 0 || pixels.len() != stride * height as usize {
        return Err("Invalid GEM image dimensions or scanline length.");
    }
    if pixels.len() > 16 * 1024 * 1024 {
        return Err("GEM image exceeds the 16 MiB bitmap limit.");
    }
    let mut out = Vec::with_capacity(16 + pixels.len() / 4);
    for word in [1, 8, 1, 2, pixel_word, pixel_word, width, height] {
        out.extend_from_slice(&word.to_be_bytes());
    }
    let mut rows = pixels.chunks_exact(stride).peekable();
    while let Some(line) = rows.next() {
        let mut repeat = 1u8;
        while repeat < 255 && rows.peek() == Some(&line) {
            rows.next();
            repeat += 1;
        }
        if repeat > 1 {
            out.extend_from_slice(&[0, 0, 255, repeat]);
        }
        scanline(&mut out, line);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn driver_profiles_and_width() {
        let mut slot = [0u8; 12];
        assert!(ImgPrinter::from_slot(&slot).is_none());
        slot[0..6].copy_from_slice(&[1, 0xac, 4, 0, 1, 0x18]);
        slot[9] = 1;
        for (id, dpi, pixel_word) in [
            (0, 300, 85),
            (1, 72, 97),
            (2, 180, 0xff8d),
            (3, 300, 85),
            (5, 72, 97),
        ] {
            slot[11] = id * 16 + 2;
            assert_eq!(
                ImgPrinter::from_slot(&slot),
                Some(ImgPrinter {
                    width: 424,
                    height: 280,
                    dpi,
                    pixel_word
                })
            );
        }
        slot[2] = 3;
        assert_eq!(ImgPrinter::from_slot(&slot), None);
        assert_eq!(ImgPrinter::from_slot(&slot[..11]), None);
    }

    #[test]
    fn monochrome_scanlines_and_counts() {
        let mut rows = vec![0u8; 256 * 3];
        rows.extend_from_slice(&[255, 0x86, 0x80, 255, 0x86, 0x80]);
        let img = encode(&rows, 17, 258, 353).unwrap();
        assert_eq!(
            &img[..16],
            &[0, 1, 0, 8, 0, 1, 0, 2, 1, 97, 1, 97, 0, 17, 1, 2]
        );
        assert_eq!(
            &img[16..],
            &[0, 0, 255, 255, 3, 3, 0, 0, 255, 2, 129, 128, 2, 0x86, 0x80]
        );
        assert_eq!(
            &encode(&[255; 256], 2048, 1, 85).unwrap()[16..],
            &[255, 255, 130]
        );
        let mut stream = vec![128, 255];
        stream.extend_from_slice(&[17; 255]);
        stream.extend_from_slice(&[128, 1, 17]);
        assert_eq!(&encode(&[17; 256], 2048, 1, 85).unwrap()[16..], stream);
        assert!(encode(&[0], 16, 1, 85).is_err());
        assert!(encode(&[], 0, 1, 1).is_err());
        assert!(encode(&[], 1, 0, 1).is_err());
        assert!(encode(&[0], 8, 1, 0).is_err());
    }
}
