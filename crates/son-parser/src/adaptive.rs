//! Adaptive Groove: QUANTIZE values 11-18.
//!
//! Each value names one of eight sets stored in the song's setup block.
//! A set offers up to eight ways to quantize a stretch of a bar (a grid or
//! a groove, a stretch length, a weight, a capture range ...). For every
//! bar the program tries all ways of tiling the bar with those stretches,
//! scores each tiling by how unevenly it would displace the notes, and
//! applies the cheapest. A port of CREATOR.RSC FUN_3c65c; see
//! docs/re/07-adaptive-groove.md, whose simulation of the same steps
//! reproduces 99 % of the adaptively quantized notes in the corpus.

use crate::image::*;
use crate::quantize::{note_off_of, set_quant};

const END: i64 = 0xF_FFFE;
const INF: i64 = 0x7FFF_FFFF;
/// Offset of the eight sets in the setup block, and the size of one.
const SETS: usize = 0x2868;
const SET_LEN: usize = 0x3C;

fn s16(x: i64) -> i64 {
    x as i16 as i64
}

const GROOVE3: [[i64; 3]; 13] = [
    [0x30, 0x60, 0x90],
    [0x34, 0x60, 0x94],
    [0x38, 0x60, 0x98],
    [0x3C, 0x60, 0x9C],
    [0x40, 0x60, 0xA0],
    [0x44, 0x60, 0xA4],
    [0x60, -1, -1],
    [0x68, -1, -1],
    [0x70, -1, -1],
    [0x78, -1, -1],
    [0x80, -1, -1],
    [0x88, -1, -1],
    [0x40, 0x60, 0x80],
];
const GROOVE8: [&[i64]; 4] =
    [&[0x30, 0x40, 0x60, 0x80, 0x90], &[0x26, 0x4D, 0x73, 0x9A], &[0x1B, 0x37, 0x52, 0x6E, 0x89, 0xA5], &[0x15, 0x2B, 0x40, 0x55, 0x6B, 0x80, 0x95, 0xAA]];

struct Sim<'a> {
    ev: &'a mut Vec<Event>,
    s: [i64; SET_LEN],
    hi: bool,
    table: [i64; 12],
    run: i64,
    sum: i64,
    count: i64,
    prevslot: i64,
    best: i64,
    depth: usize,
    cur: [usize; 40],
    bestpath: [usize; 40],
    winstart: i64,
    // groove generator
    g_tab: Vec<i64>,
    g_cycle: i64,
    g_base: i64,
    g_prev: i64,
    g_next: i64,
    g_k: usize,
    /// Walks for the song's 16 user grooves, set up before the track is
    /// borrowed (a track that is its own template sees its positions as
    /// they were at the start).
    user: Vec<Option<crate::quantize::UserWalk>>,
}

