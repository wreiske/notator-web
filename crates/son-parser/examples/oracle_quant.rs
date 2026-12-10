//! Apply the remaining quantize-family edits to a song: `oracle_quant IN OUT`.
//! Capture, On & Off, On and All quantize, Humanize, every length function
//! and a user-groove Dynamic, each on a different track.
use son_parser::image::*;
use son_parser::quantize::*;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    let mut slots: Vec<u16> = img.blocks.iter().map(|b| b.slot).filter(|&s| s >= SLOT_FIRST_TRACK).filter(|&s| img.track(s).is_some_and(|t| t.events.iter().filter(|e| e.is_note_on()).count() >= 4 && t.header[8] == 0)).collect();
    slots.sort();
    println!("{} tracks with notes", slots.len());
    let mut it = slots.iter().copied().cycle();
    img.set_param_u8(0x32D, 24);
    img.set_param_u8(0x32E, 30);
    for mode in [QuantizeMode::Capture, QuantizeMode::OnAndOff, QuantizeMode::On, QuantizeMode::All] {
        let s = it.next().unwrap();
        assert!(quantize_track(&mut img, s, 4, mode));
    }
    let s = it.next().unwrap();
    assert!(humanize_track(&mut img, s, 20, 12345));
    for op in [LengthOp::Quantize, LengthOp::QuantizeMin, LengthOp::Minimum, LengthOp::Maximum, LengthOp::Fixed, LengthOp::Add, LengthOp::Subtract] {
        let s = it.next().unwrap();
        let v = 48 * (img.ticks_per_quarter() / 192);
        assert!(length_track(&mut img, s, op, v));
    }
    // User groove 1 = the first track, dynamic 8; applied to another track.
    // Template and target in the same real pattern (pattern 0 is reset on load).
    let t0 = *slots.iter().find(|&&s| s >= 32 && slots.iter().filter(|&&o| (o - 16) / 16 == (s - 16) / 16).count() >= 2).unwrap();
    let t1 = *slots.iter().find(|&&s| s != t0 && (s - 16) / 16 == (t0 - 16) / 16).unwrap();
    let p = (t0 - 16) / 16;
    img.set_param_u8(0x330, 0x80 | ((t0 - 16) % 16) as u8);
    img.set_param_u8(0x340, p as u8);
    img.set_param_u8(0x350, 0x30);
    img.set_param_u8(0x360, 100);
    assert!(groove_track(&mut img, t1, 1));
    println!("dynamic changed {:?} notes", dynamic_track(&mut img, t1, 1));
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
