#!/usr/bin/env python3
"""Corpus census of Notator SL .SON track blocks and events.

Model (see docs/re/03-tracks-events.md):
  * pointer table at 0x400: 0x650 big-endian u32 file offsets; an entry equal
    to entry[0] means "empty" (entry[0] is the empty-track template).
  * a block starts with a 0x2C-byte header (header byte +2 == 0x2C); other
    values of byte +2 (0xF5, 0xFF) mark non-event blocks.
  * after the header: 6-byte records.  byte0 bit7 clear = lead event record,
    byte0 bit7 set = extension record belonging to the preceding lead.
  * lead record: long0 & 0xFFFFF = position (origin 0x1E00), byte0 = data1,
    byte1 >> 4 = status nibble, word45: data2 = w >> 9, fl = (w >> 4) & 0x1F,
    channel nibble = w & 0xF.
  * terminator: lead record with position == 0xFFFFF (2 trailing stale bytes).

Usage:
  son_event_census.py [-v] [ROOT ...]      (default roots: the project corpus)
"""
import collections
import os
import struct
import sys

DEFAULT_ROOTS = [
    '/Users/wreiske/prj/notator/st',
    '/Users/wreiske/prj/notator/tools/notator-floppy/floppy_archive',
]
PTR_TABLE = 0x400
N_SLOTS = 0x650
DATA_START = PTR_TABLE + 4 * N_SLOTS      # 0x1D40
HDR = 0x2C
ORIGIN = 0x1E00
TERM = 0xFFFFF

STATUS_NAMES = {0: 'DELETED', 1: 'Pseudo1', 2: 'Pseudo2', 3: 'P_PATT', 4: 'P_FLAG',
                5: 'Pseudo5', 6: 'P_LEVEL', 7: 'P_USER', 8: 'NOTEOFF', 9: 'NOTE',
                10: 'P-Press', 11: 'Control', 12: 'Program', 13: 'C-Press',
                14: 'PitchWh', 15: 'SysExcl'}

# P_USER subtypes named by the program (CREATOR "~US" table) or handled by the
# engine dispatcher at NOTATOR 0x14264.
PUSER = {
    1: 'abs. Tempo', 2: 'rel. Tempo', 3: 'Mute Track', 4: 'Demute Track',
    5: 'RMG Fader 1', 6: 'RMG Fader 2', 7: 'RMG Fader 3', 8: 'RMG Fader 4',
    9: 'RMG Knob 1', 10: 'RMG Knob 2', 11: 'RMG Knob 3', 12: 'RMG Knob 4',
    16: 'HD-Volume', 17: 'HD-Prepare', 18: 'HD-Start', 19: 'HD-Stop',
    20: 'Load Song', 21: 'HuTouch Click', 22: 'HuTouch HIGH', 23: 'HuTouch LOW',
    24: 'reserved', 25: 'Switch DIN',
    31: 'arrange jump (engine)', 32: 'arrange jump (engine)',
    33: 'arrange jump (engine)', 34: 'arrange jump (engine)',
    50: 'Song Select', 55: 'Signature', 56: 'Repeat', 58: 'Guitar Chord',
    59: 'Chord', 60: 'Text', 61: 'Lyrics', 62: 'Dynamics', 63: 'Segno',
    64: 'Slur', 65: 'Crescendo/Line', 66: 'Trill', 67: 'Accent',
    68: 'repeat Bar', 69: 'mult. Rest', 70: 'spacing', 71: 'spacing',
    72: 'spacing', 73: 'Arpeggio', 74: 'Graphic Tempo', 75: 'Graphic Note',
    80: 'upper Clef', 81: 'lower Clef', 82: 'upper Key', 83: 'lower Key',
    84: 'Format Part', 85: 'Format Score', 100: 'Midi-Message',
    101: 'Switch MClock', 120: 'ignore Bytes', 122: 'CopyEvntToRec',
    125: '(engine 0x7d)', 126: 'E&WaitBytes&E', 127: 'Wait Bytes',
}


