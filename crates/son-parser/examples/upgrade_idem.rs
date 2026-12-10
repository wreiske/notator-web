//! upgrade is a no-op on 3.21 saves and idempotent: upgrade_idem DIR
use son_parser::SonImage;
fn main() {
    let dir = std::env::args().nth(1).unwrap();
    let (mut n, mut bad) = (0, 0);
    for i in 1..400 {
        for kind in ["in", "out"] {
            let Ok(d) = std::fs::read(format!("{dir}/{i:03}.{kind}.SON")) else { continue };
            let Ok(mut x) = SonImage::parse(&d) else { continue };
            n += 1;
            let r1 = son_parser::upgrade::upgrade(&mut x);
            let once = x.clone();
            let r2 = son_parser::upgrade::upgrade(&mut x);
            if x != once { bad += 1; println!("{i:03} {kind}: second upgrade changed {:?}", r2.steps); }
            if kind == "out" && r1.changed { bad += 1; println!("{i:03} out: 3.21 save changed by {:?}", r1.steps); }
        }
    }
    println!("{n} files, {bad} problems");
}
