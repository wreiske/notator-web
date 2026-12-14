//! Page Preview and Print Single Pattern captures. The .PRT sequences below
//! are compared with local bytes only. No printer or path is ever opened.
//! See docs/re/score-image.md for the 3.21 routines and measured output.

const WRONG: &str = "This print job does not match the song printer. Choose its original .PRT.";
const SHORT: &str = "Incomplete line in the captured printer page.";
const DRIVER: &str = "Choose a supported 3.21 printer adaptation.";
const LIMIT: &str = "The captured page exceeds the printer dimensions.";
const JOB_LIMIT: &str = "This print job expands to more than 64 MiB of pages.";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct PagePrinter {
    /// Logical score coordinates before pin replication or horizontal draft reduction.
    pub width: u16,
    pub height: u16,
    /// The spacing table chosen at F:2ca80. This is independent of output pitch.
    pub dpi: u16,
    /// Logical coordinates per inch where the printer language identifies them.
    pub pitch: Option<[u16; 2]>,
    /// Number of scanlines written in a complete head pass, with interlace.
    pub band_rows: u16,
    /// F:2d18a uses a double-width mask on draft drivers only.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub draft: Option<DraftHead>,
    /// A feed shorter than the head can print two rows in the same place.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "Option::is_none"))]
    pub feed_rows: Option<u16>,
    /// F:2d360..2d36a loads bit 0 for the F:2d2ac paper prompt.
    #[cfg_attr(feature = "wasm", serde(skip_serializing_if = "std::ops::Not::not"))]
    pub manual_feed: bool,
    pub can_compare: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize))]
pub struct DraftHead {
    pub passes: u16,
    pub trim: bool,
}

/// F:2cac8..2cb0e. A nonzero override beats both printer type and interlace.
pub(crate) fn grid_dpi(slot: &[u8]) -> u16 {
    match ((slot[11] >> 4) & 3, slot[2], slot[10]) {
        (1, _, _) | (0, 0, 0) => 72,
        (2, _, _) | (0, 0, _) | (0, 1, 0) => 180,
        _ => 300,
    }
}

impl PagePrinter {
    /// Slot 6 body, without its 44-byte header. GEM images use ImgPrinter.
    pub fn from_slot(b: &[u8]) -> Option<Self> {
        if b.len() < 12 || b[9] != 1 || !matches!(b[2], 0..=3 | 5) {
            return None;
        }
        let draft = b[2] < 2 && b[7] == 1;
        let width = u16::from_be_bytes([b[0], b[1]]).checked_mul(if draft { 2 } else { 1 })?;
        let height = u16::from_be_bytes([b[4], b[5]]);
        if !(64..=8192).contains(&width)
            || !(128..=8192).contains(&height)
            || u32::from(width) * u32::from(height) > 24_000_000
        {
            return None;
        }
        if b[2] == 3 {
            let (device_width, lines) = slm_sheet(b)?;
            // F:2d47a caps the useful height. Only use the SLM when
            // logical and physical line widths agree.
            return (width == device_width).then_some(Self {
                band_rows: 1,
                width,
                height: height.min(lines),
                dpi: grid_dpi(b),
                pitch: Some([300, 300]),
                draft: None,
                feed_rows: None,
                manual_feed: false,
                can_compare: true,
            });
        }
        let commands = Commands::read(b);
        // F:2d418..2d4c6 gives single-pass and 48-pin devices one pass.
        let passes = 1 + u16::from(b[10]);
        let band_rows = match b[2] {
            0 if passes <= 3 => 8 * passes,
            1 if passes <= 3 => 24 * passes,
            2 => 1,
            5 => 48,
            _ => return None,
        };
        Some(Self {
            band_rows,
            width,
            height,
            dpi: grid_dpi(b),
            pitch: commands.as_ref().and_then(|c| c.pitch(b)),
            draft: draft.then_some(DraftHead {
                passes,
                trim: b[3] == 1,
            }),
            feed_rows: commands.as_ref().and_then(|c| {
                (b[2] == 0
                    && passes == 1
                    && c.line == b"\x1bK"
                    && c.start == b"\x1b@\x1b1"
                    && c.feed == b"\r\n")
                    .then_some(7)
            }),
            manual_feed: b[11] & 1 != 0,
            can_compare: commands.is_some(),
        })
    }
}