class Ev:
    __slots__ = ('off', 'raw', 'ext', 'pos', 'd1', 'st', 'w', 'd2', 'fl', 'ch')

    def __init__(self, off, raw):
        self.off = off
        self.raw = raw
        self.ext = []
        self.pos = struct.unpack('>I', raw[:4])[0] & 0xFFFFF
        self.d1 = raw[0]
        self.st = raw[1] >> 4
        self.w = struct.unpack('>H', raw[4:6])[0]
        self.d2 = self.w >> 9
        self.fl = (self.w >> 4) & 0x1F
        self.ch = self.w & 0xF


def ext_count(r):
    """3-bit significant-byte count stolen from bit7 of bytes 1, 4, 5."""
    return ((r[1] >> 7) << 2) | ((r[4] >> 7) << 1) | (r[5] >> 7)


def find_files(roots):
    out = []
    for root in roots:
        if os.path.isfile(root):
            out.append(root)
            continue
        for dp, _dn, fn in os.walk(root):
            for f in fn:
                if f.upper().endswith('.SON'):
                    out.append(os.path.join(dp, f))
    return sorted(out)


def rel(f):
    """Path shortened to its last three components (basenames collide)."""
    return '/'.join(f.split(os.sep)[-3:])


def blocks(d):
    pt = struct.unpack('>%dI' % N_SLOTS, d[PTR_TABLE:DATA_START])
    slots = collections.defaultdict(list)
    for i, p in enumerate(pt):
        slots[p].append(i)
    used = sorted(slots)
    out = []
    for k, p in enumerate(used):
        e = used[k + 1] if k + 1 < len(used) else len(d)
        out.append((p, e, slots[p]))
    return pt, out


def parse(d, p, e):
    """-> (lead events with .ext, terminator offset or None, orphan ext count)"""
    evs = []
    o = p + HDR
    orphan = 0
    while o + 6 <= e:
        r = d[o:o + 6]
        if r[0] & 0x80:
            if evs:
                evs[-1].ext.append(r)
            else:
                orphan += 1
        else:
            ev = Ev(o, r)
            if ev.pos == TERM:
                return evs, o, orphan
            evs.append(ev)
        o += 6
    return evs, None, orphan


def slot_class(slots):
    m = min(slots)
    return 'S%d' % m if m < 16 else 'T'


def documented(cls, ev):
    """Return None if (class, status, subtype) is explained, else a reason."""
    st = ev.st
    if st in (8, 9, 10, 11, 12, 13, 14, 15):
        return None
    if st == 0:
        return None if ev.d1 == 0x7F else 'status 0 without deleted marker'
    if st == 3:
        return None if cls in ('S3', 'S2') else 'P_PATT outside arrangement slot'
    if st in (4, 6):
        return None
    if st == 7:
        return None if ev.d1 in PUSER else 'P_USER subtype without name'
    return 'pseudo status %d has no handler/name' % st


def subtype(ev):
    """Census key within a status: data1 for pseudo events, '-' for MIDI."""
    if ev.st == 7:
        return ev.d1
    if ev.st == 0:
        return 'del' if ev.d1 == 0x7F else 'other'
    if ev.st in (4, 6):
        idx = ev.d1 | (((ev.raw[5] >> 1) & 7) << 7)
        return 'idx0' if idx == 0 else 'idx>0'
    if ev.st == 9:
        return 'on' if ev.d2 else 'off(vel0)'
    if ev.st in (1, 2, 5):
        return ev.d1
    return '-'


