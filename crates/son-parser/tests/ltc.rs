use son_parser::{
    ltc::{sample_count, stripe, Reader},
    options::SmpteFps,
    timecode::{day, frame_seconds, frames, label},
};
use std::io::Write;
use std::process::{Command, Stdio};

const STANDARDS: [SmpteFps; 4] = [
    SmpteFps::Fps24,
    SmpteFps::Fps25,
    SmpteFps::Fps30Drop,
    SmpteFps::Fps30,
];

fn check(audio: &[i16], fps: SmpteFps, sr: u32, start: u32, count: u32, speed: f64) {
    for dir in [1, -1] {
        let mut reader = Reader::default();
        let mut rising = true;
        let mut seen = 0;
        let base = u32::MAX - sr / 5;
        let samples = (audio.len() as f64 / speed) as usize;
        for i in 0..samples {
            let j = (i as f64 * speed) as usize;
            let v = audio[if dir > 0 { j } else { audio.len() - j - 1 }];
            if (rising && v > 520) || (!rising && v < -520) {
                rising = !rising;
                if let Some(hit) = reader.edge(fps, sr, base.wrapping_add(i as u32)) {
                    let clock = (i as f64 * speed / sr as f64) / frame_seconds(fps);
                    let end = clock.round() as u32;
                    assert!(
                        (clock - f64::from(end)).abs() < 0.012,
                        "{fps:?} {sr} {dir} {clock}"
                    );
                    let expected = if dir > 0 {
                        start + end
                    } else {
                        start + count - 1 - end
                    };
                    assert_eq!(hit.position.frame, expected % day(fps));
                    assert_eq!(hit.position.direction, dir);
                    assert!((hit.speed - speed).abs() < 0.007);
                    seen += 1;
                }
            }
        }
        assert!(
            seen >= count - 4,
            "{fps:?} {sr} {dir} {speed} got {seen}/{count}"
        );
    }
}

#[test]
fn signed_pcm_blocks_reverse_varispeed_and_midnight() {
    for fps in STANDARDS {
        let start = day(fps) - 19;
        for sr in [32000, 44100, 48000, 96000, 192000] {
            let len = sample_count(fps, 43, sr) as u32;
            let pcm = stripe(fps, start, sr, 0, len).unwrap();
            assert_eq!(
                &pcm[1810..3233],
                stripe(fps, start, sr, 1810, 1423).unwrap()
            );
            for speed in [0.93, 1., 1.07] {
                check(&pcm, fps, sr, start, 43, speed);
            }
        }
    }
    assert!(stripe(STANDARDS[0], 0, 8000, 0, 4096).is_none());
    assert!(stripe(STANDARDS[0], 0, 48000, 0, u32::MAX).is_none());
    assert_eq!(sample_count(STANDARDS[2], 30_000, 48000), 48_048_000);
}

#[test]
fn wrong_drop_flag_or_corrupted_signal_cannot_lock() {
    let sr = 48_000;
    let pcm = stripe(STANDARDS[2], 17_970, sr, 0, sr).unwrap();
    let mut real = Reader::default();
    let mut wrong = Reader::default();
    let mut first = vec![];
    for (i, s) in pcm.windows(2).enumerate() {
        if (s[0] > 0) != (s[1] > 0) {
            assert!(wrong.edge(STANDARDS[3], sr, i as u32).is_none());
            if (12500..27000).contains(&i) {
                continue;
            }
            if let Some(h) = real.edge(STANDARDS[2], sr, i as u32) {
                let idx = (i as f64 * 30000. / 1001. / sr as f64).round() as u32;
                assert_eq!(h.position.frame, 17_970 + idx);
                first.push(idx);
            }
        }
    }
    assert_eq!(first[0], 2);
    assert_eq!(*first.last().unwrap(), 29);
    assert!(first.iter().all(|&i| i < 8 || i >= 19));
}

#[test]
fn independent_libltc_in_both_directions() {
    let Ok(exe) = std::env::var("SON_LIBLTC") else {
        return;
    };
    for fps in STANDARDS {
        for sr in [44100, 48000, 96000] {
            for fields in [[0u8, 0, 59, 20], [23, 59, 59, 20]] {
                let start = frames(fps, fields).unwrap();
                let count = 64;
                let run = |op: &str| {
                    let mut cmd = Command::new(&exe);
                    cmd.arg(op)
                        .arg((fps as u8).to_string())
                        .arg(sr.to_string())
                        .arg(count.to_string())
                        .args(fields.map(|v| v.to_string()))
                        .stdout(Stdio::piped());
                    cmd
                };
                let encoded = run("write").output().unwrap();
                assert!(encoded.status.success());
                let audio = encoded
                    .stdout
                    .chunks_exact(2)
                    .map(|v| i16::from_ne_bytes([v[0], v[1]]))
                    .collect::<Vec<_>>();
                check(&audio, fps, sr, start, count, 1.);
                let pcm = stripe(fps, start, sr, 0, sample_count(fps, count, sr) as u32).unwrap();
                let mut decoder = run("read").stdin(Stdio::piped()).spawn().unwrap();
                let bytes = pcm.iter().flat_map(|s| s.to_ne_bytes()).collect::<Vec<_>>();
                decoder.stdin.take().unwrap().write_all(&bytes).unwrap();
                let output = decoder.wait_with_output().unwrap();
                assert!(output.status.success());
                let text = String::from_utf8(output.stdout).unwrap();
                assert_eq!(text.lines().count(), count as usize - 1);
                for (idx, line) in text.lines().enumerate() {
                    let [h, m, s, f] = label(fps, start + idx as u32);
                    let drop = u8::from(fps == SmpteFps::Fps30Drop);
                    assert_eq!(line, format!("{h} {m} {s} {f} {drop}"));
                }
            }
        }
    }
}
