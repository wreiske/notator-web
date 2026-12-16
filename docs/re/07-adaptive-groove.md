# 07 - Adaptive Groove quantize (QUANTIZE 11..18), Notator SL 3.21

Completes section 2.8 of `06-quantize-groove.md`. Sources: `st/ghidra_proj/dump/CREATOR.RSC.asm.txt`
(`C:`), `NOTATOR.PRG.asm.txt` (`N:`), corpus simulation (section 7).

Tags: **CONFIRMED** = instruction-level read of the listing; **CONFIRMED+corpus** = additionally
the corpus result gets worse when this detail is changed (ablation table in 7.4);
**INFERRED** = partial code or not exercised by any corpus track.

Everything in sections 2..5 was read from the Ghidra listing, which is fully disassembled for
`C:3bd22..C:3c818`. One routine had to be decoded by hand from undisassembled bytes:
`trap 8 fn 0x1D` at N:15292..N:152f6 (section 2.2).

Conventions: `tdiv(a,b)` = `FUN_42828`, signed 32-bit divide truncating toward zero;
`tmod(a,b)` = `FUN_4289c`, remainder with the sign of the dividend; `i16(x)` = low 16 bits
sign-extended; "record" = 6-byte event record (`03-tracks-events.md` 2.1); positions are the
20-bit absolute tick positions (origin 0x1E00).

---

## 1. Data

### 1.1 The set (0x3C bytes, signed bytes) - CONFIRMED

`S = FUN_3ba62(set)` = `&slot7.header[0x2C] + 0x283C + 0x3C*set`, file offset
`ptr[7] + 0x2868 + 0x3C*set`, `set = header[+4] - 11` (0..7).

| off | name | use |
|---|---|---|
| `S[0+j]` | `cand[j]` | trial quantize of slot j: 0..9 = index into TABLE (grid); 10 = slot unused; < 0 = built-in groove (-1..-18); > 10 = user groove `cand-10` |
| `S[8+j]` | `len[j]` | segment length index 0..4 into TABLE. Out of range: alert "Segment corrected", **4 is written back into the set** (C:3c2de..C:3c2fa) |
| `S[0x10+j]` | `w[j]` | weight 0..12. Out of range: **5 is written back** (C:3c382..C:3c394; only reached when the segment contains a counted note) |
| `S[0x18+j]` | `min[j]` | minimum hit count |
| `S[0x20+j]` | `rng[j]` | capture range in ticks; doubled (16-bit `add.w`) in 1/1536 songs |
| `S[0x28+j]` | `q[j]` | quantize written when the slot wins; 10 = use `cand[j]` |
| `S[0x30]` | `bonus` | same-slot bonus, cost `- 20*bonus` |
| `S[0x31]` | `flag` | when != 0 and `q != cand`: write `cand` first, then `q` |

Factory contents (template C:47228 + patches C:3bacc..C:3bbe6; decoded here, CONFIRMED):
template = cand `10,3,4,5,6,10,10,10`, len `0,0,2,2,2,2,2,2`, w `7,7,7,5,4,5,5,5`,
min `1,3,1,3,4,1,1,1`, rng `0,0,0,40,40,40,0,0`, q `10 x 8`, bonus 3, flag 1.

| set | name | differences from the template |
|---|---|---|
| 1 | "1624" | cand[1]=10, cand[4]=10 |
| 2 | "16C+24" | cand[1]=10, cand[4]=10, q[2]=-3 |
| 3 | "1632" | cand[1]=10, cand[3]=10 |
| 4 | "All " | - |
| 5 | "Johannes" | q[2]=-18, len[4..6]=4, cand[5]=7, cand[6]=4, min[5]=3, w[5]=w[6]=0, flag=0 |
| 6 | "1216" | cand[3]=10, cand[4]=10 |
| 7 | "1224" | cand[0]=2, cand[2]=10, cand[4]=10, cand[5]=3, q[0]=3, rng[3]=0, w[5]=0 |
| 8 | "AG 8" | - |

### 1.2 TABLE (word table C:43690) - CONFIRMED (06, 2.2)

1/768 song: `192,128,96,64,48,32,24,16,12,8,1`. 1/1536 song (song byte 0x32F bit 0, engine
word `*(C:4b248) != 0`): entries 0..9 doubled, entry 10 stays 1. Used both for the grids
(`cand`, `q`) and for the segment lengths (`len`). **Not rescaled in 1/1536:** the window
length 0xC0, the literal test `grid in {8,16,32}` (3.2), the clamp +-20 of `run`, the
built-in groove range 0x60. Consequence in 1/1536: a window is an eighth note; `len` 0 and 1
(384, 256) never fit; `len` 2 fills the whole window, `len` 4 half of it.

### 1.3 State - CONFIRMED

| global | name here | width | life time |
|---|---|---|---|
| C:4bfca | `run` | int16 | running displacement; 0 at entry; carried across segments **and windows** for the whole call |
| C:4bf90 | `prevslot` | int16 | slot of the last applied segment that had `count > 1`; -1 at entry; carried across windows |
| C:4bfc2 | `sum` | int32 | per trial segment: sum of squares |
| C:4bfc6 | `count` | int32 | per trial segment: hit count |
| C:4bf92 | `winstart` | int32 | start of the current window |
| C:4bf96 | `best` | int32 | best cost of the current window (0x7FFFFFFF at window start) |
| C:4bf9e | `depth` | int16 | recursion depth, 0 at window start |
| C:4bfa0.. | `cur[0..]` | bytes | current path, 1-based: `cur[depth] = j` |
| C:4bfb1.. | `bestpath[0..]` | bytes | best path, 1-based, terminated by 99. **Never cleared** (not per window, not per call; BSS zero at program start) |
| C:4bd06.. | groove generator | | re-initialised for every groove trial segment (4.1) |
| C:4bcc0 / C:4bcc2 | `qmode` / `fix_mode` | | set to 1 / 2 (C:3c6a6, C:3c6ae); only `qmode` matters (de-quantize) |
| C:4baf2 | `track` | ptr | first record of the track (`&header[0x2C]`), set by the prologue `FUN_31608` (C:316fc..C:31752) |

---

## 2. Primitives

### 2.1 `next_note(p, limit)` = `FUN_3bd22` - CONFIRMED

```
next_note(p, limit):                         ; p = record pointer
    if limit > 0xFFFFE: limit = 0xFFFFE      ; C:3bd22
    loop:
        pos = (int32)(long(p) & 0x800FFFFF)  ; extension records are negative
        if not (limit > pos): return NULL    ; C:3bd56  signed compare, stops at the FIRST
                                             ; record of any type with pos >= limit
        if (word(p) & 0x80F0) == 0x0090 and (byte(p+4) >> 1) > 0: return p   ; note-on
        p += 6
```

The scan relies on stored order: it stops at the first lead record (note-off, controller,
terminator ...) whose position is `>= limit`, even if note-ons with smaller positions follow.
The track is **not sorted** between the de-quantize pass and the end of the call, so the
record order is the order left by whatever was stored before (positions are the de-quantized
ones). CONFIRMED+corpus (7.2: the results depend on this order).

### 2.2 `find_off` = trap 8 fn 0x1D (N:15292, hand-decoded) - CONFIRMED

Bytes N:15292..N:152f6 are not disassembled in the dump. Decoded by hand:
`movea.l (1a1ba),A0; tst.b (FA0000); move.w (19fda),D3; and.w #0xF,D3; move.w D3,D4;
or.w #0x90,D3; or.w #0x80,D4; moveq #1,D5;` loop: `bsr 17ca4` (next lead) `; bsr 18dd8;
bcc notfound; bsr 18d9a; cmp.b (19fdd),D1; bne loop; cmp.b D0,D3; beq on; cmp.b D0,D4;
beq off; bra loop; on: cmp.b #0,D2; beq off; addq.w #1,D5; bra loop; off: subq.w #1,D5;
bne loop; move.l A0,(1a1ba); bsr 18eec; move.l (1a1b6),D0; rts; notfound: clr.l D0; rts`.

```
find_off(on):  n = 1
    for each following lead record r (stop at terminator -> not found):
        if r.key != on.key or r.channel != on.channel: continue
        if r.status == 9 and r.vel != 0: n += 1; continue
        if r.status == 9 (vel 0) or r.status == 8:
            n -= 1; if n == 0: return r
```

(Same logic as the disassembled sibling N:15212.)

### 2.3 `dequantize_all` = `FUN_3be84` -> `FUN_3bd5e` -> `FUN_31100` - CONFIRMED

