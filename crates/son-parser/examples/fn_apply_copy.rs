//! Apply a Copy menu or Arr-to-Patt function as Notator SL 3.21 would after
//! loading the song (load upgrade first), for comparison with 3.21's own output:
//!
//!     fn_apply_copy IN OUT OP ARGS...
//!
//! OPs:
//!   copy SRC DST
//!   swap SRC DST
//!   merge SRC DST
//!   del SLOT
//!   delperm SLOT
//!   seg SRC DST SRC_START SRC_END DST_START REPEATS REPLACE
//!   mseg SRC_PAT DST_PAT EXCLUDE_HEX SRC_START SRC_END DST_START REPEATS REPLACE
//!   arrcopy SRC_START SRC_END DST_START REPEATS REPLACE
//!   patcopy SRC_PAT DST_PAT TRACKS32 SKIP_OR_ABORT
//!   arr2patt CHAIN TRK0 DST_PAT START END REPLACE ACCEPT_OR_IGNORE
use son_parser::functions::copy::*;
use son_parser::SonImage;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    son_parser::upgrade::upgrade(&mut img);
    let ok = match a[3].as_str() {
        "copy" => copy_track(&mut img, a[4].parse().unwrap(), a[5].parse().unwrap(), OccupiedAction::Cancel),
        "swap" => swap_tracks(&mut img, a[4].parse().unwrap(), a[5].parse().unwrap()),
        "merge" => merge_tracks(&mut img, a[4].parse().unwrap(), a[5].parse().unwrap()),
        "del" => delete_track(&mut img, a[4].parse().unwrap()),
        "delperm" => delete_track_permanent(&mut img, a[4].parse().unwrap()),
        "seg" => segment_copy(
            &mut img,
            a[4].parse().unwrap(),
            a[5].parse().unwrap(),
            SegmentCopyOptions {
                src_start: a[6].parse().unwrap(),
                src_end: a[7].parse().unwrap(),
                dst_start: a[8].parse().unwrap(),
                repeats: a[9].parse().unwrap(),
                replace: a[10] != "0",
            },
        ),
        "mseg" => {
            multi_segment_copy(
                &mut img,
                a[4].parse().unwrap(),
                a[5].parse().unwrap(),
                u16::from_str_radix(&a[6], 16).unwrap(),
                SegmentCopyOptions {
                    src_start: a[7].parse().unwrap(),
                    src_end: a[8].parse().unwrap(),
                    dst_start: a[9].parse().unwrap(),
                    repeats: a[10].parse().unwrap(),
                    replace: a[11] != "0",
                },
            ) > 0
        }
        "arrcopy" => arrange_copy(
            &mut img,
            SegmentCopyOptions {
                src_start: a[4].parse().unwrap(),
                src_end: a[5].parse().unwrap(),
                dst_start: a[6].parse().unwrap(),
                repeats: a[7].parse().unwrap(),
                replace: a[8] != "0",
            },
        ),
        "patcopy" => copy_pattern(
            &mut img,
            a[4].parse().unwrap(),
            a[5].parse().unwrap(),
            a[6] != "0",
            if a[7] == "abort" {
                PatternConflict::Abort
            } else {
                PatternConflict::Skip
            },
        ),
        "arr2patt" => arr_to_patt_track(
            &mut img,
            a[4].parse().unwrap(),
            a[5].parse().unwrap(),
            a[6].parse().unwrap(),
            a[7].parse().unwrap(),
            a[8].parse().unwrap(),
            a[9] != "0",
            if a[10] == "ignore" {
                ChannelMismatch::Ignore
            } else {
                ChannelMismatch::Accept
            },
        ),
        op => panic!("unknown op {op}"),
    };
    assert!(ok, "op {} did nothing", a[3]);
    if let Ok(f) = std::env::var("FN_ARR_STATE_FROM") {
        let other = SonImage::parse(&std::fs::read(f).unwrap()).unwrap();
        let src = other.track(3).unwrap().header;
        img.track_mut(3).unwrap().header[0x16..0x1C].copy_from_slice(&src[0x16..0x1C]);
    }
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
