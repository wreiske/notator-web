//! Apply an event function as Notator SL 3.21 would after loading the song
//! (load upgrade first), for comparison with the program's own result:
//!
//!     fn_apply_events IN OUT FUNCTION SLOT [ARG]
//!
//! FUNCTION: checkdup, dedupe, delkeep [SET], transform [SET]. SET is the
//! program's current transform set (default 0).
//!
//!     fn_apply_events prep IN OUT PRESET [INDEX]
//!
//! writes the transform-set preset PRESET (see `tests/common/event_sets.rs`) into set INDEX
//! (default 0) of IN, without any other change, so that 3.21 and the library
//! start from the same criteria.
#[path = "../tests/common/event_sets.rs"]
mod event_sets;

use event_sets::prepare;
use son_parser::functions::events::*;
use son_parser::SonImage;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a[1] == "prep" {
        let mut img = SonImage::parse(&std::fs::read(&a[2]).unwrap()).unwrap();
        let idx = a.get(5).map_or(0, |v| v.parse().unwrap());
        prepare(&mut img, &a[4], idx);
        std::fs::write(&a[3], img.to_bytes()).unwrap();
        return;
    }
    if a[1] == "dup" {
        // dup IN OUT SLOT: near-duplicates of every non-note event of SLOT
        // (same position; +5 ticks with data 1 + 1; +12 ticks; +20 ticks on
        // another channel), inserted as the program's editor would.
        let mut img = SonImage::parse(&std::fs::read(&a[2]).unwrap()).unwrap();
        let t = img.track_mut(a[4].parse().unwrap()).unwrap();
        let old = std::mem::take(&mut t.events);
        let mut extra = Vec::new();
        for e in &old {
            if matches!(e.status(), 8 | 9) {
                continue;
            }
            let mut c = e.clone();
            extra.push(c.clone());
            c.set_position(e.position() + 5);
            c.set_data1((e.data1() + 1) & 0x7F);
            extra.push(c.clone());
            c.set_position(e.position() + 12);
            c.set_data1(e.data1());
            extra.push(c.clone());
            c.set_position(e.position() + 20);
            c.set_channel(e.channel() ^ 3);
            extra.push(c);
        }
        t.events = old;
        for e in extra {
            t.insert_event(e);
        }
        std::fs::write(&a[3], img.to_bytes()).unwrap();
        return;
    }
    if a[1] == "sig" {
        // sig IN OUT: signature track (slot 15) of N_TUPLET.SON made 3/4,
        // and its deleted second entry revived as 6/8.
        let mut img = SonImage::parse(&std::fs::read(&a[2]).unwrap()).unwrap();
        let t = img.track_mut(15).unwrap();
        t.events[0].lead[4] = 0x07;
        t.events[1].lead[0] = 0x37;
        t.events[1].lead[1] = 0x70;
        std::fs::write(&a[3], img.to_bytes()).unwrap();
        return;
    }
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    let slot: u16 = a[4].parse().unwrap();
    let arg = |i: usize| -> usize { a.get(i).map_or(0, |v| v.parse().unwrap()) };
    let ok = match a[3].as_str() {
        "checkdup" => check_duplicated(&mut img, slot),
        "dedupe" => delete_duplicated_events(&mut img, slot),
        "delkeep" => delete_keep_events(&mut img, slot, arg(5)),
        "transform" => transform(&mut img, slot, arg(5)),
        "tmulti" => {
            let idx = open_set(&mut img, arg(5), false).unwrap();
            let set = transform_set(&img, idx).unwrap();
            let opts = MultiTransformOptions {
                from_pattern: a[6].parse().unwrap(),
                to_pattern: a[7].parse().unwrap(),
                all_channels: a[8] != "0",
                include_muted: a[9] != "0",
            };
            transform_multi(&mut img, slot, &set, opts) > 0
        }
        f => panic!("unknown function {f}"),
    };
    assert!(ok, "function did nothing");
    // FN_ARR_STATE_FROM=FILE: take the arrangement header bytes 0x16..0x1C,
    // where the program keeps screen state, from FILE.
    if let Ok(f) = std::env::var("FN_ARR_STATE_FROM") {
        let other = SonImage::parse(&std::fs::read(f).unwrap()).unwrap();
        let src = other.track(3).unwrap().header;
        img.track_mut(3).unwrap().header[0x16..0x1C].copy_from_slice(&src[0x16..0x1C]);
    }
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