impl Sim<'_> {
    fn pos(&self, i: usize) -> i64 {
        self.ev.get(i).map_or(0xF_FFFF, |e| e.position() as i64)
    }
    fn is_on(&self, i: usize) -> bool {
        self.ev.get(i).is_some_and(|e| e.is_note_on())
    }
    /// Next note-on at or after `i` that lies before `limit` (C:3bd22).
    fn next_note(&self, mut i: usize, limit: i64) -> Option<usize> {
        let limit = limit.min(END);
        while limit > self.pos(i) {
            if self.is_on(i) {
                return Some(i);
            }
            i += 1;
        }
        None
    }
    fn dequantize(&mut self, i: usize) {
        let mut d = ((self.ev[i].quant() as i64) << 3) - 0x80;
        let pos = self.ev[i].position() as i64;
        if let Some(j) = note_off_of(self.ev, i) {
            d += self.ev[j].quant() as i64 - 0x10;
            let mut off = self.ev[j].position() as i64 - d;
            if pos - d >= off {
                off = pos - d + 1;
            }
            self.ev[j].set_position(off.clamp(0, END) as u32);
            set_quant(&mut self.ev[j], 0x10);
        }
        self.ev[i].set_position((pos - d).clamp(0, END) as u32);
        set_quant(&mut self.ev[i], 0x10);
    }
    /// Move a note-on to `new`, measured from its original position (C:3bd86).
    fn set_pos(&mut self, i: usize, new: i64) {
        let new = new.clamp(0, END);
        let mut d = ((self.ev[i].quant() as i64) << 3) - 0x80;
        let off = note_off_of(self.ev, i);
        if let Some(j) = off {
            d += self.ev[j].quant() as i64 - 0x10;
        }
        let d = s16(d);
        let pos = self.ev[i].position() as i64;
        let delta = new - (pos - d);
        let f = (0x80 + delta) >> 3;
        self.ev[i].set_position(new as u32);
        set_quant(&mut self.ev[i], (f & 0x1F) as u8);
        if let Some(j) = off {
            set_quant(&mut self.ev[j], ((s16(delta) - s16(f << 3) - 0x70) & 0x1F) as u8);
            let mut op = self.ev[j].position() as i64 + delta - d;
            if new >= op && new < 0xF_FF00 {
                op = new + if self.hi { 0x2F } else { 0x17 };
            }
            self.ev[j].set_position(op.clamp(0, END) as u32);
        }
    }
    fn smooth(&mut self, disp: i64) {
        self.run = (s16(self.run + disp) / 3).clamp(-20, 20);
    }
    fn occupied_after(&self, mut i: usize, target: i64, half: i64) -> bool {
        let lo = target - half;
        loop {
            i += 1;
            let p = self.pos(i);
            if lo > p {
                continue;
            }
            if self.is_on(i) || p >= 0xF_FFF0 {
                return p <= lo + half + half;
            }
        }
    }
    fn occupied_before(&self, mut i: usize, target: i64, half: i64) -> bool {
        let hi = target + half;
        loop {
            if i == 0 {
                return false;
            }
            i -= 1;
            let p = self.pos(i);
            if hi < p || !self.is_on(i) {
                continue;
            }
            return p >= hi - s16(half + half);
        }
    }
    /// Try (or apply) a plain grid on the notes up to `limit` (C:3c084).
    fn grid_seg(&mut self, write: bool, start: usize, limit: i64, grid: i64, segstart: i64, rng: i64) -> usize {
        self.sum = 0;
        self.count = 0;
        let mut last = 0;
        let big = if matches!(grid, 8 | 16 | 32) { s16(3 * grid) } else { s16(2 * grid) };
        let half = grid >> 1;
        let mut prevd = self.run;
        let (mut i, mut ret) = (start, start);
        while let Some(n) = self.next_note(i, limit) {
            if self.count == 0 {
                self.count = 1;
            }
            let pos = self.pos(n);
            // A note close to a coarser grid line is pulled onto it, unless
            // another note already sits there.
            let t = (grid + pos + self.run - 1) / big * big;
            let d = t - pos;
            if d > 0 && d < rng && !self.occupied_after(n, t, half) {
                self.run = s16(d);
            }
            if d < 0 && -d < rng && !self.occupied_before(n, t, half) {
                self.run = s16(d);
            }
            let new = (half + pos + self.run - 1) / grid * grid;
            if new != last {
                last = new;
                if new != segstart && new != limit {
                    self.count += 1;
                }
            }
            if write {
                self.set_pos(n, new);
            }
            let disp = s16(new - pos);
            let e = s16(disp - prevd);
            self.smooth(disp);
            // 16-bit product, sign-extended (muls.w; ext.l).
            self.sum += s16(e.abs() * e.abs());
            prevd = disp;
            i = n + 1;
            ret = i;
        }
        ret
    }
    fn groove_init(&mut self, n: i64) {
        let m = if self.hi { 2 } else { 1 };
        self.g_base = 0;
        self.g_prev = 0;
        self.g_next = 0;
        self.g_k = 0;
        self.g_cycle = 0xC0 * m;
        let mut tab = vec![0];
        match n {
            18 => {
                self.g_cycle = 0x60 * m;
                tab.extend(0x30 * m..=0x40 * m);
            }
            1..=13 => tab.extend(GROOVE3[n as usize - 1].iter().filter(|&&x| x >= 0).map(|x| x * m)),
            _ => tab.extend(GROOVE8[(n as usize - 14).min(3)].iter().map(|x| x * m)),
        }
        tab.push(-1);
        self.g_tab = tab;
    }
    fn groove_adv(&mut self, p: i64) {
        if p > self.g_base + 0x2100 {
            self.g_base = p - p % self.g_cycle - 0x1E00;
            self.g_k = 1;
            self.g_prev = self.g_tab[0] + self.g_base;
            self.g_next = self.g_tab[1].max(0) + self.g_base;
        }
        while p > self.g_next {
            self.g_k += 1;
            self.g_prev = self.g_next;
            let mut v = self.g_tab[self.g_k];
            if v < 0 {
                self.g_k = 0;
                self.g_base += self.g_cycle;
                v = self.g_tab[0];
            }
            self.g_next = v + self.g_base;
        }
    }
    /// Try (or apply) a built-in groove on the notes up to `limit` (C:3bed6).
    fn groove_seg(&mut self, write: bool, start: usize, limit: i64, g: i64) -> usize {
        self.sum = 0;
        self.count = 0;
        let (mut i, mut ret) = (start, start);
        if g > 0 {
            return self.user_groove_seg(write, start, limit, g as usize);
        }
        self.groove_init(-g);
        let mut last = 0;
        let mut prevd = self.run;
        while let Some(n) = self.next_note(i, limit) {
            let pos = self.pos(n);
            if pos > self.g_next {
                self.groove_adv(pos);
            }
            let (dp, dn) = ((pos - self.g_prev).abs(), (self.g_next - pos).abs());
            let tgt = if dn > dp { (dp <= 0x60).then_some(self.g_prev) } else { (dn <= 0x60).then_some(self.g_next) };
            if let Some(tgt) = tgt {
                if write {
                    self.set_pos(n, tgt);
                }
                if tgt != last {
                    last = tgt;
                    self.count += 1;
                }
                let disp = s16(tgt - pos);
                let e = s16(disp - prevd);
                self.smooth(disp);
                // 16-bit product, sign-extended (muls.w; ext.l).
            self.sum += s16(e.abs() * e.abs());
                prevd = disp;
            }
            i = n + 1;
            ret = i;
        }
        ret
    }
    /// A user groove as candidate (section 9.4): the template walk is
    /// restarted for every call, the song's RANGE applies (not doubled, no
    /// strength), and nothing is carried into the comparison.
    fn user_groove_seg(&mut self, write: bool, start: usize, limit: i64, g: usize) -> usize {
        let Some(mut w) = self.user.get(g.wrapping_sub(1)).cloned().flatten() else {
            // Groove numbers above 16 read neighbouring song bytes; treat
            // them as no grid.
            return self.consume(start, limit);
        };
        let mut last = 0;
        let mut prevd = self.run;
        let (mut i, mut ret) = (start, start);
        while let Some(n) = self.next_note(i, limit) {
            let pos = self.pos(n);
            if pos > w.next {
                w.advance(pos);
            }
            let (dp, dn) = ((pos - w.prev).abs(), (w.next - pos).abs());
            let tgt = if dn > dp { (dp <= w.range).then_some(w.prev) } else { (dn <= w.range).then_some(w.next) };
            if let Some(tgt) = tgt {
                if write {
                    self.set_pos(n, tgt);
                }
                if tgt != last {
                    last = tgt;
                    self.count += 1;
                }
                let disp = s16(tgt - pos);
                let e = s16(disp - prevd);
                self.smooth(disp);
                self.sum += s16(e.abs() * e.abs());
                prevd = disp;
            }
            i = n + 1;
            ret = i;
        }
        ret
    }

    fn consume(&mut self, start: usize, limit: i64) -> usize {
        let (mut i, mut ret) = (start, start);
        while let Some(n) = self.next_note(i, limit) {
            i = n + 1;
            ret = i;
        }
        ret
    }

    fn seg(&mut self, write: bool, i: usize, limit: i64, cand: i64, segstart: i64, rng: i64) -> usize {
        if cand > 10 {
            self.groove_seg(write, i, limit, cand - 10)
        } else if cand < 0 {
            self.groove_seg(write, i, limit, cand)
        } else {
            self.grid_seg(write, i, limit, s16(self.table[cand as usize]), segstart, rng)
        }
    }
    fn range_of(&self, j: usize) -> i64 {
        let r = self.s[0x20 + j];
        if self.hi {
            s16(r + r)
        } else {
            r
        }
    }
    /// Try every tiling of the rest of the bar (C:3c252).
    fn search(&mut self, cost: i64, i: usize, cur: i64, end: i64, prevslot: i64) {
        let rem = end - cur;
        if rem <= 0 {
            self.cur[self.depth + 1] = 99;
            if cost < self.best {
                self.best = cost;
                for k in 0..=self.depth + 1 {
                    self.bestpath[k] = self.cur[k];
                }
            }
            return;
        }
        self.depth += 1;
        if self.depth >= 16 {
            self.depth -= 1;
            return;
        }
        for j in 0..8 {
            let cand = self.s[j];
            if !(0..=4).contains(&self.s[8 + j]) {
                self.s[8 + j] = 4;
            }
            let len = s16(self.table[self.s[8 + j] as usize]);
            if cand == 10 || !(-18..=28).contains(&cand) || (cur - self.winstart) % len != 0 || len > rem {
                continue;
            }
            let save = self.run;
            self.cur[self.depth] = j;
            let rng = self.range_of(j);
            let next = self.seg(false, i, cur + len, cand, cur, rng);
            let c = if self.count != 0 {
                if !(0..=12).contains(&self.s[0x10 + j]) {
                    self.s[0x10 + j] = 5;
                }
                let w = 13 - self.s[0x10 + j];
                let mut c = self.sum * w + w;
                if j as i64 == prevslot {
                    c -= self.s[0x30] * 20;
                }
                if self.count < self.s[0x18 + j] {
                    c += 10000;
                }
                c
            } else {
                0
            };
            let np = if self.count > 1 { j as i64 } else { self.prevslot };
            self.search(cost + c, next, cur + len, end, np);
            self.run = save;
        }
        self.depth -= 1;
    }
    /// Apply the chosen tiling (C:3c428).
    fn apply(&mut self, mut i: usize, mut seg: i64) -> usize {
        for n in 1..16 {
            let j = self.bestpath[n];
            if j >= 8 {
                break;
            }
            let cand = self.s[j];
            let mut q = self.s[0x28 + j];
            if q == 10 || !(-18..=28).contains(&q) {
                q = cand;
            }
            let rng = self.range_of(j);
            let len = s16(self.table[self.s[8 + j] as usize]);
            if self.s[0x31] != 0 && q != cand {
                self.seg(true, i, len + seg, cand, seg, rng);
            }
            i = self.seg(true, i, len + seg, q, seg, rng);
            if self.count > 1 {
                self.prevslot = j as i64;
            }
            seg += len;
        }
        i
    }
    fn go(&mut self) {
        let mut i = 0;
        while let Some(n) = self.next_note(i, END) {
            self.dequantize(n);
            i = n + 1;
        }
        self.prevslot = -1;
        self.run = 0;
        let mut bar_end = 0xC0;
        let mut a = 0;
        while let Some(n) = self.next_note(a, END) {
            a = n;
            let first = a;
            while self.pos(a) >= bar_end {
                bar_end += 0xC0;
            }
            let mut retried = false;
            loop {
                self.best = INF;
                self.depth = 0;
                self.winstart = bar_end - 0xC0;
                self.bestpath = [99; 40];
                self.search(0, a, self.winstart, bar_end, self.prevslot);
                a = self.apply(a, self.winstart);
                if bar_end > END {
                    return;
                }
                if a != first {
                    break;
                }
                if retried {
                    return;
                }
                retried = true;
                bar_end += 0xC0;
            }
        }
    }
}