```
p = track
while (p = next_note(p, 0xFFFFE)) != NULL:
    dequantize(p)          ; 06 section 2.5 with qmode = 1; f := 0x10, note-off moved back too
    p += 6
```

### 2.4 `set_pos(p, new)` = `FUN_3bd86` - CONFIRMED

Same encoding as `FUN_311be` (06, 2.4) but it first recovers the original position from the
`f` fields, so it may be called twice on the same note (double apply, 5), and it has its own
minimum-length rule.

```
set_pos(p, new):
    d = i16((p.f << 3) - 0x80)
    off = (p is a note-on) ? find_off(p) : NULL
    if off: d = i16(d + off.f - 0x10)
    orig  = p.pos - d                         ; 32-bit
    delta = new - orig                        ; 32-bit
    p.pos = new
    f     = (0x80 + delta) >> 3               ; arithmetic, 32-bit; low 5 bits stored
    p.f   = f
    if off:
        off.f   = i16(delta) - i16(f << 3) - 0x70         ; low 5 bits = 16 + (delta mod 8)
        off.pos = off.pos + (delta - d)                   ; note length preserved
        if new >= off.pos and new < 0xFFF00:              ; C:3be52..C:3be5c
            off.pos = new + (hires ? 0x2F : 0x17)         ; C:3be5e..C:3be74
```

### 2.5 `smooth(disp)` = `FUN_3bea8` - CONFIRMED+corpus

```
smooth(disp):                                 ; disp int16
    run = (int16) tdiv( (int32) i16(run + disp), 3 )     ; add.w, ext.l, divs.w #3
    if run >  20: run =  20                   ; words C:47372 = 0x0014
    if run < -20: run = -20                   ;       C:47374 = 0xFFEC
```

---

## 3. Grid candidate: `grid_seg` = `FUN_3c084`

Arguments: `write` (0 = trial, 1 = apply), `p` (record pointer), `limit` (segment end),
`grid` (int16, TABLE value), `segstart` (int32), `rng` (int16).

```
grid_seg(write, p, limit, grid, segstart, rng):
    sum = 0 ; count = 0 ; last = 0                               ; C:3c09e..C:3c0a8
    if p == NULL: return NULL
    if grid == 8 or grid == 16 or grid == 32: big = i16(3*grid)  ; C:3c0b6..C:3c0cc
    else:                                     big = i16(2*grid)  ; C:3c0d0
    half  = grid >> 1                                            ; asr.w
    prevd = run                                                  ; C:3c0da
    ret   = p
    while (p = next_note(p, limit)) != NULL:                     ; C:3c1d6
        if count == 0: count = 1                                 ; C:3c0e4
        pos = long(p) & 0xFFFFF
        ; --- 3.1 capture toward the coarse grid
        t = tdiv(grid + pos + run - 1, big) * big                ; C:3c0fa..C:3c11c (32-bit)
        d = t - pos                                              ; 32-bit
        if d > 0 and d < rng:                                    ; C:3c122..C:3c12e
            if occupied_after(p, t, half) == 0: run = i16(d)     ; C:3c130..C:3c13e
        if d < 0 and -d < rng:                                   ; C:3c140..C:3c150
            if occupied_before(p, t, half) == 0: run = i16(d)    ; C:3c152..C:3c160
        ; --- 3.2 rounding
        new = tdiv(half + pos + run - 1, grid) * grid            ; C:3c162..C:3c184
        if new != last:                                          ; C:3c186
            last = new
            if new != segstart and new != limit: count += 1      ; C:3c190..C:3c19c
        if write: set_pos(p, new)                                ; C:3c1a0
        disp = i16(new - pos)                                    ; C:3c1ae
        e    = i16(disp - prevd)                                 ; C:3c1b2
        smooth(disp)                                             ; C:3c1ba
        sum += |e| * |e|                                         ; neg.w, muls.w  C:3c1be..C:3c1ca
        prevd = disp                                             ; C:3c1ce
        p += 6 ; ret = p
    return ret            ; record after the last note handled, or the input pointer
```

All CONFIRMED; rounding `-1`, `run` in the rounding, the capture, both occupancy tests and
the `3*grid` rule are CONFIRMED+corpus.

Notes:

* Rounding is `floor((pos + run + grid/2 - 1) / grid) * grid`: a note exactly half way goes
  to the **earlier** line (the plain quantize of 06 2.3 sends it to the later one).
* `run` plays the role of the Musical-Quantize carry: it is added to the position before
  rounding and is a smoothed displacement (`(run + disp) / 3`, clamp +-20).
* `big` is the next coarser grid: `2*grid`, or `3*grid` for the literal tick values 8, 16,
  32 = the triplet grids 1/96, 1/48, 1/24 of a 1/768 song (TABLE indices 9, 7, 5). The
  test is on the tick value and is not rescaled: in a 1/1536 song the doubled TABLE gives
  16 for index 9 and 32 for index 7 (still `3*grid`), but index 5 (1/24, 64 ticks) is
  treated like a binary grid (`big = 128`). With `rng > 0`, a note within `rng` ticks (strictly, and not
  exactly on it) of a coarse line that is not already "occupied" by a neighbour note gets
  `run = d`, which makes the rounding of 3.2 land exactly on the coarse line and feeds the
  full displacement into the following notes.
* `count` = 1 for the first note, +1 whenever the target changes to a value that is neither
  the segment start nor the segment end. A segment whose notes all go to its start has
  `count == 1`. `last` starts at 0, not at "none".
* Cost term: squared difference between consecutive displacements (the first note is
  compared with the incoming `run`), 16-bit operands, 32-bit accumulation.

### 3.1 Occupancy tests

```
occupied_after(p, t, half):          ; FUN_3bfdc - CONFIRMED+corpus
    lo = t - half                                         ; 32-bit, half sign-extended
    loop:
        p += 6
        x = (int32)(long(p) & 0x800FFFFF)
        if lo > x: continue                               ; also skips extension records
        if (word(p) & 0x80F0) == 0x90 and (byte(p+4) & 0xFE) != 0: break     ; note-on
        if x < 0xFFFF0: continue                          ; anything else: keep scanning
        break                                             ; terminator
    return (x <= lo + half + half) ? 1 : 0                ; note in [t-half, t+half]

occupied_before(p, t, half):         ; FUN_3c030 - CONFIRMED+corpus
    hi = t + half
    loop:
        p -= 6
        if p < track: return 0                            ; C:3c03a (unsigned)
        x = (int32)(long(p) & 0x800FFFFF)
        if x < 0: continue                                ; extension record
        if hi < x: continue
        if not note-on (as above): continue
        break
    return (x >= hi - (int32) i16(half + half)) ? 1 : 0   ; note in [t-half.., t+half]
```

Both walk the records in stored order (forward: first note-on with `pos >= t - half`;
backward: first note-on with `pos <= t + half`), with the positions as they are at that
moment (already-applied notes of earlier segments are at their quantized positions).

---

## 4. Groove candidate: `groove_seg` = `FUN_3bed6`

Used when `cand`/`q` is negative (built-in groove) or > 10 (user groove number `value - 10`),
dispatch in `FUN_3c1f4` (C:3c208..C:3c22a). `segstart` and `rng` are passed on the stack but
**not read**; the range is the generator's own (`0x60` for built-in grooves, song byte
`0x350+i` for user grooves).

```
groove_seg(write, p, limit, g):
    groove_init(g)                                   ; FUN_31c6c, C:3bee8 - every call
    last = 0 ; count = 0 ; sum = 0                   ; C:3beee..C:3bef6
    if p == NULL: return NULL
    prevd = run ; ret = p
    while (p = next_note(p, limit)) != NULL:
        pos = long(p) & 0xFFFFF
        if pos > g.next:                             ; C:3bf1c
            if g.n != 0: advance_builtin(pos)        ; FUN_32118
            else:        advance_user(pos)           ; FUN_321b4 (06, 3.2)
        dp = |pos - g.prev| ; dn = |g.next - pos|
        if dn > dp:   if dp > g.range: goto skip     ; C:3bf5a..C:3bf68  (in range: <=)
                      target = g.prev
        else:         if dn > g.range: goto skip     ; tie -> next
                      target = g.next
        if write: set_pos(p, target)                 ; C:3bf84
        if target != last: last = target ; count += 1          ; C:3bf92 (no boundary rule)
        disp = i16(target - pos) ; e = i16(disp - prevd)
        smooth(disp) ; sum += |e|*|e| ; prevd = disp
      skip:
        p += 6 ; ret = p                             ; out-of-range notes are consumed
    return ret
```

