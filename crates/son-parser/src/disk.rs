//! Read-only Atari ST disk import. Keep named files, lost FAT chains,
//! contiguous candidates and rebuilt notes distinct. Never change a disk
//! image and never infer a filename from a nearby directory entry.
use crate::image::*;
use crate::options::decode_atari_st;
use std::collections::BTreeSet;

const MAX_IMAGE: usize = 4 * 1024 * 1024;
const MAX_CLUSTERS: usize = 4084;
const INVALID: &str = "This is not a supported uncompressed Atari FAT12 .ST disk.";
const LIMIT: &str = "Too many overlapping records in this disk image.";
type Read<T> = Result<T, &'static str>;

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub enum Origin {
    Song,
    Backup,
    LostChain,
    Contiguous,
    NotesOnly,
}

#[derive(Debug)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct DiskSong {
    pub name: String,
    pub folder: String,
    pub cluster: usize,
    pub origin: Origin,
    /// Local FAT wall time. No timezone is recorded on the disk.
    pub modified: Option<String>,
    pub tracks: usize,
    pub notes: usize,
    pub size: usize,
    pub sysex: bool,
    pub damaged_tracks: usize,
    #[cfg_attr(feature = "wasm", serde(skip))]
    pub bytes: Vec<u8>,
}

#[derive(Debug, Default)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize),
    serde(rename_all = "camelCase")
)]
pub struct DiskCatalog {
    pub songs: Vec<DiskSong>,
    pub unreadable: usize,
    pub tables_differ: bool,
}

fn word(b: &[u8], p: usize) -> usize {
    u16::from_le_bytes([b[p], b[p + 1]]) as usize
}
fn long(b: &[u8], p: usize) -> usize {
    u32::from_le_bytes(b[p..p + 4].try_into().unwrap()) as usize
}

fn timestamp(record: &[u8]) -> Option<String> {
    let d = word(record, 24);
    let time = word(record, 22);
    let year = (d >> 9) + 1980;
    let month = (d >> 5) & 15;
    let day = d & 31;
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let max = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return None,
    };
    if day == 0 || day > max {
        return None;
    }
    let (h, m, s) = (time >> 11, (time >> 5) & 63, (time & 31) * 2);
    let mut date = format!("{year:04}-{month:02}-{day:02}");
    if h < 24 && m < 60 && s < 60 {
        date.push_str(&format!(" {h:02}:{m:02}:{s:02}"))
    }
    Some(date)
}

struct Disk<'a> {
    bytes: &'a [u8],
    root: &'a [u8],
    tables: Vec<&'a [u8]>,
    start: usize,
    cluster_size: usize,
    count: usize,
}

impl<'a> Disk<'a> {
    fn open(bytes: &'a [u8]) -> Read<Self> {
        if bytes.len() < 512 || bytes.len() > MAX_IMAGE {
            return Err(INVALID);
        }
        let sector = word(bytes, 11);
        let per = bytes[13] as usize;
        let reserved = word(bytes, 14);
        let copies = bytes[16] as usize;
        let roots = word(bytes, 17);
        let sectors = word(bytes, 19);
        let table = word(bytes, 22);
        if !matches!(sector, 128 | 256 | 512 | 1024 | 2048 | 4096)
            || !per.is_power_of_two()
            || reserved == 0
            || !(1..=2).contains(&copies)
            || roots == 0
            || table == 0
            || sectors == 0
        {
            return Err(INVALID);
        }
        let bytes = bytes
            .get(..sectors * sector)
            .ok_or("Disk image ends before the last declared sector.")?;
        let root_start = (reserved + copies * table) * sector;
        let root_end = root_start + roots * 32;
        let root = bytes.get(root_start..root_end).ok_or(INVALID)?;
        let start = root_end.next_multiple_of(sector);
        let cluster_size = per * sector;
        let count = (bytes.len().checked_sub(start).ok_or(INVALID)?) / cluster_size;
        if !(1..=MAX_CLUSTERS).contains(&count) || (count + 2) * 3 > table * sector * 2 {
            return Err(INVALID);
        }
        let tables = bytes[reserved * sector..root_start]
            .chunks_exact(table * sector)
            .collect();
        Ok(Self {
            bytes,
            root,
            tables,
            start,
            cluster_size,
            count,
        })
    }
    fn index(&self, cluster: usize) -> Option<usize> {
        if !(2..self.count + 2).contains(&cluster) {
            return None;
        }
        Some(self.start + (cluster - 2) * self.cluster_size)
    }
    fn next(&self, copy: usize, cluster: usize) -> usize {
        let v = word(self.tables[copy], cluster * 3 / 2);
        if cluster.is_multiple_of(2) {
            v & 0xfff
        } else {
            v >> 4
        }
    }
    fn chain(&self, copy: usize, first: usize) -> Option<Vec<usize>> {
        let mut ids = Vec::new();
        let mut c = first;
        let mut seen = vec![false; self.count + 2];
        loop {
            self.index(c)?;
            if seen[c] {
                return None;
            }
            seen[c] = true;
            ids.push(c);
            c = self.next(copy, c);
            if c >= 0xff8 {
                return Some(ids);
            }
            if c >= 0xff0 {
                return None;
            }
        }
    }
    fn read(&self, ids: &[usize], len: usize) -> Option<Vec<u8>> {
        if len == 0 || len > ids.len() * self.cluster_size {
            return None;
        }
        let mut data = Vec::with_capacity(len);
        for &id in ids {
            let i = self.index(id)?;
            data.extend_from_slice(&self.bytes[i..i + self.cluster_size.min(len - data.len())]);
            if data.len() == len {
                break;
            }
        }
        Some(data)
    }
}