/// F:2d458..2d484 and F:2d60a. Page selectors outside 0..2 use A4.
/// Fixed frame strides are 292, 300 and 300 bytes per line respectively.
fn slm_sheet(b: &[u8]) -> Option<(u16, u16)> {
    Some(match u16::from_be_bytes(b.get(62..64)?.try_into().ok()?) {
        1 => (2400, 4080),
        2 => (2400, 3180),
        _ => (2336, 3386),
    })
}

/// F:2d38a..2d3ea loads 16 words per command. FFFF leaves a blank
/// position. A literal 00FF is a real byte, as in the SP-180 setup.
fn command(b: &[u8], offset: usize, words: usize) -> Option<Vec<u8>> {
    b.get(offset..offset + 2 * words)?
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&p| u16::from_be_bytes(p))
        .filter(|&w| w != 0xffff)
        .map(|w| u8::try_from(w).ok())
        .collect()
}

struct Commands {
    start: Vec<u8>,
    page_start: Vec<u8>,
    line: Vec<u8>,
    feed: Vec<u8>,
    end: Vec<u8>,
    page: Vec<u8>,
}

impl Commands {
    fn read(b: &[u8]) -> Option<Self> {
        let mut start = command(b, 32, 16)?;
        let line = command(b, 64, 16)?;
        let feed = command(b, 96, 16)?;
        let page = command(b, 128, 16)?;
        let end = command(b, 160, 16)?;
        // F:2d38c..2d3ea loads separate commands at slot offsets
        // 0x4c and 0x136. Only the latter repeats after a form feed.
        let page_start = command(b, 266, 16)?;
        start.extend_from_slice(&page_start);
        if b[2] == 2 {
            if !start.ends_with(b"\x1b*r0A") || !end.starts_with(b"\x1b*rB") {
                return None;
            }
            match b[3] {
                0 if line.starts_with(b"\x1b*b") && line.ends_with(b"W") => (),
                1 if start.windows(5).any(|s| s == b"\x1b*b1M") => (),
                _ => return None,
            }
        } else if line.is_empty()
            || feed.is_empty()
            || b[10] > 2
            || b[6] > 3
            || b[3] > 1
            || b[8] > 1
        {
            return None;
        }
        Some(Self {
            start,
            page_start,
            line,
            feed,
            end,
            page,
        })
    }

    fn pitch(&self, b: &[u8]) -> Option<[u16; 2]> {
        // See the PCL raster resolution and ESC/P bit-image tables. Never
        // infer the paper size from a name such as "A4" in the adaptation.
        if b[2] == 2 {
            let pos = self.start.windows(3).position(|p| p == b"\x1b*t")? + 3;
            let n = self.start[pos..].iter().position(|&c| c == b'R')?;
            let dpi = decimal(&self.start[pos..pos + n])?;
            return matches!(dpi, 75 | 100 | 150 | 200 | 300 | 600).then_some([dpi, dpi]);
        }
        let (x, y): (u16, u16) = match (b[2], self.line.as_slice()) {
            (0, [27, 42, mode @ 0..=7]) => {
                ([60, 120, 120, 240, 80, 72, 90, 144][*mode as usize], 72)
            }
            // Atari SMM804, single-density graphics. Its paper advance
            // is specified separately from the distance between dots.
            (0, [27, b'K']) => (60, 72),
            // C. Itoh Prowriter. Elite graphics and 16/144-inch LF.
            (0, [27, b'S', count @ ..])
                if count.len() == 4
                    && decimal(count) == Some(u16::from_be_bytes([b[0], b[1]]))
                    && self.start.ends_with(b"\x1bE\x1bT16\r\n")
                    && self.feed == b"\r\n" =>
            {
                (96, 72)
            }
            (1, [27, 42, mode]) => (
                match mode {
                    32 => 60,
                    33 => 120,
                    38 => 90,
                    39 => 180,
                    40 => 360,
                    _ => return None,
                },
                180,
            ),
            (5, [27, 42, 71]) => (180, 360),
            (5, [27, 42, 72 | 73]) => (360, 360),
            _ => return None,
        };
        let x = if b[2] < 2 && b[7] == 1 { x * 2 } else { x };
        let repeats = if b[2] < 2 { 1 + u16::from(b[6]) } else { 1 };
        let y = if b[2] < 2 {
            y * (1 + u16::from(b[10]))
        } else {
            y
        };
        (x % repeats == 0).then_some([x / repeats, y])
    }
}

