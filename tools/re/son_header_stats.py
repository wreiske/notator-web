#!/usr/bin/env python3
"""Corpus statistics for the 0x400-byte parameter header of Notator SL .SON files.

Usage:
    son_header_stats.py [--roots DIR ...] [--bytes] [--words] [--longs] [--varying]
                        [--unclaimed] [--coverage] [--dump OFF[:LEN]]

Default roots are the reference directories in the main checkout.
A file is accepted when it is >= 0x1D40 bytes, the word at 4 is 0x0650 and the
first track pointer (long at 0x400) is 0x1D40; everything else is reported as
corrupt and skipped (--header-only additionally accepts truncated files that
still hold one complete header).  Duplicate files (same sha1) are counted once.
Directories named in EXCLUDE_DIRS (emulator scratch copies) are not scanned.

The FIELDS table mirrors docs/re/02-header-fields.md; --unclaimed lists bytes
covered by no field (or by a field tagged UNKNOWN) that nevertheless vary.
"""
import argparse, collections, hashlib, os, struct, sys

DEFAULT_ROOTS = [
    '/Users/wreiske/prj/notator/st',
    '/Users/wreiske/prj/notator/tools/notator-floppy/floppy_archive',
]
HDR = 0x400

# (start, length, confidence, name) -- mirrors docs/re/02-header-fields.md.
# C = CONFIRMED (code evidence), I = INFERRED, U = UNKNOWN / no accessor found.
FIELDS = [
    (0x000, 2, 'C', 'magic 0x3B9E'),
    (0x002, 2, 'C', 'program-copy serial, short part'),
    (0x004, 2, 'C', 'track pointer table size 0x650'),
    (0x006, 2, 'C', 'legacy integer tempo'),
    (0x008, 2, 'I', 'SyncDELAY'),
    (0x00A, 6, 'U', 'engine-cleared words 0x0A/0x0C/0x0E'),
    (0x010, 8, 'U', 'four words, always 5'),
    (0x018, 2, 'U', 'word, always 0'),
    (0x01A, 2, 'U', 'word, always 0x00FF'),
    (0x01C, 2, 'C', 'signature numerator'),
    (0x01E, 2, 'C', 'signature denominator index'),
    (0x020, 2, 'C', 'FORMAT index'),
    (0x022, 2, 'C', 'count-in length (ticks)'),
    (0x024, 2, 'I', 'undo: slot of track held in undo buffer'),
    (0x026, 2, 'U', 'zero'),
    (0x028, 20, 'C', 'Alt+F1..F10 mute groups, tracks 1-16'),
    (0x03C, 2, 'I', 'score window y offset (a)'),
    (0x03E, 2, 'I', 'score window y offset (b)'),
    (0x040, 2, 'C', 'notation: Minimum Distance'),
]
for _p in range(6):
    FIELDS.append((0x042 + 4 * _p, 2, 'C', 'disable-arrange-transpose channel mask, port %s' % 'ABCDEF'[_p]))
    FIELDS.append((0x044 + 4 * _p, 2, 'U', 'pad word after port %s mask' % 'ABCDEF'[_p]))