fn describe(img: &SonImage, bytes: Vec<u8>, cluster: usize, origin: Origin) -> DiskSong {
    let mut tracks = 0;
    let mut notes = 0;
    let mut sysex = false;
    let mut damaged_tracks = 0;
    for block in &img.blocks {
        if block.slot < SLOT_FIRST_TRACK + TRACKS_PER_PATTERN {
            continue;
        }
        let BlockData::Track(t) = &block.data else {
            damaged_tracks += 1;
            continue;
        };
        if !t.events.is_empty() {
            tracks += 1
        }
        notes += t.events.iter().filter(|e| e.is_note_on()).count();
        sysex |= t.events.iter().any(|e| e.status() == 15);
    }
    DiskSong {
        name: format!("Cluster {cluster}"),
        folder: String::new(),
        modified: None,
        cluster,
        origin,
        tracks,
        notes,
        sysex,
        damaged_tracks,
        size: bytes.len(),
        bytes,
    }
}

fn file_component(bytes: &[u8]) -> String {
    decode_atari_st(bytes)
        .trim_end()
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':') {
                '_'
            } else {
                c
            }
        })
        .collect()
}

// SonImage::track intentionally hides slot zero from track editors.
fn empty_template(img: &SonImage) -> Option<&TrackBlock> {
    match &img.blocks[img.block_index(SLOT_EMPTY)?].data {
        BlockData::Track(t) => Some(t),
        BlockData::Raw(_) => None,
    }
}

// A directory supplies an authoritative size. A damaged slot in such a
// song may be preserved as an opaque block by the ordinary document reader.
fn directory_song(bytes: Vec<u8>, cluster: usize, origin: Origin) -> Option<DiskSong> {
    let img = SonImage::parse(&bytes).ok()?;
    if empty_template(&img).is_none() || img.track(SLOT_SENTINEL).is_none() {
        return None;
    }
    Some(describe(&img, bytes, cluster, origin))
}

fn has_header(bytes: &[u8]) -> bool {
    bytes.len() >= 8
        && bytes[..2] == MAGIC.to_be_bytes()
        && bytes[4..6] == (SLOT_COUNT as u16).to_be_bytes()
}

