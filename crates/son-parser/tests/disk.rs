use son_parser::disk::{scan, Origin};
use son_parser::file_ops::new_song;
use son_parser::image::*;

const S: usize = 512;
const ROOT: usize = 3 * S;
const DATA: usize = 5 * S;
fn put(b: &mut [u8], at: usize, n: u16) {
    b[at..at + 2].copy_from_slice(&n.to_le_bytes())
}
fn blank() -> Vec<u8> {
    let mut b = vec![0; 300 * S];
    put(&mut b, 11, 512);
    b[13] = 1;
    put(&mut b, 14, 1);
    b[16] = 2;
    put(&mut b, 17, 32);
    put(&mut b, 19, 300);
    put(&mut b, 22, 1);
    b
}
fn sector(c: usize) -> usize {
    DATA + (c - 2) * S
}
fn link(b: &mut [u8], copy: usize, c: usize, next: usize) {
    let off = (copy + 1) * S + c * 3 / 2;
    let v = u16::from_le_bytes([b[off], b[off + 1]]);
    let n = if c % 2 == 0 {
        (v & 0xf000) | next as u16
    } else {
        (v & 15) | ((next as u16) << 4)
    };
    put(b, off, n)
}
fn dir(b: &mut [u8], at: usize, name: &[u8; 11], cluster: u16, size: usize) {
    b[at..at + 11].copy_from_slice(name);
    put(b, at + 26, cluster);
    b[at + 28..at + 32].copy_from_slice(&(size as u32).to_le_bytes());
    put(b, at + 24, 7 << 9 | 4 << 5 | 22);
    put(b, at + 22, 1 << 11 | 14 << 5 | 23);
}
fn song() -> Vec<u8> {
    let mut img = new_song();
    assert!(img.create_track(32));
    let t = img.track_mut(32).unwrap();
    t.insert_note(TICK_ORIGIN, 16, 36, 89, 1);
    t.insert_event(Event::new(15, 0, TICK_ORIGIN + 32, 1, 0, 16));
    t.insert_event(Event::new(12, 6, TICK_ORIGIN + 32, 0, 0, 16));
    t.insert_event(Event::new(9, 39, TICK_ORIGIN + 35, 123, 0, 16));
    t.insert_event(Event::new(7, 100, TICK_ORIGIN + 36, 127, 9, 16));
    img.to_bytes()
}
fn write(disk: &mut [u8], data: &[u8], first: usize, stride: usize) {
    let count = data.len().div_ceil(S);
    for (i, chunk) in data.chunks(S).enumerate() {
        let c = first + stride * i;
        let dest = sector(c);
        disk[dest..dest + chunk.len()].copy_from_slice(chunk);
        let next = if i + 1 == count { 0xfff } else { c + stride };
        for table in 0..2 {
            link(disk, table, c, next)
        }
    }
}

#[test]
fn named_backup_in_subdirectory_uses_the_second_table_and_keeps_the_exact_size() {
    let mut disk = blank();
    let bytes = song();
    dir(&mut disk, ROOT, b"ORIGINAL   ", 2, 0);
    disk[ROOT + 11] = 16;
    for table in 0..2 {
        link(&mut disk, table, 2, 0xfff)
    }
    dir(&mut disk, sector(2), b".          ", 2, 0);
    disk[sector(2) + 11] = 16;
    dir(&mut disk, sector(2) + 32, b"SESSION BON", 7, bytes.len());
    dir(&mut disk, ROOT + 32, b"BROKEN  SON", 5000, bytes.len());
    write(&mut disk, &bytes, 7, 3);
    link(&mut disk, 0, 10, 7);
    let catalog = scan(&disk, false).unwrap();
    assert!(catalog.tables_differ);
    assert_eq!(catalog.unreadable, 1);
    assert_eq!(catalog.songs.len(), 1);
    let result = &catalog.songs[0];
    assert_eq!(result.folder, "ORIGINAL/");
    assert_eq!(result.name, "SESSION");
    assert_eq!(result.origin, Origin::Backup);
    assert_eq!(result.modified.as_deref(), Some("1987-04-22 01:14:46"));
    assert_eq!(result.bytes, bytes);
    assert_eq!(result.tracks, 1);
    assert!(result.sysex);
    assert_eq!(result.notes, 2);
    assert_eq!(scan(&disk, true).unwrap().songs.len(), 1);
}