Differences from the track GROOVE loop of 06 3.3: no carry is added to `pos`, the range test
is `<=` instead of `<`, no strength, `count` starts at 0 (a segment in which no note is in
range costs 0, see 5), and the note-length rule is the one of `set_pos`.
CONFIRMED; the built-in "Free" groove (-18) in a 1/1536 song is CONFIRMED+corpus, every other
groove number and all user grooves are code-only (INFERRED for user grooves: `FUN_31c6c`
selects the template track through the current-event globals and was not traced for side
effects on `track`).

### 4.1 Built-in generator - CONFIRMED (stateful; CONFIRMED+corpus for the statefulness)

```
groove_init(g < 0):  n = -g ; m = hires ? 2 : 1
    g.n = n ; g.range = 0x60 ; g.base = 0 ; g.prev = 0 ; g.next = 0 ; g.k = 0
    g.cycle = 0xC0 * m
    n <= 13 : tab = [0, m*a, m*b, m*c, -1]         (rows of C:462c0; a row entry 0xFFFF
                                                    stays negative and terminates)
    n 14..17: tab = [0, m*x0 .. m*x7, -1]          (rows of C:4630e)
    n == 18 : g.cycle = 0x60*m ; tab = [0, 0x30*m, 0x30*m+1, ..., 0x40*m, -1]

advance_builtin(p):                                 ; FUN_32118
    if p > g.base + 0x2100:
        g.base = p - tmod(p, g.cycle) - 0x1E00 ; g.k = 1
        g.prev = tab[0] + g.base ; g.next = tab[1] + g.base
    while p > g.next:
        g.k += 1 ; g.prev = g.next ; v = tab[g.k]
        if v < 0: g.k = 0 ; g.base += g.cycle ; v = tab[0]
        g.next = v + g.base
```

After an advance `g.next` is the smallest grid point `>= p` and `g.prev` the grid point
before it. The generator is **only advanced when `pos > g.next`**: a note that comes later in
record order but has a smaller position is compared with the stale pair. Example
(`ALEXA'S.SON` slot 58, "Free" zone where every tick is a grid point): records in the order
7989, 7986, 7985 -> the first leaves `prev = 7988, next = 7989`, the other two go to 7988
(stored: 7989, 7988, 7988).

---

## 5. Tiling search, apply and entry

### 5.1 `seg(write, p, limit, v, segstart, rng)` = `FUN_3c1f4` - CONFIRMED

```
if v > 10:  return groove_seg(write, p, limit, v - 10)
if v < 0:   return groove_seg(write, p, limit, v)
return grid_seg(write, p, limit, TABLE[v], segstart, rng)        ; v = 0..10 (10 -> grid 1)
```

### 5.2 `search(cost, p, cur_pos, end, prev)` = `FUN_3c252` - CONFIRMED

`prev` is a 16-bit stack argument. Depth-first over slots j = 0..7 in ascending order.

```
search(cost, p, cur_pos, end, prev):
    rem = end - cur_pos
    if rem <= 0:                                                  ; C:3c274  tiling complete
        cur[depth + 1] = 99
        if cost >= best: return                                   ; C:3c284  strict <
        best = cost
        for k = depth + 1 down to 0: bestpath[k] = cur[k]         ; C:3c290..C:3c2a2
        return
    depth += 1
    if depth >= 16: alert "QUA too deep!" ; depth -= 1 ; return   ; C:3c2ac..C:3c2c2
    for j = 0 .. 7:
        cand = S[j] ; li = S[8+j]
        if li > 4 or li < 0: alert "Segment corrected" ; li = 4 ; S[8+j] = 4
        L = (int32)(int16) TABLE[li]
        if cand == 10: continue                                   ; C:3c312
        if tmod(cur_pos - winstart, L) != 0: continue             ; C:3c31c..C:3c32c
        if L > rem: continue                                      ; C:3c330
        saved = run                                               ; C:3c336
        cur[depth] = j
        rng = S[0x20+j] ; if hires: rng = i16(rng + rng)
        nxt = seg(0, p, cur_pos + L, cand, cur_pos, rng)          ; trial, nothing written
        if count != 0:                                            ; C:3c374
            w = S[0x10+j] ; if w < 0 or w > 12: w = 5 ; S[0x10+j] = 5
            c = sum * (13 - w) + (13 - w)                         ; 32-bit, C:3c396..C:3c3ae
            if j == prev: c -= 20 * S[0x30]                       ; muls.w #0x14  C:3c3b0..C:3c3c4
            if count < S[0x18+j]: c += 10000                      ; C:3c3c6..C:3c3de
        else:
            c = 0                                                 ; C:3c3e0
        nprev = (count > 1) ? j : prevslot                        ; C:3c3e2..C:3c3ee: the
                                              ; GLOBAL prevslot, not the argument `prev`
        search(cost + c, nxt, cur_pos + L, end, nprev)
        run = saved                                               ; C:3c40a
    depth -= 1
```

Points to note:

* **Tie-breaking:** a complete tiling replaces the best one only when its cost is strictly
  smaller, and tilings are enumerated in lexicographic order of slot indices (slot 0 first
  at every depth). The first enumerated minimum wins. CONFIRMED (code); the corpus totals
  do not change when the last minimum is taken instead (7.4).
* A segment without counted notes costs 0 regardless of the slot, and such a segment (and
  one with `count == 1`) does not change the "previous slot": the bonus then refers to the
  global `prevslot` of the last *applied* segment, even in the middle of a trial path.
* During the trial the notes stay where they are; only `run` evolves (and is restored when
  the branch returns), `sum` / `count` are per segment.
* Slots with equal `cand` but different `len` are distinct alternatives (factory "Johannes"
  has 1/16 on a whole window and on half windows).
* The cost is a plain signed 32-bit sum; with `count < min` on every alternative the
  10000 penalties still compare normally.

### 5.3 `apply(p, seg_pos, end, path)` = `FUN_3c428` - CONFIRMED

```
apply(p, seg_pos, end, path):
    n = 0
    while p != NULL:
        n += 1
        if n >= 16: alert "QUA too deep (2)" ; break
        j = (int8) path[n] ; if j >= 8: break                    ; 99 terminator
        cand = S[j] ; q = S[0x28+j] ; if q == 10: q = cand
        (if `show` != 0: draw the chosen value and wait - UI only, C:3c488..C:3c552)
        rng = S[0x20+j] ; if hires: rng = i16(rng + rng)
        L = (int16) TABLE[S[8+j]]
        if S[0x31] != 0 and q != cand:                           ; C:3c580..C:3c5a2
            seg(1, p, seg_pos + L, cand, seg_pos, rng)           ; result pointer discarded
        p = seg(1, p, seg_pos + L, q, seg_pos, rng)              ; C:3c5a4..C:3c5ba
        if count > 1: prevslot = j                               ; C:3c5bc..C:3c5c4
        seg_pos += L
        if seg_pos > end: alert "error in pfad_qua"              ; cannot happen
    return p
```

* `run`, `sum`, `count` come out of the *last* `seg` call. With the double apply the second
  pass reads the positions already written by the first (both passes update `run`), while
  `set_pos` still measures `delta` from the original position.
* `prevslot` is updated from the `count` of the written (`q`) pass.
* The double apply (flag != 0 and q != cand) is used by factory sets 2 and 7 only. Two
  corpus tracks (`N_TUPLET.SON` slots 128, 129, attributed to set 7 in 7.3) have one
  winning segment of that kind, but skipping the first pass gives the same positions
  there, so its effect is CONFIRMED by code only.

### 5.4 Entry `adaptive_quantize(slot, show, set)` = `FUN_3c65c` - CONFIRMED