fn decimal(s: &[u8]) -> Option<u16> {
    if s.is_empty() || s.len() > 5 || !s.iter().all(u8::is_ascii_digit) {
        return None;
    }
    s.iter().try_fold(0u16, |n, b| {
        n.checked_mul(10)?.checked_add(u16::from(b - b'0'))
    })
}

fn take<'a>(data: &mut &'a [u8], count: usize) -> Result<&'a [u8], &'static str> {
    let (prefix, rest) = data.split_at_checked(count).ok_or(SHORT)?;
    *data = rest;
    Ok(prefix)
}

/// Decode the row data with its declared length. Never search for the next
/// escape inside a row. A score can contain any byte including ESC and FF.
fn pcl<'a>(
    mut data: &'a [u8],
    compressed: bool,
    page: &[u8],
    rows: &mut [u8],
    stride: usize,
) -> Result<&'a [u8], &'static str> {
    let mut dest = rows.chunks_exact_mut(stride);
    if !page.is_empty() && data.starts_with(page) {
        return Err(SHORT);
    }
    while !data.is_empty() && (page.is_empty() || !data.starts_with(page)) {
        data = data.strip_prefix(b"\x1b*b").ok_or(WRONG)?;
        let digits = data.iter().take(6).position(|&b| b == b'W').ok_or(SHORT)?;
        let count = usize::from(decimal(take(&mut data, digits)?).ok_or(WRONG)?);
        let _ = take(&mut data, 1)?;
        let payload = take(&mut data, count)?;
        let row = dest.next().ok_or(LIMIT)?;
        if compressed {
            let (pairs, tail) = payload.as_chunks::<2>();
            if !tail.is_empty() {
                return Err(SHORT);
            }
            let mut x = 0;
            for &[count, value] in pairs {
                let next = x + usize::from(count) + 1;
                row.get_mut(x..next).ok_or(LIMIT)?.fill(value);
                x = next;
            }
        } else {
            if row.len() != count {
                return Err(WRONG);
            }
            row.copy_from_slice(payload)
        }
    }
    Ok(data)
}