struct Scan<'a> {
    disk: Disk<'a>,
    catalog: DiskCatalog,
    budget: usize,
    named: BTreeSet<usize>,
    dirs: BTreeSet<usize>,
}
impl Scan<'_> {
    fn charge(&mut self, len: usize) -> Read<()> {
        self.budget = self.budget.checked_sub(len.max(1024)).ok_or(LIMIT)?;
        Ok(())
    }
    fn directory(&mut self, dir: &[u8], path: &str, depth: u8) -> Read<()> {
        if depth > 16 {
            return Ok(());
        }
        for record in dir.chunks_exact(32) {
            if record[0] == 0 {
                break;
            }
            if matches!(record[0], 0xe5 | b'.') || record[11] & 8 != 0 {
                continue;
            }
            let c = word(record, 26);
            if record[11] & 16 != 0 {
                if !self.dirs.insert(c) {
                    continue;
                }
                let Some(ids) = self.disk.chain(0, c) else {
                    continue;
                };
                let size = ids.len() * self.disk.cluster_size;
                self.charge(size)?;
                if let Some(folder) = self.disk.read(&ids, size) {
                    let name = file_component(&record[..8]);
                    self.directory(&folder, &format!("{path}{name}/"), depth + 1)?;
                }
                continue;
            }
            let ext = &record[8..11];
            let origin = if ext.eq_ignore_ascii_case(b"SON") {
                Origin::Song
            } else if ext.eq_ignore_ascii_case(b"BON") {
                Origin::Backup
            } else {
                continue;
            };
            let size = long(record, 28);
            let mut found = None;
            if (HEAP_START..=self.disk.bytes.len()).contains(&size) {
                for copy in 0..self.disk.tables.len() {
                    let Some(chain) = self.disk.chain(copy, c) else {
                        continue;
                    };
                    if size > chain.len() * self.disk.cluster_size {
                        continue;
                    }
                    self.charge(size)?;
                    let Some(bytes) = self.disk.read(&chain, size) else {
                        continue;
                    };
                    if let Some(song) = directory_song(bytes, c, origin) {
                        found = Some(song);
                        break;
                    }
                }
            }
            if let Some(mut song) = found {
                song.name = file_component(&record[..8]);
                song.folder = path.to_owned();
                song.modified = timestamp(record);
                self.named.insert(c);
                self.catalog.songs.push(song);
            } else {
                self.catalog.unreadable += 1
            }
        }
        Ok(())
    }
}

// The size of a directory-less song is derived from its slot-1 sentinel,
// never from the next convenient sequence of zeroes or the next song.
fn candidate_size(bytes: &[u8]) -> Option<usize> {
    if !has_header(bytes)
        || bytes.len() < HEAP_START
        || be32_at(bytes, SLOT_TABLE_OFFSET) != HEAP_START
    {
        return None;
    }
    let end = be32_at(bytes, SLOT_TABLE_OFFSET + 4);
    if end < HEAP_START + LEGACY_TRACK_HEADER_LEN + RECORD_LEN || end > MAX_IMAGE || end % 2 != 0 {
        return None;
    }
    let mut occupied = BTreeSet::new();
    for x in (SLOT_TABLE_OFFSET + 8..HEAP_START).step_by(4) {
        let p = be32_at(bytes, x);
        if p == HEAP_START {
            continue;
        }
        if p <= HEAP_START || p >= end || p % 2 != 0 || !occupied.insert(p) {
            return None;
        }
    }
    let header = match bytes.get(end + 2).copied().map(usize::from) {
        Some(LEGACY_TRACK_HEADER_LEN) => LEGACY_TRACK_HEADER_LEN,
        _ => TRACK_HEADER_LEN,
    };
    Some(end + header + RECORD_LEN)
}

fn be32_at(b: &[u8], offset: usize) -> usize {
    u32::from_be_bytes(b[offset..offset + 4].try_into().unwrap()) as usize
}

fn clean_block(t: &TrackBlock) -> bool {
    t.trailer.is_empty()
        && t.leading_ext.is_empty()
        && t.events.iter().all(|e| e.position() <= 0xffffe)
}

fn candidate(data: &[u8], cluster: usize, origin: Origin) -> Option<DiskSong> {
    let length = candidate_size(data)?;
    let bytes = data.get(..length)?;
    let img = SonImage::parse(bytes).ok()?;
    if !empty_template(&img)?.events.is_empty() || !img.track(SLOT_SENTINEL)?.events.is_empty() {
        return None;
    }
    for block in &img.blocks {
        match &block.data {
            BlockData::Track(t) if clean_block(t) => {}
            BlockData::Raw(r)
                if matches!(block.slot, SLOT_SETUP | SLOT_PRINTER)
                    && r.len() >= LEGACY_TRACK_HEADER_LEN + RECORD_LEN => {}
            _ => return None,
        }
    }
    if img.to_bytes() != bytes {
        return None;
    }
    let item = describe(&img, bytes.to_vec(), cluster, origin);
    (item.tracks > 0).then_some(item)
}