FIELDS += [
    (0x05A, 1, 'C', 'notation: slur thickness / slope factor'),
    (0x05B, 1, 'C', 'notation: min slope / max slope'),
    (0x05C, 2, 'C', 'soft link: SysEx THRU'),
    (0x05E, 2, 'C', 'soft link: event filter'),
    (0x060, 4, 'U', 'zero'),
    (0x064, 585, 'C', '65 channel names x 9 bytes'),
    (0x2AD, 55, 'I', 'tail of the 0x280-byte channel-name block'),
    (0x2E4, 20, 'C', 'Alt+F1..F10 mute groups, tracks 17-32'),
    (0x2F8, 44, 'U', 'zero'),
    (0x324, 1, 'C', 'ARRANGE mode'),
    (0x325, 1, 'C', 'SYNC mode'),
    (0x326, 1, 'C', 'current pattern'),
    (0x327, 1, 'C', 'AUTODROP'),
    (0x328, 1, 'C', 'CYCLE'),
    (0x329, 1, 'C', 'MIDI THRU / auto-off channel'),
    (0x32A, 1, 'C', 'Play Click'),
    (0x32B, 1, 'C', 'option flags'),
    (0x32C, 1, 'U', 'constant 7'),
    (0x32D, 1, 'C', 'capture quantize range'),
    (0x32E, 1, 'C', '100 - capture quantize strength'),
    (0x32F, 1, 'C', '1/1536 Resolution flag'),
    (0x330, 16, 'C', 'groove: track (+dynamic nibble)'),
    (0x340, 16, 'C', 'groove: pattern'),
    (0x350, 16, 'C', 'groove: range'),
    (0x360, 16, 'C', 'groove: strength'),
    (0x370, 1, 'C', 'MIDI click channel/port'),
    (0x371, 1, 'C', 'MIDI click note'),
    (0x372, 1, 'C', 'MIDI click velocity'),
    (0x373, 1, 'C', 'key remote basic note'),
    (0x374, 1, 'C', 'drop control number'),
    (0x375, 1, 'C', 'MIDI/mouse flags'),
    (0x376, 1, 'C', 'notation display flags'),
    (0x377, 1, 'U', 'zero'),
    (0x378, 1, 'C', 'clock port * 4'),
    (0x379, 3, 'U', 'zero'),
    (0x37C, 8, 'U', 'zero longs'),
    (0x384, 4, 'C', 'song position at save'),
    (0x388, 4, 'C', 'left locator'),
    (0x38C, 32, 'C', 'left locator memories F3-F10'),
    (0x3AC, 4, 'U', 'zero'),
    (0x3B0, 4, 'C', 'right locator'),
    (0x3B4, 32, 'C', 'right locator memories F3-F10'),
    (0x3D4, 4, 'U', 'zero'),
    (0x3D8, 4, 'I', 'runtime pointer (volatile)'),
    (0x3DC, 4, 'C', 'program-copy serial, long part'),
    (0x3E0, 4, 'C', 'print left limit'),
    (0x3E4, 4, 'C', 'print right limit'),
    (0x3E8, 8, 'C', 'print options'),
    (0x3F0, 4, 'C', 'tempo * 10000'),
    (0x3F4, 4, 'C', 'print options 2'),
    (0x3F8, 8, 'U', 'zero longs'),
]


def coverage():
    """Return per-byte list of (conf, name); raises if FIELDS has gaps/overlaps."""
    cov = [None] * HDR
    for st, ln, conf, name in FIELDS:
        for o in range(st, st + ln):
            if cov[o] is not None:
                raise SystemExit('overlap at %03X' % o)
            cov[o] = (conf, name)
    gaps = [o for o in range(HDR) if cov[o] is None]
    if gaps:
        raise SystemExit('gap at %03X' % gaps[0])
    return cov


# Scratch directories of the emulator harness: copies that get re-saved during
# experiments, not part of the reference corpus.
EXCLUDE_DIRS = ('hatari_work',)


def find_sons(roots):
    out = []
    for r in roots:
        for d, dirs, fs in os.walk(r):
            dirs[:] = [x for x in dirs if x not in EXCLUDE_DIRS]
            for f in fs:
                if f.upper().endswith('.SON'):
                    out.append(os.path.join(d, f))
    return sorted(out)


def load(roots, header_only=False):
    """Return (unique, corrupt, total): unique = list of (path, bytes).

    header_only=True also accepts truncated files that still contain one whole
    0x400-byte header with the right magic and table size."""
    seen, uniq, bad = {}, [], []
    paths = find_sons(roots)
    for p in paths:
        try:
            b = open(p, 'rb').read()
        except OSError as e:
            bad.append((p, str(e)))
            continue
        ok = (len(b) >= 0x1D40 and b[4:6] == b'\x06\x50'
              and struct.unpack('>I', b[0x400:0x404])[0] == 0x1D40)
        if not ok and header_only:
            ok = len(b) >= HDR and b[0:2] == b'\x3b\x9e' and b[4:6] == b'\x06\x50' \
                and len(b) < 0x1D40
        if not ok:
            bad.append((p, 'bad signature / too short (%d bytes)' % len(b)))
            continue
        h = hashlib.sha1(b).hexdigest()
        if h in seen:
            continue
        seen[h] = p
        uniq.append((p, b))
    return uniq, bad, len(paths)