```
adaptive_quantize(slot, show, set):
    if FUN_31608(1, 1, slot) != 0: return            ; prologue: returns 1 (abort) when the slot
                                                     ; does not exist or its first record is the
                                                     ; terminator; saves undo; sets *(C:4baf2)
    S = set pointer ; track = *(C:4baf2)             ; = &header[0x2C], the first record
    qmode = 1 ; fix_mode = 2
    dequantize_all(track)                            ; C:3c6b8
    (if show: set up the display, C:3c6c6..C:3c70a)
    prevslot = -1 ; run = 0                          ; C:3c70e, C:3c714
    D7 = 0xC0                                        ; window end, int32, never reset
    p = track
    loop:
        retry = 0
        p = next_note(p, 0xFFFFE) ; if p == NULL: break          ; C:3c7bc..C:3c7ce
        first = p
        pos = (int32)(long(p) & 0x800FFFFF)
        while pos >= D7: D7 += 0xC0                              ; C:3c744..C:3c74c
      again:
        best = 0x7FFFFFFF ; depth = 0 ; winstart = D7 - 0xC0     ; C:3c74e..C:3c768
        search(0, p, winstart, D7, prevslot)                     ; C:3c76a..C:3c776
        p = apply(p, winstart, D7, bestpath)                     ; C:3c77c..C:3c786
        if p == NULL or D7 > 0xFFFFE: break
        if p != first: continue loop                             ; progress
        if retry: alert "Irregular Qua-Slots" ; break            ; C:3c79c..C:3c7ae
        retry = 1 ; D7 += 0xC0 ; goto again                      ; C:3c7b0..C:3c7ba
    (if show: restore display)
    trap 8 fn 0x30 (sort the track) ; if changed: mark slot dirty      ; C:3c7da..C:3c7f6
    FUN_31608(2, 0, slot)                                              ; epilogue
```

Window synchronisation (the part left open in 06):

* Windows are aligned to absolute multiples of 0xC0 (192 stored ticks in both resolutions;
  0x1E00 is a multiple, so they are quarter notes from bar 1 in a 1/768 song, eighth notes
  in a 1/1536 song). The window of a note is `[D7 - 0xC0, D7)` with `D7` the smallest
  multiple of 0xC0 above its position, **but `D7` only ever grows**. Empty windows are
  skipped; `run` and `prevslot` are not reset when windows are skipped.
* A window is processed from the first not yet handled note-on `p`. Every segment handles
  the note-ons it finds from the current pointer with `pos < segment end` (2.1), so a
  note-on whose position lies *before* the window start (record order differs from
  position order) is handled by the first segment that reaches it, and all notes after a
  record that lies beyond the segment end are left for a later segment/window.
* If `search` finds no complete tiling (`best` stays 0x7FFFFFFF: no usable slot fits), the
  **stale `bestpath`** is applied: the one of the previous window, or of the previous call
  (any track, any set), or all zero (= slot 0 repeated) after program start. If `apply` handled no note, the next window is tried once with the same
  pointer; a second failure ends the call with the alert. With a set that has a slot of
  `len` 0 or two slots of half length this never happens. CONFIRMED (code), not exercised.
* `show` is 0 from `FUN_30b62`; the display branch does not touch events.

---

## 6. Summary of what a reimplementation needs

1. Records of the track in stored order, including note-offs and non-note leads (their
   positions terminate scans) and extension records (skipped).
2. De-quantize every note-on (and its note-off) in place, without sorting.
3. Run 5.4 with `run`, `prevslot`, `D7`, `bestpath` as call-wide state.
4. Stable-sort by position afterwards (engine sort, `03-tracks-events.md` 3).

Integer widths that matter: `run`, `disp`, `e`, `rng`, `grid`, `big`, `half` are 16-bit
signed; positions, `t`, `d`, `new`, `sum`, `count`, costs are 32-bit signed; all divisions
truncate toward zero (operands are positive in practice except `run + disp` in `smooth`).

---

## 7. Validation against the corpus

Scripts (throw-away, not in the repo), directory
`/private/tmp/claude-501/s/154287450057/scratchpad/adaptive/`:

* `/private/tmp/claude-501/s/154287450057/scratchpad/adaptive/adaptive_sim.py` - the
  simulation and the corpus comparison
  (`python3 adaptive_sim.py [-v] [--fails] [--other] [--track FILE.SON:slot] [--abl=NAME]`);
* `/private/tmp/claude-501/s/154287450057/scratchpad/adaptive/ablate.py` - table 7.4.

Method: for every pattern track with header +4 in 11..18, parse the records, de-quantize
every note (2.3), put the records into an assumed pre-quantize order, run sections 2..5 and
compare the resulting note-on positions with the stored ones, note by note.

The file does not record two inputs of the algorithm:

* **The record order at the time of the call** (2.1). Orders tried: `orig` = sorted by
  de-quantized position; `stored` = order in the file; `q48` / `q96` / `q24` = the order a
  previous plain quantize to that grid plus the engine's equal-position pitch rule would
  have left.
* **The set contents at the time of the call**, and even which set was used: header +4 is
  only "the last value set through the track parameter" (06, section 1).

### 7.1 Which tracks are usable

| header +4 | set | res | tracks | without note-ons | without any displaced note (excluded) | with >= 1 displaced note |
|---|---|---|---|---|---|---|
| 13 | 3 | 768 | 1 | 0 | 0 | 1 |
| 15 | 5 | 1536 | 13 | 0 | 0 | 13 (`ALEXA'S.SON`) |
| 15 | 5 | 768 | 1 | 0 | 0 | 1 (`POLYPHON.SON`) |
| 16 | 6 | 768 | 906 | 619 | 198 (2075 note-ons) | 89 |
| 17 | 7 | 768 | 18 | 18 | - | - |

Tracks in which every note has `f` = 0x10 never went through a quantize that moved
anything (many of their note-ons are off every candidate grid, which the algorithm cannot
leave behind); they cannot test anything.

"Foreign" tracks: with grid-only candidates the algorithm puts **every** note-on of the
track on one of the candidate grids. A track with a stored note-on on none of the grids of
the stored set or of the factory set of the same number cannot be the output of that set in
any state. 15 of the 89 set-6 tracks (168 note-ons: `EXAMPLE.SON` slots 257, 272..274, 290,
304..306, 352, 368; `N_TUPLET.SON` slots 112..114, 128, 129) and the single set-3 track
(`N_TUPLET.SON` slot 130: every note displaced by exactly -1 tick) are foreign. They are
kept out of 7.2 and looked at in 7.3.

### 7.2 Reproduction rate (non-foreign tracks with >= 1 displaced note)

* "plain" = stored set, order `orig`. No assumptions.
* "H1" = **one hypothesis per file, no per-track fitting**: order `orig` for set 6, order
  `q48` for `ALEXA'S.SON`; the stored set, except `BASC_AGB.SON` / `BASIC_GB.SON` (two
  copies of one song) where the *factory* set 6 is used: their stored set 6 is edited
  (cand `1,3,4,10,7`, len[4]=4, w `5,7,7,5,10`, min `2,3,1,3,2`, rng[4]=35) and the
  tracks sit on the 48/64 grids where the edited set would choose its 16-tick slot, i.e.
  they were quantized before the set was edited (INFERRED).
* "best" = best of 5 orders x {stored, factory} per track: an upper bound with fitting
  freedom.
* "null" = every note to the nearest line of the finest candidate grid.

| set | res | tracks | note-ons (displaced) | plain | **H1** | H1, displaced only | best | null, displaced only |
|---|---|---|---|---|---|---|---|---|
| 5 "Johannes" | 1536 | 13 | 811 (661) | 783 = 96.55 % | **802 = 98.89 %** | 657 = 99.39 % | 809 = 99.75 % | 511 = 77.3 % |
| 5 | 768 | 1 | 9 (3) | 9 | **9 = 100 %** | 3 = 100 % | 9 | 0 |
| 6 "1216" | 768 | 74 | 1157 (760) | 1090 = 94.21 % | **1146 = 99.05 %** | 749 = 98.55 % | 1146 = 99.05 % | 716 = 94.2 % |
| all | | 88 | 1977 (1424) | 1882 = 95.19 % | **1957 = 98.99 %** | 1409 = 98.95 % | 1964 = 99.34 % | 1227 = 86.2 % |

Tracks reproduced completely under H1: 10 of 13, 1 of 1, 69 of 74.

Reading:

* Set 6 as used here (64- and 48-tick slots without capture range) is close to a plain 1/16
  quantize: the null model already explains 94 % of the displaced notes, the algorithm
  explains 33 of the remaining 44. The order search adds nothing for set 6.
* Set 5 in the 1/1536 song is the discriminating case (five slots in use: applied segments
  with notes under H1 = slot 2 "Free" 253, slot 3 31, slot 4 4, slot 5 2, slot 6 2; null
  model 77 %).
* Order: `q48` instead of `orig` lifts `ALEXA'S.SON` from 783 to 802 because chords whose
  notes shared a position before the call were stored in ascending pitch, not in played
  order; this is what exposes the stale-generator behaviour of 4.1.

### 7.3 Tracks that were quantized with another set of the same song

