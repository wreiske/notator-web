//! Add one of each score symbol to a song: sym_edit IN OUT
use son_parser::image::*;
use son_parser::score::*;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    let slot = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).find(|&s| img.track(s).is_some_and(|t| t.events.iter().any(|e| e.is_note_on()))).unwrap();
    let mk = |subtype, tick, text: Option<&str>, value, length_ticks, kind| NewSymbol {
        subtype,
        tick,
        value,
        channel: 0,
        text: text.map(String::from),
        length_ticks,
        kind,
        ..Default::default()
    };
    for s in [
        mk(TEXT, 0, Some("Verse one, softly"), 0, 0, 0),
        mk(LYRICS, 192, Some("la la"), 0, 0, 0),
        mk(CHORD, 384, Some("m7"), 9, 0, 0),
        mk(DYNAMICS, 576, None, 3, 0, 0),
        mk(SLUR, 768, None, 0x38, 384, 0),
        mk(LINE, 768, None, 0x40, 768, 1),
        mk(LINE, 1536, Some("1."), 0x40, 768, LINE_REPEAT_ENDING),
        mk(TRILL, 960, None, 1, 0, 0),
        mk(REPEAT_BAR, 1536, None, 1, 0, 0),
    ] {
        insert_symbol(&mut img, slot, &s).unwrap();
    }
    eprintln!("slot {slot}");
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