/// Structured view of one 60-byte (`0x3C`) Adaptive Groove set in `Slot 7 +0x2868`
/// (`C:0x3ba62`, `docs/re/07-adaptive-groove.md` §1.1).
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "wasm", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "wasm", serde(rename_all = "camelCase"))]
pub struct AdaptiveGrooveSet {
    pub cand: [i8; 8],
    pub len: [i8; 8],
    pub weight: [i8; 8],
    pub min_hits: [i8; 8],
    pub range: [i8; 8],
    pub out_quant: [i8; 8],
    pub bonus: i8,
    pub flag: i8,
    pub name: String,
    pub tail_byte: u8,
}

/// Read Adaptive Groove set `set` (`0..=7`) from `Slot 7 +0x2868`.
pub fn read_adaptive_groove_set(img: &SonImage, set: usize) -> Option<AdaptiveGrooveSet> {
    let raw = adaptive_set(img, set)?;
    let u = |i: usize| raw[i] as u8;
    let mut cand = [0i8; 8];
    let mut len = [0i8; 8];
    let mut weight = [0i8; 8];
    let mut min_hits = [0i8; 8];
    let mut range = [0i8; 8];
    let mut out_quant = [0i8; 8];
    for j in 0..8 {
        cand[j] = raw[j];
        len[j] = raw[8 + j];
        weight[j] = raw[0x10 + j];
        min_hits[j] = raw[0x18 + j];
        range[j] = raw[0x20 + j];
        out_quant[j] = raw[0x28 + j];
    }
    let name_bytes: Vec<u8> = (0x32..0x3A).map(u).collect();
    let end = name_bytes.iter().position(|&b| b == 0).unwrap_or(name_bytes.len());
    let name = crate::options::decode_ext_7bit_str(&name_bytes[..end]).trim_end().to_string();
    Some(AdaptiveGrooveSet {
        cand,
        len,
        weight,
        min_hits,
        range,
        out_quant,
        bonus: raw[0x30],
        flag: raw[0x31],
        name,
        tail_byte: u(0x3B),
    })
}