def fmt_set(c, limit=12, width=2):
    items = sorted(c.items())
    s = ' '.join('%0*X(%d)' % (width, v, n) for v, n in items[:limit])
    if len(items) > limit:
        s += ' ... [%d distinct, max %0*X]' % (len(items), width, items[-1][0])
    return s


def u(b, off, size):
    return int.from_bytes(b[off:off + size], 'big')


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--roots', nargs='*', default=DEFAULT_ROOTS)
    ap.add_argument('--bytes', action='store_true', help='per-byte value sets 0x000-0x3FF')
    ap.add_argument('--words', action='store_true', help='per-word value sets 0x00-0x5F')
    ap.add_argument('--longs', action='store_true', help='per-long value sets 0x37C-0x3FF')
    ap.add_argument('--varying', action='store_true', help='only offsets with >1 value')
    ap.add_argument('--dump', help='OFF[:LEN] hex dump of that range for every file')
    ap.add_argument('--unclaimed', action='store_true',
                    help='bytes in UNKNOWN fields that vary across the corpus')
    ap.add_argument('--coverage', action='store_true', help='byte counts per confidence')
    ap.add_argument('--header-only', action='store_true',
                    help='also accept truncated files that hold a complete header')
    ap.add_argument('--ref', default=None, help='reference file (default: AUTOLOAD.SON if found)')
    a = ap.parse_args()

    files, bad, total = load(a.roots, a.header_only)
    print('# %d .SON found, %d unique valid, %d corrupt' % (total, len(files), len(bad)))
    for p, why in bad:
        print('#   corrupt: %s (%s)' % (p, why))
    ref = None
    for p, b in files:
        if (a.ref and p == a.ref) or (not a.ref and os.path.basename(p).upper() == 'AUTOLOAD.SON'
                                      and 'NOTATOR.321' in p):
            ref = b

    if a.dump:
        off, _, ln = a.dump.partition(':')
        off = int(off, 0); ln = int(ln, 0) if ln else 16
        for p, b in files:
            print('%-28s %s' % (os.path.basename(p)[:28], b[off:off + ln].hex(' ')))
        return

    if a.coverage or a.unclaimed:
        cov = coverage()
        if a.coverage:
            n = collections.Counter(c for c, _ in cov)
            print('CONFIRMED %d  INFERRED %d  UNKNOWN %d  (of %d)' % (n['C'], n['I'], n['U'], HDR))
        if a.unclaimed:
            for off in range(HDR):
                c = collections.Counter(b[off] for _, b in files)
                if cov[off][0] == 'U' and len(c) > 1:
                    print('%03X UNKNOWN but varies (%s): %s' % (off, cov[off][1], fmt_set(c)))
        return

    if a.words:
        for off in range(0, 0x60, 2):
            c = collections.Counter(u(b, off, 2) for _, b in files)
            if a.varying and len(c) == 1: continue
            print('%03X w ref=%s  %s' % (off, '%04X' % u(ref, off, 2) if ref else '?', fmt_set(c, 10, 4)))
    if a.longs:
        for off in range(0x37C, 0x400, 4):
            c = collections.Counter(u(b, off, 4) for _, b in files)
            if a.varying and len(c) == 1: continue
            print('%03X l ref=%s  %s' % (off, '%08X' % u(ref, off, 4) if ref else '?', fmt_set(c, 6, 8)))
    if a.bytes or not (a.words or a.longs):
        for off in range(HDR):
            c = collections.Counter(b[off] for _, b in files)
            if a.varying and len(c) == 1: continue
            print('%03X b ref=%s  %s' % (off, '%02X' % ref[off] if ref else '??', fmt_set(c)))


if __name__ == '__main__':
    main()
