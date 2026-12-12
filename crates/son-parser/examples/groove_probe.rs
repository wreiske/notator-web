//! Write the list of synthetic input cases supplied by tools/oracle/groove321.py.
#[path = "../tests/common/groove.rs"]
mod groove;
fn main() {
    use std::io::BufRead;
    let root = std::path::PathBuf::from(std::env::args_os().nth(1).unwrap());
    for row in std::io::stdin().lock().lines() {
        let row = row.unwrap();
        let f: Vec<_> = row.split_whitespace().collect();
        let [scale, variant, kind, value, arg] = f[..] else {
            panic!()
        };
        let song = groove::probe(
            scale.parse().unwrap(),
            variant.parse().unwrap(),
            kind,
            value.parse().unwrap(),
            arg.parse().unwrap(),
        );
        let input = root.join(format!("{}.in.SON", row.replace(' ', "-")));
        if std::fs::read(&input).ok().as_deref() != Some(&song.to_bytes()) {
            let _ = std::fs::remove_file(input.with_extension("").with_extension("out.SON"));
            std::fs::write(input, song.to_bytes()).unwrap();
        }
    }
}