/// Write Adaptive Groove set `set` (`0..=7`) into `Slot 7 +0x2868` losslessly.
pub fn write_adaptive_groove_set(img: &mut SonImage, set: usize, cfg: &AdaptiveGrooveSet) -> bool {
    if set >= 8 {
        return false;
    }
    let Some(i) = img.blocks.iter().position(|b| b.slot == SLOT_SETUP) else {
        return false;
    };
    let BlockData::Raw(raw) = &mut img.blocks[i].data else {
        return false;
    };
    let at = SETS + SET_LEN * set;
    if raw.len() < at + SET_LEN {
        return false;
    }
    for j in 0..8 {
        raw[at + j] = cfg.cand[j] as u8;
        raw[at + 8 + j] = cfg.len[j] as u8;
        raw[at + 0x10 + j] = cfg.weight[j] as u8;
        raw[at + 0x18 + j] = cfg.min_hits[j] as u8;
        raw[at + 0x20 + j] = cfg.range[j] as u8;
        raw[at + 0x28 + j] = cfg.out_quant[j] as u8;
    }
    raw[at + 0x30] = cfg.bonus as u8;
    raw[at + 0x31] = cfg.flag as u8;
    crate::options::encode_atari_st(&cfg.name, &mut raw[at + 0x32..at + 0x3A], b' ');
    raw[at + 0x3A] = 0;
    raw[at + 0x3B] = cfg.tail_byte;
    true
}