fn pins<'a>(
    mut data: &'a [u8],
    b: &[u8],
    cmd: &Commands,
    width: usize,
    rows: &mut [u8],
) -> Result<&'a [u8], &'static str> {
    let stride = width.div_ceil(8);
    let height = rows.len() / stride;
    let pins = match b[2] {
        0 => 8,
        1 => 24,
        5 => 48,
        _ => return Err(DRIVER),
    };
    let column = pins / 8;
    let passes = if b[2] < 2 { 1 + usize::from(b[10]) } else { 1 };
    let repeats = if b[2] < 2 { 1 + usize::from(b[6]) } else { 1 };
    let advance = if b[2] < 2 && b[7] == 1 { 2 } else { 1 };
    let mut band = 0;
    let mut pass = 0;
    while !data.is_empty() && (cmd.page.is_empty() || !data.starts_with(cmd.page.as_slice())) {
        if band >= height {
            return Err(LIMIT);
        }
        data = data.strip_prefix(cmd.line.as_slice()).ok_or(WRONG)?;
        let n = if b[3] == 1 {
            let count = take(&mut data, 2)?;
            usize::from(u16::from_le_bytes([count[0], count[1]]))
        } else {
            width / advance * repeats
        };
        if n % repeats != 0 || n / repeats > width / advance {
            return Err(LIMIT);
        }
        let columns = take(&mut data, n * column)?;
        for (x, group) in columns.chunks_exact(repeats * column).enumerate() {
            let first = &group[..column];
            if group.chunks_exact(column).skip(1).any(|s| s != first) {
                return Err(WRONG);
            }
            let x = x * advance;
            for (k, &value) in first.iter().enumerate() {
                if value == 0 {
                    continue;
                }
                let mut bits = if b[8] == 1 {
                    value.reverse_bits()
                } else {
                    value
                };
                while bits != 0 {
                    let pin = 8 * k + bits.leading_zeros() as usize;
                    bits &= !(128 >> (pin % 8));
                    let y = band + pass + pin * passes;
                    if x >= width || y >= height {
                        return Err(LIMIT);
                    }
                    for dot in x..(x + advance).min(width) {
                        rows[y * stride + dot / 8] |= 128 >> (dot % 8)
                    }
                }
            }
        }
        pass += 1;
        // Interlaced output advances by one dot between passes, then
        // completes the rest of the band before starting the next row.
        let feeds = if pass == passes && passes > 1 {
            pins * passes - passes + 1
        } else {
            1
        };
        for _ in 0..feeds {
            data = data.strip_prefix(cmd.feed.as_slice()).ok_or(SHORT)?;
        }
        if pass == passes {
            pass = 0;
            band += pins * passes
        }
    }
    if pass != 0 || band == 0 {
        return Err(SHORT);
    }
    Ok(data)
}

/// Page Preview prints one sheet. Keep the strict single-page contract.
pub fn decode(driver: &[u8], data: &[u8]) -> Result<Vec<u8>, &'static str> {
    read_job(driver, data, true)?.pop().ok_or(SHORT)
}

/// Read consecutive pages made by one Print Single Pattern command.
/// The current .PRT also covers legacy drivers after 3.21 conversion.
pub fn decode_job(driver: &[u8], data: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
    read_job(driver, data, false)
}