// Reconstruct only unambiguous, paired attacks and releases from complete
// blocks before the first broken one. Drop extension words, P_USER, SysEx,
// patch changes, channel automation, score signs and the original transport.
// A partially overwritten disk must never supply setup commands via salvage.
fn fragments(data: &[u8], cluster: usize) -> Option<DiskSong> {
    let length = candidate_size(data)?;
    let bytes = &data[..data.len().min(length)];
    let source = SonImage::parse(bytes).ok()?;
    if !clean_block(empty_template(&source)?) {
        return None;
    }
    let mut dest = crate::file_ops::new_song();
    dest.set_param_u8(0x324, 0);
    if source.ticks_per_quarter() == 384 {
        crate::options::set_hi_res_1536(&mut dest, true);
    }
    if (25.0..=250.0).contains(&source.tempo_bpm()) {
        dest.set_tempo_bpm(source.tempo_bpm())
    }
    if let (1..=32, Some(_)) = source.time_signature() {
        for id in [crate::song::P_SIG_NUMERATOR, crate::song::P_SIG_DENOMINATOR] {
            dest.set_param_u16(id, source.param_u16(id));
        }
        dest.set_param_u16(0x22, dest.ticks_per_bar() as u16);
    }
    for block in &source.blocks {
        if matches!(block.slot, SLOT_SETUP | SLOT_PRINTER) {
            continue;
        }
        let BlockData::Track(t) = &block.data else {
            break;
        };
        if !clean_block(t) {
            break;
        }
        if block.slot < SLOT_FIRST_TRACK + TRACKS_PER_PATTERN {
            continue;
        }
        let params = t.params();
        if params.port > 5
            || params.channel > 16
            || params.ghost_of != 0
            || !t
                .events
                .windows(2)
                .all(|e| e[0].position() <= e[1].position())
        {
            continue;
        }
        let mut keep = vec![false; t.events.len()];
        for pair in t.notes() {
            if let Some(off) = pair
                .off_index
                .filter(|&n| t.events[n].position() > pair.start)
            {
                keep[pair.on_index] = true;
                keep[off] = true;
            }
        }
        if !keep.iter().any(|&x| x) {
            continue;
        }
        if !dest.create_track(block.slot) {
            return None;
        }
        let track = dest.track_mut(block.slot)?;
        track.header[3] = t.header[3] & 31;
        track.header[0x16..0x1e].copy_from_slice(&t.header[0x16..0x1e]);
        for (e, wanted) in t.events.iter().zip(keep) {
            if wanted {
                track.events.push(Event::new(
                    e.status(),
                    e.data1(),
                    e.position(),
                    e.data2(),
                    e.channel(),
                    16,
                ))
            }
        }
    }
    let item = describe(&dest, dest.to_bytes(), cluster, Origin::NotesOnly);
    (item.notes > 0).then_some(item)
}

impl Scan<'_> {
    fn recover(&mut self) -> Read<()> {
        for cluster in 2..self.disk.count + 2 {
            if self.named.contains(&cluster) {
                continue;
            }
            let start = self.disk.index(cluster).ok_or(INVALID)?;
            let data = &self.disk.bytes[start..];
            if !has_header(data) {
                continue;
            }
            let mut found = None;
            for copy in 0..self.disk.tables.len() {
                let Some(ids) = self.disk.chain(copy, cluster) else {
                    continue;
                };
                let size = ids.len() * self.disk.cluster_size;
                self.charge(size)?;
                if let Some(chain) = self.disk.read(&ids, size) {
                    found = candidate(&chain, cluster, Origin::LostChain);
                    if found.is_some() {
                        break;
                    }
                }
            }
            if found.is_none() {
                let Some(size) = candidate_size(data) else {
                    continue;
                };
                self.charge(size)?;
                found = candidate(data, cluster, Origin::Contiguous)
                    .or_else(|| fragments(data, cluster));
            }
            if let Some(song) = found {
                if !self.catalog.songs.iter().any(|s| s.bytes == song.bytes) {
                    self.catalog.songs.push(song);
                }
            }
        }
        Ok(())
    }
}

/// By default inspect only named directory entries. Recovery explicitly
/// opts into reading unused clusters and can reveal older, deleted versions.
pub fn scan(bytes: &[u8], recover: bool) -> Read<DiskCatalog> {
    let disk = Disk::open(bytes)?;
    let root = disk.root;
    let tables_differ = disk.tables.len() > 1 && disk.tables[0] != disk.tables[1];
    let mut scan = Scan {
        disk,
        catalog: DiskCatalog {
            tables_differ,
            ..Default::default()
        },
        budget: bytes.len() * 6,
        named: BTreeSet::new(),
        dirs: BTreeSet::new(),
    };
    scan.directory(root, "", 0)?;
    if recover {
        scan.recover()?
    }
    Ok(scan.catalog)
}