/// The song's Adaptive Groove set `set` (0-7), if its setup block has them.
pub fn adaptive_set(img: &SonImage, set: usize) -> Option<[i8; SET_LEN]> {
    let i = img.blocks.iter().position(|b| b.slot == SLOT_SETUP)?;
    let BlockData::Raw(raw) = &img.blocks[i].data else { return None };
    let at = SETS + SET_LEN * set;
    let bytes = (set < 8).then(|| raw.get(at..at + SET_LEN)).flatten()?;
    let mut out = [0i8; SET_LEN];
    for (o, b) in out.iter_mut().zip(bytes) {
        *o = *b as i8;
    }
    Some(out)
}

/// Quantize a track with Adaptive Groove set `index - 11` (QUANTIZE values
/// 11-18). False when the song has no such set.
pub fn adaptive_quantize_track(img: &mut SonImage, slot: u16, index: u8) -> bool {
    if !(11..=18).contains(&index) || img.track(slot).is_none() {
        return false;
    }
    let Some(set) = adaptive_set(img, index as usize - 11) else { return false };
    let hi = img.ticks_per_quarter() == 384;
    let m = if hi { 2 } else { 1 };
    let mut table = [1i64; 12];
    for (t, v) in table.iter_mut().zip([192, 128, 96, 64, 48, 32, 24, 16, 12, 8]) {
        *t = v * m;
    }
    let user: Vec<Option<crate::quantize::UserWalk>> = (0..16).map(|i| Some(crate::quantize::UserWalk::new(img, i))).collect();
    let t = img.track_mut(slot).unwrap();
    t.header[8] = 0;
    t.header[4] = index;
    let mut s = [0i64; SET_LEN];
    for (o, b) in s.iter_mut().zip(set) {
        *o = b as i64;
    }
    let mut sim = Sim {
        ev: &mut t.events,
        s,
        hi,
        table,
        run: 0,
        sum: 0,
        count: 0,
        prevslot: -1,
        best: INF,
        depth: 0,
        cur: [0; 40],
        bestpath: [99; 40],
        winstart: 0,
        g_tab: Vec::new(),
        g_cycle: 0xC0,
        g_base: 0,
        g_prev: 0,
        g_next: 0,
        g_k: 0,
        user,
    };
    sim.go();
    crate::quantize::resort(t);
    true
}