For every track that is not reproduced completely, all 8 sets stored in the song, the 8
factory sets and the edited set 6 were tried (x 5 orders; counted only when the **whole
track** is reproduced):

| tracks | header +4 | reproduced 100 % by | note-ons | slots that win |
|---|---|---|---|---|
| `N_TUPLET.SON` 48, 49, 50 (non-foreign in 7.2: 18 of 27 there) | 16 | the song's set 7 "1224" (factory), order `orig` | 27 | 5 (1/12 on a half window, w 0, rng 40), 1 |
| `N_TUPLET.SON` 113, 114, 128, 129 (foreign) | 16 | set 7, `orig` | 29 | 0 (double apply 1/8 -> 1/12), 1, 3, 5 |
| `EXAMPLE.SON` 352, 368 (foreign) | 16 | the song's set 5 "Johannes" (factory), `orig` | 44 (42 displaced) | 5 (1/48 = 16 ticks, w 0, rng 40), 4 |
| `BASC_AGB.SON` / `BASIC_GB.SON` 785 (39 of 40 in 7.2) | 16 | set 2 "16C+24", `orig` | 80 | 2 (double apply 1/16 -> groove 16C) |

The first three rows are 9 tracks / 100 note-ons on grids that set 6 cannot produce at all,
reproduced note for note by a set that is stored in the same file; the header value simply
does not name the set that was used. They exercise the capture with both occupancy tests
in a 1/768 song, `w = 0`, half-window slots, the `min` penalty and the same-slot bonus
(7.4). The last row fixes a single note and its three sister tracks
(784, 786, 795) are reproduced by factory set 6 and *not* by set 2, so it may be a
coincidence.

With these attributions the non-foreign set-6 group is 71 tracks / 1130 note-ons with 1128
reproduced, and the whole usable corpus (88 + 6 tracks, 2050 note-ons) has 2039 = 99.5 %
reproduced without any per-track choice other than the set.

### 7.4 Ablations

Reproduced note-ons when one detail of the pseudo-code is changed
(`ablate.py`; groups: set 5 1/1536 under H1; set 6 under H1; the 7 `N_TUPLET` tracks with
set 7; the 2 `EXAMPLE` tracks with set 5).

| change | set 5 hi (811) | set 6 (1157) | N_TUPLET set 7 (56) | EXAMPLE set 5 (44) | conclusion |
|---|---|---|---|---|---|
| none | 802 | 1146 | 56 | 44 | |
| `run` reset to 0 at every window | 802 | 1124 | 51 | 44 | carry across windows confirmed |
| `run` always 0 | 795 | 1116 | 54 | 44 | `run` in rounding confirmed |
| rounding without the `- 1` (half way -> later line) | 800 | 1122 | 56 | 44 | `- 1` confirmed |
| no coarse-grid capture (3.1) | 759 | 1146 | 56 | 42 | capture confirmed |
| capture without `occupied_after` | 788 | 1146 | 56 | 38 | confirmed |
| capture without `occupied_before` | 756 | 1146 | 56 | 16 | confirmed |
| `big = 2*grid` always | 784 | 1146 | 56 | 44 | `3*grid` for 8/16/32 confirmed |
| cost = squared displacements instead of squared differences | 775 | 1146 | 50 | 44 | cost form confirmed |
| no `min` penalty | 749 | 1152 (*) | 50 | 44 | penalty confirmed |
| generator re-synchronised for every note | 784 | 1146 | 56 | 44 | stale generator confirmed |
| no same-slot bonus | 802 | 1146 | 53 | 44 | bonus confirmed |
| `prevslot` reset to -1 at every window | 802 | 1146 | 53 | 44 | carry of `prevslot` across windows confirmed |
| last instead of first minimum on equal cost | 802 | 1146 | 56 | 44 | **not discriminated** |
| cost without the constant `+ (13 - w)` | 802 | 1146 | 56 | 44 | **not discriminated** |
| no first pass in the double apply | 802 | 1146 | 56 | 44 | **not discriminated** |

(*) the +6 are `N_TUPLET` 48..50, which belong to set 7 (7.3).

The three undiscriminated details are plain in the listing (C:3c284; C:3c3a8..C:3c3ae;
C:3c580..C:3c5a2) and are CONFIRMED by code only.

### 7.5 Residue

Under H1 plus the attributions of 7.3:

* `ALEXA'S.SON`: 9 note-ons in 3 of 13 tracks under the single order `q48`; with the best
  order per track 2 note-ons in one track (slot 200: original 10110 stored at 10112,
  simulated 10110 - a 2-tick shift inside the "Free" zone is the stale-generator signature
  of 4.1, i.e. a record order none of the five tried orders produces; and original 10072
  stored at 10048, simulated 10080). All of it is order-dependent; the true record order
  at the time of the call is not recoverable.
* `BASC_AGB.SON` / `BASIC_GB.SON` slot 785: 1 note-on each (8720 stored at 8736, which needs
  `run >= -7` after a chord that leaves `run <= -9` in every order), unless the track was
  quantized with set 2 (7.3).
* Foreign tracks not reproduced by any set tried: `EXAMPLE.SON` 257, 272..274, 290,
  304..306 (stored positions on 8- and 24-tick lines, e.g. 8144, 8040, 8424),
  `N_TUPLET.SON` 112 (6 of 7 with set 7) and 130 (all notes at original - 1): 10 tracks,
  103 note-ons. These carry header value 16 but their data comes from some other
  operation (plain quantize with another value, edits, or a set that is no longer in the
  file); nothing in them points at a specific arithmetic step.

---

## 8. Still undetermined / not validated

* **User-groove candidates** (`cand` or `q` > 10): dispatch and loop are read (4), the
  generator is `FUN_321b4` (06, 3.2). `FUN_31c6c` for a user groove (C:31c88..C:31d4e)
  reads song bytes 0x330/0x340/0x350 + i and selects the template track through the
  current-event globals (`FUN_2fb96`); whether that disturbs the adaptive run (`track`,
  the scan pointers are registers and survive) was not traced, and no corpus set uses a
  user groove. INFERRED.
* **Double apply** (`flag != 0`, `q != cand`; factory sets 2 "16C+24" and 7 "1224"): read
  from code; in the two corpus tracks where such a slot wins the first pass makes no
  difference.
* **Built-in grooves other than -18**, and -18 in a 1/768 song: code only (the generator
  itself is the one validated for track GROOVE in 06 section 5).
* **Tie-breaking between equal-cost tilings and the constant cost term `+ (13 - w)`:**
  code only.
* **Error paths** (no tiling -> stale path, retry / "Irregular Qua-Slots", depth >= 16, the
  write-back of corrected `len` / `w` into the set) and the `show != 0` display branch:
  code only.