def main(argv):
    verbose = '-v' in argv
    roots = [a for a in argv if not a.startswith('-')] or DEFAULT_ROOTS
    C = collections.Counter
    files = find_files(roots)
    skipped = []
    nfiles = 0
    btypes = C()
    struct_issues = C()
    struct_ex = {}
    census = C()
    census_ex = {}
    extpat = collections.defaultdict(C)
    flstat = collections.defaultdict(C)
    undocumented = C()
    undoc_ex = {}
    hdr = collections.defaultdict(lambda: collections.defaultdict(C))
    order = C()
    order_ex = {}
    term_long = C()
    term_tail = C()
    arr = C()

    def issue(key, f, slot, extra=''):
        struct_issues[key] += 1
        struct_ex.setdefault(key, '%s slot %d %s' % (rel(f), slot, extra))

    for f in files:
        d = open(f, 'rb').read()
        if len(d) < DATA_START + HDR:
            skipped.append((f, len(d)))
            continue
        nfiles += 1
        pt, bl = blocks(d)
        if pt[0] != DATA_START:
            issue('ptr[0] != 0x1D40', f, 0, hex(pt[0]))
        for p, e, slots in bl:
            s0 = min(slots)
            cls = slot_class(slots)
            if p < DATA_START or p + HDR > len(d):
                issue('pointer out of range', f, s0, hex(p))
                continue
            bt = d[p + 2]
            btypes[(cls if cls != 'T' else 'T', bt)] += 1
            hcls = cls if bt == HDR else '%s/type%02X' % (cls, bt)
            for i in range(HDR):
                hdr[hcls][i][d[p + i]] += 1
            if bt != HDR:
                continue
            evs, t, orphan = parse(d, p, e)
            if orphan:
                issue('extension record before first lead', f, s0)
            if t is None:
                issue('no terminator', f, s0, hex(p))
            else:
                term_long[d[t:t + 4].hex()] += 1
                term_tail[d[t + 4:t + 6].hex()] += 1
                if t + 6 != e:
                    issue('bytes after terminator', f, s0, '%d bytes' % (e - t - 6))
            # ---- event census
            for ev in evs:
                k = (cls, ev.st, subtype(ev))
                census[k] += 1
                census_ex.setdefault(k, '%s@0x%x' % (rel(f), ev.off))
                extpat[k][tuple(ext_count(x) for x in ev.ext)[:4]] += 1
                flstat[k][ev.fl] += 1
                for x in ev.ext:
                    if ext_count(x) == 0:
                        issue('ext record with count 0 [%s status %X]' % (cls, ev.st),
                              f, s0, hex(ev.off))
                why = documented(cls, ev)
                if why:
                    undocumented[(k, why)] += 1
                    undoc_ex.setdefault((k, why), '%s@0x%x %s' % (
                        rel(f), ev.off, ev.raw.hex()))
            # ---- ordering invariants
            i1 = i2 = 0
            for a, b in zip(evs, evs[1:]):
                if b.pos < a.pos:
                    i1 += 1
                    order_ex.setdefault((cls, 'I1'), '%s@0x%x' % (rel(f), b.off))
                elif b.pos == a.pos and b.st in (9, 4) and a.d1 > b.d1:
                    i2 += 1
                    order_ex.setdefault((cls, 'I2'), '%s@0x%x' % (rel(f), b.off))
            order[(cls, 'blocks')] += 1
            order[(cls, 'pairs')] += max(0, len(evs) - 1)
            if i1:
                order[(cls, 'I1 blocks')] += 1
                order[(cls, 'I1 pairs')] += i1
            if i2:
                order[(cls, 'I2 blocks')] += 1
                order[(cls, 'I2 pairs')] += i2
            # ---- note pairing (same key + channel nibble, LIFO)
            openn = C()
            un = 0
            for ev in evs:
                if ev.st == 9 and ev.d2:
                    openn[(ev.d1, ev.ch)] += 1
                elif ev.st == 8 or ev.st == 9:
                    if openn[(ev.d1, ev.ch)] > 0:
                        openn[(ev.d1, ev.ch)] -= 1
                    else:
                        un += 1
            hang = sum(openn.values())
            if un:
                order[(cls, 'unmatched note-off blocks')] += 1
                order[(cls, 'unmatched note-offs')] += un
            if hang:
                order[(cls, 'unterminated note blocks')] += 1
                order[(cls, 'unterminated notes')] += hang
            early = sum(1 for ev in evs if ev.pos < ORIGIN)
            if early:
                order[(cls, 'events before origin 0x1E00')] += early
            # ---- arrangement list structure (slot 3)
            if cls == 'S3':
                for ev in evs:
                    if ev.st != 3:
                        arr['non-P_PATT lead in slot 3'] += 1
                        continue
                    arr['entries'] += 1
                    arr['ext records = %d' % len(ev.ext)] += 1
                    arr['chain %s' % 'abcd'[ev.ch & 3]] += 1
                    arr['transpose %+d' % (ev.d2 - 0x3F)] += 1

    out = sys.stdout.write
    out('== corpus ==\n')
    out('files found %d, parsed %d, skipped %d\n' % (len(files), nfiles, len(skipped)))
    for f, n in skipped:
        out('  SKIP %s (%d bytes)\n' % (f, n))
    out('\n== blocks by (slot class, header byte +2) ==\n')
    for k, n in sorted(btypes.items(), key=str):
        out('  %-4s type 0x%02X  %d\n' % (k[0], k[1], n))
    out('\n== structural issues ==\n')
    for k, n in sorted(struct_issues.items()):
        out('  %-40s %6d  e.g. %s\n' % (k, n, struct_ex[k]))
    out('\n== terminator ==\n')
    out('  long: %s\n' % dict(term_long.most_common()))
    out('  trailing 2 bytes: %d distinct; top %s\n' % (len(term_tail), term_tail.most_common(8)))
    out('\n== event census (slot class, status, subtype) ==\n')
    for k in sorted(census, key=lambda k: (k[0], k[1], str(k[2]))):
        cls, st, sub = k
        name = STATUS_NAMES[st]
        if st == 7:
            name += ' %s' % PUSER.get(sub, '?')
        ep = ', '.join('%s:%d' % ('+'.join(map(str, p)) or 'none', n)
                       for p, n in extpat[k].most_common(4))
        fl = ', '.join('%d:%d' % x for x in flstat[k].most_common(3))
        out('  %-4s %X %-10s %8d  %-28s ext[%s] fl[%s]  e.g. %s\n' % (
            cls, st, sub, census[k], name, ep, fl, census_ex[k]))
    out('\n  distinct combinations: %d   (catalogue: 16 status nibbles, %d P_USER subtypes)\n'
        % (len(census), len(PUSER)))
    out('\n== UNDOCUMENTED / unexplained combinations ==\n')
    for (k, why), n in sorted(undocumented.items(), key=str):
        out('  %-4s %X %-8s %6d  %s  e.g. %s\n' % (k[0], k[1], k[2], n, why, undoc_ex[(k, why)]))
    out('  total unexplained combinations: %d (events: %d)\n' % (
        len(undocumented), sum(undocumented.values())))
    out('\n== ordering / pairing ==\n')
    out('  I1: position non-decreasing.  I2: at equal position a NOTE/P_FLAG is not\n'
        '      preceded by a record with larger byte0 (what the sort routine produces).\n')
    for k, n in sorted(order.items(), key=str):
        ex = order_ex.get((k[0], k[1][:2]), '') if k[1][:1] == 'I' else ''
        out('  %-4s %-32s %8d  %s\n' % (k[0], k[1], n, ex))
    out('\n== arrangement list (slot 3) ==\n')
    for k, n in sorted(arr.items()):
        out('  %-28s %d\n' % (k, n))
    out('\n== header byte distributions (per slot class) ==\n')
    for hcls in sorted(hdr):
        out(' [%s]\n' % hcls)
        for i in range(HDR):
            c = hdr[hcls][i]
            top = ' '.join('%02x:%d' % x for x in c.most_common(None if verbose else 8))
            out('   +0x%02X  %3d distinct  %s\n' % (i, len(c), top))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
