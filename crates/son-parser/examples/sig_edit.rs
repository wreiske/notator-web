//! Change a song's opening time signature: `sig_edit IN OUT NUM DEN`.
use son_parser::image::SonImage;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mut img = SonImage::parse(&std::fs::read(&a[1]).unwrap()).unwrap();
    let before = img.signatures();
    assert!(img.set_time_signature(a[3].parse().unwrap(), a[4].parse().unwrap()));
    let after = img.signatures();
    println!("{} signature entries before, {} after; first {}/{} -> {}/{}", before.len(), after.len(), before[0].numerator, before[0].denominator, after[0].numerator, after[0].denominator);
    std::fs::write(&a[2], img.to_bytes()).unwrap();
}