* **Pre-quantize record order** and **which set was used** are not stored in the file. A
  reimplementation is exact for a given record order; to match Notator on new material,
  run it on the track in its stored order (sorted, equal positions in the engine's order).
* Why tracks carry header value 16 while their notes were quantized with set 7 or 5 of the
  same song (7.3) - which function applies a set without updating header +4 - was not
  traced.
* The interpretation of `fix_mode = 2` is moot: `set_pos` (2.4) has its own fixed
  minimum-length rule (0x17 / 0x2F ticks) and never reads it.

---

## 9. User-groove candidates

This section replaces the last sentence of section 4 ("INFERRED for user grooves ... was not
traced") and the first bullet of section 8. Everything here comes from reading the listing.
No corpus set contains a user groove, so the simulation in 9.8 only shows that the
pseudo-code is self-consistent. Tags: **CONFIRMED** = read instruction by instruction from the
listing (code only); **INFERRED** = depends on memory contents or on an engine mapping that
was not traced in full.

### 9.1 Encoding - CONFIRMED

* Set byte `v` (signed, `cand` = `S[j]` or `q` = `S[0x28+j]`) `> 10`: `FUN_3c1f4` computes
  `g = i16(v - 10)` (C:3c208..C:3c212) and calls `groove_seg` with `g` in D2. Built-in grooves
  arrive negative and unchanged (C:3c214..C:3c216). In `FUN_31c6c` the sign of `g` picks the
  generator: `g >= 0` is a user groove (C:31c82..C:31c84), and `g == 0` becomes 1
  (C:31c7c..C:31c80, which this path never reaches).
* `v = 11..26` selects user groove `g = 1..16`, index `i = g - 1` into the 16-entry song
  arrays 0x330/0x340/0x350. Nothing checks the upper bound. `v = 27..127` gives `i >= 16`,
  and the reads run into the neighbouring arrays (0x330+i into the pattern bytes, 0x350+i
  into the strength bytes, ...). Offsets of 0x379 and above are read by `FUN_1a91c` as a
  *long*, of which the low word is used. These values are not meaningful grooves; the code
  is CONFIRMED, the purpose is not.
* The same encoding is used for the trial candidate (`cand`) and for the written value
  (`q`), so a user groove can be a trial candidate, a written value, or one pass of the
  double apply.

### 9.2 Generator initialisation, user branch: `FUN_31c6c` C:31c6c..C:31d4e - CONFIRMED

Generator state (A2 = C:4bd26 here, A2/A3 = C:4bd14 in `FUN_32118` / `FUN_321b4`):

| global | name | width | user groove | built-in |
|---|---|---|---|---|
| C:4bd06 | `range` | int16 | sign-extended song byte 0x350+i | 0x60 |
| C:4bd08 | `base` | int32 | loop offset, 0 at init | cycle base |
| C:4bd0c | `tstart` | ptr | first template note-on | - |
| C:4bd10 | `prev` | int32 | grid point | grid point |
| C:4bd14 | `next` | int32 | grid point | grid point |
| C:4bd18 | `tcur` | ptr | template walk position | - |
| C:4bd1c / C:4bd1e | `prev_vel` / `next_vel` | int16 | template velocity - 64 | - |
| C:4bd20 | `dyn_only` | int16 | not touched by `FUN_31c6c` | |
| C:4bd22 | `n` | int16 | 0 (selects `FUN_321b4`) | `-g` (selects `FUN_32118`) |

```
groove_init(g):                                   ; g int16, here 1..16
    base = 0                                      ; C:31c78  clr.l 4bd08 (both branches)
    if g == 0: g = 1                              ; C:31c7c
    n = 0                                         ; C:31c88
    i = g - 1                                     ; C:31c8c  int16
    range = (int16)(int8) song[0x350 + i]         ; C:31c8e..C:31c9a  FUN_1a91c: move.b; ext.w
    trk   = song[0x330 + i] & 0x0F                ; C:31c9e..C:31cac  high nibble (DYNAMIC) dropped
    pat   = (int16)(int8) song[0x340 + i]         ; C:31cb0..C:31cbc
    tslot = i16(16*pat + trk + 16)                ; FUN_101b4 (C:101b4..C:101c0)
    ; C:31cca..C:31cd6 never changes tslot: `moveq #0x20` runs only if tslot < 0x10 and
    ; tslot >= 0x650 (signed), which cannot both hold. No range check on this path.
    cursor = &record[0] of slot tslot ; unpack    ; FUN_2fb96 = trap 8 fn 0x15 (N:13e70) + unpack;
                                                  ; its return value is ignored
    tstart = cursor                               ; C:31cde..C:31ce4 (overwritten below)
    if not (status & 0xF0 == 0x90 and vel != 0):  ; C:31ce8..C:31d02
        if FUN_2847e() != 0:                      ; C:31d04..C:31d0c  "next filtered event", 1 = none
            prev = 0 ; next = 0xFFFFE             ; C:31d0e..C:31d1a
            goto done
    prev = next = pos                             ; C:31d1c..C:31d28  20-bit stored position
    prev_vel = next_vel = i16(vel - 64)           ; C:31d2c..C:31d3a
  done:
    tstart = tcur = cursor                        ; C:31d3e..C:31d4a
```

The filter `FUN_2847e` uses during an adaptive run. The prologue `FUN_31608(1,1,slot)`
calls `FUN_2934a(1,1)` (C:316ee..C:316f4). That sets all nine class words C:4467a..C:4468a to
1 (filtered), C:44678 = 1 (skip extension records) and C:44676 = 0 (any channel). Then
C:3c682 sets C:44678 = 1 and C:3c68a clears C:4467c (class "note-on"). So `FUN_2847e` stops
only at note-ons with velocity != 0 (a velocity-0 note-on counts as a note-off,
C:28564..C:2857a). It **adds 6 before testing** (C:2850a..C:28514). When it reaches a
non-extension record with position >= 0xFFFFF it calls `FUN_285cc`, which steps back to the
previous matching record (bounded below by C:4baf2 = the first record of the track being
quantized, not of the template), and returns 1 (C:2851c..C:28538). Every 30000 calls it
also polls `FUN_42a58(2)` and may show an alert (C:28488..C:28504; a user-abort check,
INFERRED).

Results for the template (the walk itself is in 9.3):

* **Non-empty template**: its first note-on with velocity != 0 (any key, any channel, at
  the stored position) is `prev = next = t0`, and `tstart = tcur` point at it. CONFIRMED.
* **Records but no note-on**: the scan reaches the template's terminator, so `prev = 0` and
  `next = 0xFFFFE`. `next_note` never returns a position >= 0xFFFFE, so `advance_user` never
  runs. `dp = pos` and `dn = 0xFFFFE - pos` are both > 127 for every real position
  (>= 0x1E00), so **no note is in range**: the notes are consumed, `count = 0`, and the cost
  is 0 (5.2). The cursor that `FUN_285cc` leaves behind is never used. CONFIRMED.
* **Empty slot** (`ptr[tslot] == ptr[0]`, the shared slot-0 block) **or an empty block**:
  record 0 *is* the terminator. It is not a note-on, so `FUN_2847e` starts at
  terminator + 6, which is the first byte of the *next block in memory*. From there it
  steps in 6-byte units that are 2 bytes out of phase with that block's records
  (0x2C = 7*6 + 2), so the result depends on the data. On the 128 parseable corpus file
  images (slot 0 is followed by slot 16's block in all of them), this misaligned scan meets a
  pseudo-terminator first in 125 files, giving the "no note-on" result above, and a
  pseudo note-on in 3 files, giving a garbage template. INFERRED: this assumes the RAM layout
  is the file image.
* **Out-of-range `tslot`.** fn 0x15 tests `cmp.w #0x650,D7; bhi` (unsigned). The cases:
  * `pat <= -2`, or `pat >= 100` with `trk > 0`: `tslot` > 0x650 unsigned. fn 0x15 takes the
    error exit N:13e9c (`move.w #10,(N:19fcc)`; rts) and returns the stale A6 + 0x2C.
    Undefined.
  * `pat = 100, trk = 0`: `tslot` = 0x650 passes the test and indexes one entry past the
    1616-entry pointer table. Undefined.
  * `pat = -1`: `tslot = trk` = 0..15, a valid lookup of the non-pattern slots 0..15
    (including the slot-7 parameter blob, read as records). Garbage template.
  * Pattern 99 (the factory value) gives slot 1600 + `trk`, which is fine.

  The record 0 of the shared slot-0 block is `7FFF FFFF 0000` (`EXAMPLE.SON` offset
  0x1D6C): status nibble 0xF, so the note-on test at C:31ce8 fails and the scan of the
  previous bullet starts behind it.

### 9.3 Template walk `advance_user(p)` = `FUN_321b4` - CONFIRMED

```
advance_user(p):                                  ; p int32 = position of the current note
    saved = cursor                                ; C:321ba..C:321c2
    cursor = tcur                                 ; C:321ca..C:321cc (no unpack here)
    while p > next:                               ; C:322da..C:322dc  signed 32-bit
        cursor += 6 ; unpack                      ; C:321d4..C:321de
        if pos >= 0xFFFFF and not ext:            ; C:321e0..C:321f6  template terminator
            next = 0xFFFFF ; next_vel = 0         ; C:321f8..C:321fe
            break                                 ; prev and tcur are NOT changed
        st = status & 0xF0
        if not ((st == 0x90 and vel != 0) or st == 0x40): continue        ; C:32206..C:32226
        if st == 0x40 and data1 == 0:             ; C:32228..C:32236  P_FLAG 0 = loop mark
            lp = pos                              ; C:32238..C:3223e  absolute position of the mark
            base += lp - 0x1E00                   ; C:32240..C:32248  32-bit
            cursor = tcur = tstart ; unpack       ; C:3224c..C:3225e
            st = status & 0xF0                    ; C:32260..C:32268  (the first template note-on)
            if p > base + lp:                     ; C:3226c..C:32274  (base already incremented)
                x = p - tmod(p, lp - 0x1E00)      ; C:32276..C:3228c  FUN_4289c, 32-bit
                base = x - 0x1E00                 ; C:3228e, C:3229c
                prev = next = x - 1               ; C:32292..C:32298
        if st == 0x90:                            ; C:322a4..C:322a8
            tcur = cursor                         ; C:322aa..C:322ac  (also when collapsed below)
            t = pos + base                        ; C:322b0..C:322b8  32-bit
            if t != next:                         ; C:322bc..C:322be  equal positions collapse
                prev = next ; next = t            ; C:322c0..C:322c4
                prev_vel = next_vel               ; C:322c6
                next_vel = i16(vel - 64)          ; C:322cc..C:322d6
    cursor = saved ; unpack                       ; C:322e0..C:322ea
```

What this produces (all positions are stored ticks, absolute, never rescaled in 1/1536):

* **No loop mark.** The grid points are the template's note-on positions (velocity != 0, any
  key or channel; the template's stored, i.e. already quantized, positions), with equal
  positions collapsed. Before the first template note: `prev = next = t0`, and the tie rule
  of `groove_seg` (`dn > dp` false) goes to `t0`.
* **Past the last template note `b`** (with predecessor `a`): at the terminator only `next`
  becomes 0xFFFFF; **`prev` stays `a`**. A later note is compared with `a` and 0xFFFFF: it
  moves to `a` if `p - a <= range`, otherwise it is left alone. `b` is never a target for
  `p > b`. **Correction to 06 section 3.2** ("all later target notes are only compared with
  the last template note"): that is only true for a one-note template. The same walk is used
  by track GROOVE (`FUN_31e2e` -> `FUN_321b4`, C:31f98), so the correction applies there as
  well.
* **Loop mark at `lp`, `L = lp - 0x1E00`.** Records after the mark are never reached. At a
  mark the walk restarts at `tstart` (the first template *note-on*, not the first record)
  with `base += L`. This is the "step" branch: grid = `t + k*L`.
* **Jump.** At the first mark of a walk the test `p > base + lp` asks whether `p` lies more
  than two template lengths past 0x1E00 (`p > 0x1E00 + 2L`). If so, the grid jumps to
  `t - 0x1E00 + m*L` with `x = m*L` the largest multiple of `L` (absolute) that is `<= p`.
  `groove_init` runs for **every** `groove_seg` call (9.6), so in practice every segment
  after the second template length takes the jump. Two consequences:
  * The jumped grid is aligned to absolute multiples of `L`, the stepped grid to 0x1E00. They
    agree only when `0x1E00 mod L == 0` (L = 192, 384, 768, 1536, 3840, 7680 ...). For a
    4-bar loop in a 1/768 song (`L = 3072`) the jumped grid is shifted by
    `7680 mod 3072 = 1536` ticks (two bars) against the template's own alignment.
  * After the jump `prev = x - 1` is an artificial grid point. If the first template note
    lies at `0x1E00 + a0` with `a0 > 0`, a note at `x <= p < x + a0` keeps `prev = x - 1`, and
    if it is closer to `x - 1` and within range it is moved **one tick before the loop
    boundary**.
* `L <= 0` (mark at or before 0x1E00): with `L = 0` the step branch never advances, and the
  jump divides by zero in `FUN_4289c`. Not traced; undefined.
* **Stale pair.** As in 4.1, the walk runs only when `pos > next`. A note later in record
  order with a smaller position is compared with the pair left by the previous note.
* **Extension records in the template.** The walk does not test the extension flag except
  at the terminator. The engine unpack N:18eec -> N:18f48 does not update the position
  (it keeps the previous record's) and yields `status = byte0 & 0x7F` and
  `data1 = byte1 & 0x7F`, so the status is never 0x9x. An extension record is therefore
  ignored, unless `(byte0 & 0x70) == 0x40` and `(byte1 & 0x7F) == 0`, in which case it is
  taken as a loop mark at the stale position. INFERRED: this assumes C:4b10e / C:4b112 map
  to N:19fda / N:19fdc. It does not occur in the corpus template used in 9.8 (`EXAMPLE.SON`
  slot 352, 7 extension records, visited up to 350 times per run; none matched).
* **Template = the track being quantized** (`tslot` == the slot): the code allows it. The
  walk then reads the live positions (de-quantized, partly already rewritten).

### 9.4 `groove_seg` with a user groove - CONFIRMED

```
groove_seg(write, p, limit, g):                   ; FUN_3bed6; segstart / rng on the stack are not read
    groove_init(g)                                ; C:3bee8  every call (trial and apply)
    last = 0 ; count = 0 ; sum = 0                ; C:3beee..C:3bef6  last int32, count/sum int32
    if p == NULL: return NULL                     ; C:3befc..C:3bf02
    prevd = run ; ret = p                         ; C:3bf06..C:3bf0c  prevd int16
    while (p = next_note(p, limit)) != NULL:      ; C:3bfc2..C:3bfce
        pos = long(p) & 0xFFFFF                   ; C:3bf12..C:3bf1a
        if pos > next:                            ; C:3bf1c..C:3bf22  signed 32-bit, no `run` added
            n != 0 ? advance_builtin(pos)         ; C:3bf24..C:3bf2e
                   : advance_user(pos)            ; C:3bf36..C:3bf38
        dp = |pos - prev| ; dn = |next - pos|     ; C:3bf3e..C:3bf58  32-bit
        if dn > dp:                               ; C:3bf5a..C:3bf5c
            if dp > (int32) range: goto skip      ; C:3bf5e..C:3bf68
            target = prev                         ; C:3bf6a
        else:
            if dn > (int32) range: goto skip      ; C:3bf72..C:3bf7c
            target = next                         ; C:3bf7e
        if write: set_pos(p, target)              ; C:3bf84..C:3bf8e  (2.4)
        if target != last: last = target ; count += 1          ; C:3bf92..C:3bf98
        disp = i16(target - pos)                  ; C:3bf9e  sub.w
        e    = i16(disp - prevd)                  ; C:3bfa0..C:3bfa2
        smooth(disp)                              ; C:3bfa4..C:3bfa6  (2.5)
        sum += (int32) i16(|e| * |e|)             ; C:3bfaa..C:3bfb6  neg.w; muls.w; EXT.L; add.l
        prevd = disp                              ; C:3bfbc
      skip:
        p += 6 ; ret = p                          ; C:3bfbe..C:3bfc0
    return ret
```

* **Range.** The song's RANGE byte 0x350+i, sign-extended. The set's `rng` (`S[0x20+j]`)
  is pushed but never read. The range is **not doubled** in 1/1536 songs (no read of
  C:4b248 in C:31c88..C:31d4e). A byte >= 0x80 is negative: no note is ever in range.
  `range == 0` catches only notes that already sit exactly on a grid point (they count as
  hits with `disp = 0`).
* **Strength.** Song byte 0x360+i is **not read**: the only song offsets read in
  C:31c88..C:31d4e are 0x350, 0x330 and 0x340, and `FUN_3bed6` reads no song byte. In-range
  notes go all the way to the grid point, in the trial and in the apply pass.
* **Velocity / DYNAMIC.** The high nibble of 0x330+i is masked off (C:31cac). `prev_vel` /
  `next_vel` are kept up to date, but `FUN_3bed6` never reads C:4bd1c / C:4bd1e, and
  `set_pos` does not touch velocities. **No velocity change.**
* There is no `run` carry in the comparison and no `maxcarry`. The only link to the
  neighbouring segments is `prevd = run` and `smooth`, exactly as for built-in grooves.

### 9.5 Globals touched by `FUN_31c6c` / `FUN_321b4`, and the effect on the adaptive run - CONFIRMED

Written:

* generator state C:4bd06..C:4bd22 (9.2 table; the built-in fields C:4bd24.., C:4bd70 are
  left alone);
* the engine "current record" pointer `*(C:4b2c0)` (the engine cursor N:1a1ba, which
  find_off reads) and the unpacked fields `*(C:4b2bc)` (position), `*(C:4b10e)` (status),
  `*(C:4b112)`, `*(C:4b116)`, `*(C:4b11a)`, `*(C:4b11e)`. `groove_init` leaves the cursor
  on the template's first note-on (or wherever `FUN_2847e` / `FUN_285cc` stopped);
  `advance_user` puts back the value it found on entry (C:321c2, C:322e0..C:322ea);
* C:4b832, the call counter of `FUN_2847e`;
* N:19fcc = 10 when `tslot` > 0x650.

Not written: C:4baf2 (`track`), the filter words (read only), `run`, `sum`, `count`
(`groove_seg` clears `sum` / `count` itself *after* `groove_init`), `cur`, `bestpath`,
`depth`, `best`, `winstart`, `prevslot`. Trap 8 fn 0x15 is a plain lookup. Dispatch table
at TEXT+0x30b4 = N:130d0, word count 0x41, then longs; entry 0x15 = TEXT+0x3e54 = N:13e70.
The same table gives entry 0x1D = N:15292 and entry 0x30 = N:15494, as in 06. Hand-decoded:
`N:13e70 clr.l D6; move.w 4(SP),D6; move.w 6(SP),D7; movea.l (N:1a19a),A5; bsr N:13eac;
move.l A6,D0; add.l D6,D0; rts` and `N:13eac cmp.w #0x650,D7; bhi N:13e9c; lsl.w #2,D7;
add.w #0x400,D7; movea.l (0,A5,D7.w),A6; adda.l A5,A6; sub.w #0x400,D7; lsr.w #2,D7; rts`.

**It does not disturb the note iteration.** In C:3bd22..C:3c818 the cursor and unpacked
globals are used only by `FUN_3bd5e` (de-quantize, before the search starts) and by
`FUN_3bd86` (`set_pos`). `set_pos` stores the record pointer into the cursor and unpacks it
before reading anything (C:3bd8c..C:3bd9c), and find_off (trap 0x1D) starts from that cursor.
The note pointers are registers (A2/A3 in `FUN_3bed6`, `FUN_3c084`, `FUN_3c252`,
`FUN_3c428`), and `next_note`, `occupied_after` and `occupied_before` read memory directly
(`occupied_before` is bounded by C:4baf2, which is unchanged). The final sort gets
`*(C:4baf2)` as an explicit argument (C:3c7da), and the epilogue `FUN_31608(2, ..)` restores
the cursor and `track` from the copies the prologue saved at C:4bcf2 (C:316e6..C:316ea ->
C:31780..C:31786). The only cross-effect is the `FUN_2847e` counter / abort poll (9.2).

### 9.6 Trial (write = 0) versus apply (write = 1) - CONFIRMED

* Same code. The only difference is the `set_pos` call at C:3bf84..C:3bf8e. The generator
  is re-initialised by every call: each trial segment, each applied segment, and each of the
  two passes of a double apply (`flag != 0`, `q != cand`). No generator state crosses a
  segment boundary; each call walks the template again from `tstart`.
* Positions and strength are the same in both passes (no strength, 9.4).
* The apply pass can still handle a **different set of notes** than the trial pass of the
  same segment, because `set_pos` also moves the note-off and `next_note` stops at the first
  record *of any type* with `pos >= limit` (2.1). A note-off moved across the segment end
  changes where the scan stops. This is generic: it applies to grid candidates as well. In
  the simulation (9.8), 66 of 277 user-groove apply passes on the corpus target tracks and 1
  of 1432 on long synthetic tracks differ from the immediately preceding trial on the same
  input. In every case the returned pointer differs. With note-off moves suppressed the
  synthetic count drops to 0.
* If the template is the track being quantized, the apply pass also moves template notes
  that later calls read.

### 9.7 Correction for sections 3, 4 and 6: the cost term is 16-bit - CONFIRMED

Both cost loops end with `muls.w D5w,D0; ext.l D0; add.l D0,sum` (bytes `C1C5 48C0` at
C:3bfb2 and C:3c1c6, checked in the binary). So the term is `(int32) i16(|e|*|e|)`, not the
32-bit square written in sections 3, 4 and 6 (and in the simulation and
`crates/son-parser/src/adaptive.rs`). It wraps for `|e| >= 182`: 182*182 = 33124 becomes
-32412. With a user range up to 127, `|e|` can reach 254. Re-running the corpus comparison
of 7.2 with the truncated term gives **identical totals** for every group, i.e. no winning
tiling changes. The corpus therefore cannot tell the two forms apart; implement the
truncated form.

### 9.8 Validation (simulation, code only)

Scripts (throw-away, in `/private/tmp/claude-501/s/154287450057/scratchpad/ug/`):

* `/private/tmp/claude-501/s/154287450057/scratchpad/ug/sim_trunc.py`: a copy of
  `adaptive_sim.py` with `--abl=trunc` (9.7);
* `/private/tmp/claude-501/s/154287450057/scratchpad/ug/ug_test.py`: sections 9.2..9.4
  plugged into that copy. Song bytes 0x330/0x340/0x350 are patched in memory only;
* `/private/tmp/claude-501/s/154287450057/scratchpad/ug/ug_probe.py` /
  `/private/tmp/claude-501/s/154287450057/scratchpad/ug/ug_probe2.py`: classification of
  targets; the trial/apply check with frozen note-offs.

Inputs:

* targets: the 3 densest tracks of `EXAMPLE.SON` (1/768), one set-5 track of `ALEXA'S.SON`
  (1/1536), and synthetic 40-bar tracks;
* templates: no loop (16 bars, swing offsets 0/56/96/152), a template shorter than the
  track, loop L = 768, loop L = 3072, first note-on 30 ticks after the loop start, a
  controller as the first record, no note-on at all, a corpus note track (`EXAMPLE.SON`
  slot 352, 16-tick melodic line with 7 extension records), the track itself as its own
  template;
* ranges: 30/40/60, 0, and 0x90 (negative);
* sets: user groove only (`len` 2/4/0); user groove + 1/16; a 1/16 or 1/12 grid `cand`
  with a user-groove `q` (double apply).

Invariants checked on 92 runs (980 note-ons whose last write came from a user-groove pass):

* every user-groove target is within `range` of the note's position at that moment;
* every user-groove target is a point of the template grid: a template note-on, `t + k*L`,
  `t - 0x1E00 + k*L`, or the placeholder `k*L - 1`;
* every note-on that was never written keeps its de-quantized original with `f = 0x10`;
* a trial pass never writes.

All of them hold. Range 0x90 and "no note-on" templates move nothing; range 0 moves only
notes already on a template point. On the long synthetic tracks, L = 3072 produced 9084
targets that exist only in the jumped (shifted) grid and 2336 in the stepped grid. The
first-note-at-+30 template produced 182 targets on the `x - 1` placeholder.

### 9.9 Still INFERRED / undefined

* Empty template slot (or empty block): the misaligned scan past the block (9.2). It
  depends on the RAM layout and is a "no grid" result for 125 of the 128 corpus images.
* `tslot` > 0x650, groove numbers 17..117 (`v` = 27..127), and loop length `L <= 0`:
  undefined or garbage reads.
* [Template extension handling](06-quantize-groove.md#user-grooves-on-written-parts) is covered separately. A score extension that resembles a loop can use the last position unpacked by the engine.
* The `FUN_2847e` abort poll (C:4b832 / `FUN_42a58(2)`): UI. What the key test means was
  not traced.
* Whether the UI lets a set hold user-groove values at all (the set editor was not read).
  The quantize code accepts them.


## 10. Original application checks

[Direct, repeatable edit tests](../../tools/oracle/321.md#known-timing-inputs)
complement section 7. Eight passes across the same 7,425 tracks rotate the
set chosen for each track. All **59,400** target headers and ordered event
lists matched 3.21, covering all eight sets for each track (4,294,976 attacks
over the eight passes). The synthetic cases separately exercise user grids, ties, interruptions
and two passes. The dequantization pass writes the low 20 bits of each restored position.
The search reads that field back. Clamping to the start or end before the search changed
every later note on one track in the comparison. The editor reports the first incomplete
window and keeps the unedited track when 3.21 would stop partway through.


### Reapplying the saved set

Of these tracks, 369 had notes and a saved Adaptive setting (11 through 18).
On these exact inputs the original 3.21 application changed 123 event lists
when asked to reapply that setting. Using the historical pitch and position
diagnostic from the quantize test, 3.21 reproduced 1,572 of the 1,688 displaced
positions (93.1%). This measures the stability of an existing edit. The Rust
command matched the new 3.21 headers and every event in **369 of 369** cases.
The 72 tracks with a saved groove selector also agreed on reapplication.
See [the collection runner](../../tools/oracle/321.md#applying-commands-to-a-whole-collection)
for commands. Songs with a different edit history can give different counts.

### `SUP16 Tree 27` (`Adaptive Groove`) UI buttons

In `SUP16.RSC` Tree 27, the `RECALL`, `CYCLE`, and `CONTINUE` buttons have `flags=0` and no handler callback in `CREATOR.RSC` (non-interactive shadowed stubs in the original Atari resource). The web UI adds real live audition controls (`Position`, `Recall`, `Cycle`, `Continue`, `Start`) on the `Adaptive` tab of `GrooveDesignDialog`.