#[test]
fn recovery_is_opt_in_resolves_chains_and_validates_contiguous_material() {
    let mut disk = blank();
    let data = song();
    write(&mut disk, &data, 11, 3);
    assert!(scan(&disk, false).unwrap().songs.is_empty());
    let found = scan(&disk, true).unwrap();
    assert_eq!(found.songs.len(), 1);
    assert_eq!(found.songs[0].origin, Origin::LostChain);
    assert_eq!(found.songs[0].bytes, data);
    let mut disk = blank();
    disk[sector(51)..sector(51) + data.len()].copy_from_slice(&data);
    let found = scan(&disk, true).unwrap();
    assert_eq!(found.songs.len(), 1);
    assert_eq!(found.songs[0].origin, Origin::Contiguous);
    assert_eq!(found.songs[0].bytes, data);
    // A truncated table must never produce a plausible new song.
    disk[sector(51) + SLOT_TABLE_OFFSET + 4..sector(51) + SLOT_TABLE_OFFSET + 8].fill(255);
    assert!(scan(&disk, true).unwrap().songs.is_empty());
}

#[test]
fn damaged_tail_emits_only_intact_pairs_into_a_new_pattern_song() {
    let mut disk = blank();
    let mut data = song();
    let len = data.len();
    data[len - 6..].fill(0xe5);
    disk[DATA..DATA + data.len()].copy_from_slice(&data);
    let catalog = scan(&disk, true).unwrap();
    assert_eq!(catalog.songs.len(), 1);
    let item = &catalog.songs[0];
    assert_eq!(item.origin, Origin::NotesOnly);
    assert!(!item.sysex);
    assert_eq!(item.notes, 1);
    let doc = SonImage::parse(&item.bytes).unwrap();
    assert_eq!(doc.param_u8(0x324), 0);
    let t = doc.track(32).unwrap();
    assert_eq!(t.events.len(), 2);
    assert_eq!(t.notes()[0].end, Some(TICK_ORIGIN + 16));
    assert_eq!(t.notes()[0].channel, 1);
    assert_eq!(doc.to_bytes(), item.bytes);
}

#[test]
fn bad_geometry_loops_and_invalid_dates_do_not_leak_data() {
    assert!(scan(&[0; 512], false).is_err());
    let mut disk = blank();
    assert!(scan(&disk[..2000], true).is_err());
    let data = song();
    write(&mut disk, &data, 7, 1);
    dir(&mut disk, ROOT, b"SESSION SON", 7, data.len());
    put(&mut disk, ROOT + 24, 7 << 9 | 2 << 5 | 29);
    assert_eq!(scan(&disk, false).unwrap().songs[0].modified, None);
    for table in 0..2 {
        link(&mut disk, table, 7, 7)
    }
    let result = scan(&disk, false).unwrap();
    assert!(result.songs.is_empty());
    assert_eq!(result.unreadable, 1);
    put(&mut disk, 22, 0);
    assert!(scan(&disk, true).is_err());
}

#[test]
fn local_disk_catalog_is_read_only_and_all_reported_songs_round_trip() {
    let Some(root) = std::env::var_os("SON_DISKS") else {
        return;
    };
    let (mut count, mut named, mut lost, mut rebuilt, mut broken) = (0, 0, 0, 0, 0);
    for f in std::fs::read_dir(root).unwrap().flatten() {
        let path = f.path();
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("st"))
        {
            continue;
        }
        let bytes = std::fs::read(path).unwrap();
        let files = scan(&bytes, false).unwrap();
        let all = scan(&bytes, true).unwrap();
        count += 1;
        broken += files.unreadable;
        named += files.songs.len();
        assert_eq!(files.unreadable, all.unreadable);
        for (i, f) in all.songs.iter().enumerate() {
            if i < files.songs.len() {
                assert_eq!(files.songs[i].bytes, f.bytes)
            } else if f.origin == Origin::NotesOnly {
                rebuilt += 1;
                assert!(!f.sysex)
            } else {
                lost += 1
            }
            assert_eq!(SonImage::parse(&f.bytes).unwrap().to_bytes(), f.bytes);
        }
    }
    assert!(count > 0);
    eprintln!("{count} disks. {named} named songs and backups, {lost} recovered candidates, {rebuilt} notes only, {broken} unreadable.");
}