fn read_job(driver: &[u8], data: &[u8], single: bool) -> Result<Vec<Vec<u8>>, &'static str> {
    if driver.len() != 464 || driver[2] != 0xff {
        return Err(DRIVER);
    }
    if data.is_empty() || data.len() > 16 * 1024 * 1024 {
        return Err("Choose a printer capture up to 16 MiB.");
    }
    let b = &driver[44..];
    let profile = PagePrinter::from_slot(b).ok_or(DRIVER)?;
    let width = usize::from(profile.width);
    let stride = width.div_ceil(8);
    let size = stride * usize::from(profile.height);
    if b[2] == 3 {
        // F:2e2ec passes a one-bit frame directly to the SLM. Require
        // its complete buffer, including the final blank guard row.
        let (_, lines) = slm_sheet(b).ok_or(DRIVER)?;
        if data.len() != stride * (usize::from(lines) + 1) || data[size..].iter().any(|&x| x != 0) {
            return Err(WRONG);
        }
        return Ok(vec![data[..size].to_vec()]);
    }
    let cmd = Commands::read(b).ok_or(DRIVER)?;
    let mut body = data
        .strip_prefix(cmd.start.as_slice())
        .and_then(|d| d.strip_suffix(cmd.end.as_slice()))
        .ok_or(WRONG)?;
    if body.is_empty() {
        return Err(SHORT);
    }
    let mut pages = Vec::new();
    // Never split on a byte pattern inside raster data. Only a complete
    // row or a whole group of interlaced passes can end a page.
    loop {
        if pages.len() >= (64 * 1024 * 1024) / size {
            return Err(JOB_LIMIT);
        }
        let mut rows = vec![0u8; size];
        body = if b[2] == 2 {
            pcl(body, b[3] == 1, &cmd.page, &mut rows, stride)?
        } else {
            pins(body, b, &cmd, width, &mut rows)?
        };
        pages.push(rows);
        if body.is_empty() || body == cmd.page {
            return Ok(pages);
        }
        if single || cmd.page.is_empty() {
            return Err(WRONG);
        }
        body = body
            .strip_prefix(cmd.page.as_slice())
            .and_then(|page| page.strip_prefix(cmd.page_start.as_slice()))
            .ok_or(WRONG)?;
        if body.is_empty() {
            return Err(SHORT);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(p: &mut [u8], pos: usize, seq: &[u8]) {
        assert!(seq.len() <= 16);
        for (i, &byte) in seq.iter().enumerate() {
            p[44 + pos + 2 * i] = 0;
            p[44 + pos + 2 * i + 1] = byte;
        }
    }

    fn printer(kind: u8, passes: u8, mode: u8) -> Vec<u8> {
        let mut p = vec![0xff; 464];
        p[44..56].copy_from_slice(&[0, 64, kind, 1, 0, 128, 0, 0, 0, 1, passes - 1, 0]);
        cmd(&mut p, 32, b"START");
        cmd(&mut p, 64, &[27, b'*', mode]);
        cmd(&mut p, 96, b"\r");
        cmd(&mut p, 128, b"\x0c");
        cmd(&mut p, 160, b"END");
        p
    }

    #[test]
    fn pattern_feeds_only_split_after_a_full_raster_command() {
        let mut p = printer(0, 1, 3);
        cmd(&mut p, 266, b"NEXT");
        let body = b"STARTNEXT\x1b*\x03\x05\0\x0cNEXT\r\x0cNEXT\x1b*\x03\x01\0\x80\rEND";
        let pages = decode_job(&p, body).unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(pages[1][0], 128);
        assert!(pages[0].iter().any(|&b| b != 0));
        assert!(decode(&p, body).is_err());
        for length in 0..body.len() {
            assert!(decode_job(&p, &body[..length]).is_err());
        }
        for malformed in [
            b"STARTNEXT\x0cNEXT\x1b*\x03\x01\0\x80\rEND".as_slice(),
            b"STARTNEXT\x1b*\x03\x01\0\x80\r\x0cNEXTEND",
            b"STARTNEXT\x1b*\x03\x01\0\x80\r\x0c\x1b*\x03\x01\0\x80\rEND",
        ] {
            assert!(decode_job(&p, malformed).is_err());
        }
        p[54] = 1;
        assert!(decode_job(&p, body).is_err(), "incomplete pin pass");
    }

    #[test]
    fn pattern_feed_supports_uncompressed_and_paired_pcl_pages() {
        for packed in [false, true] {
            let p = single(packed);
            let cmd = Commands::read(&p[44..]).unwrap();
            let row = if packed {
                b"\x1b*b2W\x07\x0c".as_slice()
            } else {
                b"\x1b*b8W\x0c\x0c\x0c\x0c\x0c\x0c\x0c\x0c"
            };
            let mut job = cmd.start;
            for n in 1..=3 {
                if n > 1 {
                    job.extend_from_slice(&cmd.page);
                    job.extend_from_slice(&cmd.page_start);
                }
                job.extend_from_slice(&row.repeat(n));
            }
            job.extend_from_slice(&cmd.end);
            let pages = decode_job(&p, &job).unwrap();
            assert_eq!(pages.len(), 3);
            for (i, page) in pages.iter().enumerate() {
                assert!(page[..8 * (i + 1)].iter().all(|&x| x == 12));
                assert!(page[8 * (i + 1)..].iter().all(|&x| x == 0));
            }
        }
    }

    #[test]
    fn spacing_override_and_pin_pitch_are_independent() {
        for (kind, passes, mode, default, x, y) in [
            (0, 1, 2, 72, 120, 72),
            (0, 3, 3, 180, 240, 216),
            (1, 1, 39, 180, 180, 180),
            (1, 2, 40, 300, 360, 360),
            (5, 1, 73, 300, 360, 360),
        ] {
            let mut p = printer(kind, passes, mode);
            for (code, dpi) in [default, 72, 180, 300].into_iter().enumerate() {
                p[55] = (code as u8) << 4 | 0xc3;
                let m = PagePrinter::from_slot(&p[44..]).unwrap();
                assert_eq!(
                    (m.width, m.height, m.dpi, m.pitch, m.can_compare),
                    (64, 128, dpi, Some([x, y]), true)
                );
            }
        }
        let p = printer(0, 1, 7);
        assert!(PagePrinter::from_slot(&p[44..55]).is_none());
        for n in 0..p.len() {
            let _ = PagePrinter::from_slot(&p[44.min(n)..n]);
        }
        for kind in [3, 4, 6, 255] {
            assert!(PagePrinter::from_slot(&printer(kind, 1, 1)[44..]).is_none());
        }
    }

    #[test]
    fn line_feed_can_cover_fewer_rows_than_the_head() {
        for (line, start, rev, dpi, feed) in [
            (
                b"\x1bK".as_slice(),
                b"\x1b@\x1b1".as_slice(),
                0,
                60,
                Some(7),
            ),
            (b"\x1bS0064", b"\x1b>\x1bE\x1bT16\r\n", 1, 96, None),
        ] {
            let mut p = printer(0, 1, 1);
            p[52] = rev;
            p[76..].fill(255);
            cmd(&mut p, 32, start);
            cmd(&mut p, 64, line);
            cmd(&mut p, 96, b"\r\n");
            let profile = PagePrinter::from_slot(&p[44..]).unwrap();
            assert_eq!(profile.pitch, Some([dpi, 72]));
            assert_eq!(profile.feed_rows, feed);
            p[77] = 0;
            p[45] = 66;
            let changed = PagePrinter::from_slot(&p[44..]).unwrap();
            assert!(changed.feed_rows.is_none());
            if rev == 1 {
                assert!(changed.pitch.is_none());
            }
        }
    }

    #[test]
    fn laser_frame_geometry_and_guard_row() {
        for (index, width, height) in [
            (0u16, 2336u16, 3386u16),
            (1, 2400, 4080),
            (2, 2400, 3180),
            (65535, 2336, 3386),
        ] {
            let mut p = printer(3, 1, 0);
            p[44..46].copy_from_slice(&width.to_be_bytes());
            p[48..50].copy_from_slice(&(height + 1).to_be_bytes());
            p[106..108].copy_from_slice(&index.to_be_bytes());
            let profile = PagePrinter::from_slot(&p[44..]).unwrap();
            assert_eq!(
                (
                    profile.width,
                    profile.height,
                    profile.pitch,
                    profile.band_rows
                ),
                (width, height, Some([300, 300]), 1)
            );
            assert!(PagePrinter::from_slot(&p[44..107]).is_none());
            let size = usize::from(width / 8) * usize::from(height);
            let mut frame = vec![0; size + usize::from(width / 8)];
            frame[size - 1] = 127;
            assert_eq!(decode(&p, &frame).unwrap(), frame[..size]);
            assert!(decode(&p, &frame[..size]).is_err());
            frame[size] = 1;
            assert!(decode(&p, &frame).is_err());
            frame[size] = 0;
            p[48..50].copy_from_slice(&(height - 1).to_be_bytes());
            assert!(decode(&p, &frame).is_err());
            frame[size - 1] = 0;
            assert_eq!(
                decode(&p, &frame).unwrap().len(),
                size - usize::from(width / 8)
            );
            frame.push(0);
            assert!(decode(&p, &frame).is_err());
            p[44..46].copy_from_slice(&(width - 8).to_be_bytes());
            assert!(PagePrinter::from_slot(&p[44..]).is_none());
        }
    }

    fn single(packed: bool) -> Vec<u8> {
        let mut p = printer(2, 1, 0);
        p[47] = u8::from(packed);
        p[55] = 0x30;
        p[76..].fill(0xff);
        cmd(&mut p, 32, b"\x1b*t150R");
        cmd(
            &mut p,
            266,
            if packed {
                b"\x1b*b1M\x1b*r0A"
            } else {
                b"\x1b*r0A"
            },
        );
        if !packed {
            cmd(&mut p, 64, b"\x1b*b8W");
        }
        cmd(&mut p, 128, b"\x0c");
        cmd(&mut p, 160, b"\x1b*rB");
        p
    }

    #[test]
    fn raw_and_paired_rows_do_not_interpret_data_as_commands() {
        let p = single(false);
        let m = PagePrinter::from_slot(&p[44..]).unwrap();
        assert_eq!((m.dpi, m.pitch), (300, Some([150, 150])));
        let bytes = b"\x1b*t150R\x1b*r0A\x1b*b8W\x1b*rB\x1b*b\x0c\x0c\x1b*rB";
        let raster = decode(&p, bytes).unwrap();
        assert_eq!(&raster[..8], b"\x1b*rB\x1b*b\x0c");
        assert_eq!(raster.len(), 128 * 8);
        assert!(raster[8..].iter().all(|b| *b == 0));
        for i in 0..bytes.len() {
            assert!(decode(&p, &bytes[..i]).is_err());
        }
        assert!(decode(&p, &[bytes.as_slice(), bytes.as_slice()].concat()).is_err());
        assert!(decode(&single(true), bytes).is_err());
        let packed = single(true);
        let page = |payload: &[u8]| {
            decode(
                &packed,
                &[
                    b"\x1b*t150R\x1b*b1M\x1b*r0A".as_slice(),
                    payload,
                    b"\x1b*rB",
                ]
                .concat(),
            )
        };
        let bits = page(b"\x1b*b4W\x02\xaa\x01\xbb\x1b*b2W\x07\xcc").unwrap();
        assert_eq!(&bits[..8], &[170, 170, 170, 187, 187, 0, 0, 0]);
        assert_eq!(&bits[8..16], &[204; 8]);
        for s in [
            b"\x1b*b2W\x08\xcc".as_slice(),
            b"\x1b*b3W\x02\x12\x34",
            b"\x1b*b65536W",
            b"\x1b*b-2W",
            b"\x1b*b2W\x01",
        ] {
            assert!(page(s).is_err())
        }
        assert!(page(&b"\x1b*b2W\x07\x00".repeat(129)).is_err());
    }

    #[test]
    fn interlaced_bands_and_tripled_columns() {
        let p = printer(1, 2, 40);
        let mut data = b"START\x1b*(\x01\0\x80\x40\x01\r\x1b*(\x01\0\x80\0\x01".to_vec();
        data.extend([13; 47]);
        data.extend(b"END");
        let bits = decode(&p, &data).unwrap();
        assert_eq!(
            bits.as_chunks::<8>()
                .0
                .iter()
                .enumerate()
                .filter_map(|(y, row)| (row[0] == 128).then_some(y))
                .collect::<Vec<_>>(),
            [0, 1, 18, 46, 47]
        );
        for n in 0..data.len() {
            assert!(decode(&p, &data[..n]).is_err());
        }
        let mut p = printer(0, 1, 3);
        p[50] = 2;
        let m = PagePrinter::from_slot(&p[44..]).unwrap();
        assert_eq!(m.pitch, Some([80, 72]));
        let bits = decode(&p, b"START\x1b*\x03\x03\0\x80\x80\x80\rEND").unwrap();
        assert_eq!(bits[0], 128);
        assert!(decode(&p, b"START\x1b*\x03\x03\0\x80\x00\x80\rEND").is_err());
        p[50] = 0;
        p[51] = 1;
        p[52] = 1;
        let d = PagePrinter::from_slot(&p[44..]).unwrap();
        assert_eq!(
            d.draft,
            Some(DraftHead {
                passes: 1,
                trim: true
            })
        );
        let bits = decode(&p, b"START\x1b*\x03\x01\0\x01\rEND").unwrap();
        assert_eq!(bits.len(), 16 * 128);
        assert_eq!(bits[0], 192);
        assert!(decode(&p, b"START\x1b*\x03\x41\0\x01\rEND").is_err());
        p[47] = 0;
        let fixed = [b"START\x1b*\x03".as_slice(), &[1; 64], b"\rEND"].concat();
        let bits = decode(&p, &fixed).unwrap();
        assert_eq!(&bits[..16], &[255; 16]);
    }
}
