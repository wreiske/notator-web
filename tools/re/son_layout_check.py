#!/usr/bin/env python3
"""Validate the Notator SL .SON file-level layout documented in
docs/re/01-file-layout.md against a corpus of real files.

Every byte of every file is assigned to exactly one region:

    0x0000-0x03FF  parameter header            (fixed 0x400)
    0x0400-0x1D3F  slot table, 0x650 BE longs  (fixed 0x1940)
    0x1D40-EOF     heap: contiguous blocks, each owned by one slot value

Block extents are NOT taken from pointer differences.  Each block's size is
derived from its own contents using the rule the program itself uses, and
the walk must then land exactly on another slot-table value.  Blocks whose
contents do not obey their rule are listed as exceptions (and only then is
the pointer-delimited extent used, so the walk can continue).

Usage:  son_layout_check.py [-v] [--all] [file-or-dir ...]
        (--all also scans st/hatari_work, which is skipped by default)
Exit status 0 if every valid file is fully accounted for by the rules
(block-level exceptions and orphan blocks are listed but do not fail the run).
"""
import collections
import hashlib
import math
import os
import struct
import sys

DEFAULT_ROOTS = [
    "/Users/wreiske/prj/notator/st",
    "/Users/wreiske/prj/notator/tools/notator-floppy/floppy_archive",
]

HDR_SIZE = 0x400
NSLOTS = 0x650
TABLE_END = HDR_SIZE + 4 * NSLOTS          # 0x1D40
TRK_HDR = 0x2C
EMPTY_BLOCK = TRK_HDR + 6                  # 0x32
MAGIC = 0x3B9E

# slot 7 ("setup"/notation block) total sizes incl. 0x2C header and 6-byte end mark
SETUP_SIZES = (0x1EAA, 0x39D0, 0x39EE)
# printer adaptation block (docs/re/01-file-layout.md section 3.4)
PRT_NATIVE = 0x2C + 0x198 + 6              # 458: header + data + end mark
# 464 = 312-byte .PRT + appended 00 0F FF FF xx xx + 0x92 bytes inserted by 0x2b0fc
# 470 = 464-byte .PRT + appended 00 0F FF FF xx xx (0x19562)
# For 464/470 only the trailing import mark is tested here.
PRT_SIZES = (PRT_NATIVE, 312 + 6 + 0x92, 0x1D0 + 6)


def u32(d, o):
    return struct.unpack_from(">I", d, o)[0]


def u16(d, o):
    return struct.unpack_from(">H", d, o)[0]


def is_end_mark(d, o):
    """CREATOR.RSC 0x18116 / 0x18340: (long & 0x800FFFFF) >= 0x000FFFFF, signed."""
    if o + 4 > len(d):
        return False
    v = u32(d, o) & 0x800FFFFF
    return v == 0x000FFFFF          # bit 31 set => negative => never an end mark


def key_ok(x):
    """CREATOR.RSC 0x4009C: x == r*(r+1) and popcount16(r+1) == 7."""
    r = math.isqrt(x)
    if r * (r + 1) != x:
        return False
    return bin((r + 1) & 0xFFFF).count("1") == 7


def walk_events(d, start, limit):
    """Return offset just past the first end mark at 6-byte stride, or None."""
    p = start + TRK_HDR
    while p + 6 <= limit:
        if is_end_mark(d, p):
            return p + 6
        p += 6
    return None


class Result:
    def __init__(self, path):
        self.path = path
        self.regions = []        # (start, end, kind)
        self.problems = []       # fatal: layout rule violated at file level
        self.exceptions = []     # block-level rule violations (corrupt blocks)
        self.notes = []
        self.stats = collections.Counter()
        self.info = {}


def check(path, d):
    r = Result(path)
    n = len(d)
    if n < TABLE_END + 2 * EMPTY_BLOCK:
        r.problems.append("too short to be a song (%d bytes)" % n)
        return r

    # ---- header ---------------------------------------------------------
    r.regions.append((0, HDR_SIZE, "header"))
    if u16(d, 0) != MAGIC:
        r.problems.append("word 0x00 = %04X, expected 3B9E" % u16(d, 0))
    if u16(d, 4) != NSLOTS:
        r.problems.append("word 0x04 = %04X, expected 0650" % u16(d, 4))
    key = u32(d, 0x3DC)
    if not key_ok(key):
        r.problems.append("long 0x3DC = %08X fails the 0x4009C key test" % key)
    r.info["serial"] = u16(d, 2)
    r.info["key"] = key
    r.info["l3d8"] = u32(d, 0x3D8)

    # ---- slot table -----------------------------------------------------
    r.regions.append((HDR_SIZE, TABLE_END, "slot table"))
    T = struct.unpack_from(">%dI" % NSLOTS, d, HDR_SIZE)
    if T[0] != TABLE_END:
        r.problems.append("slot[0] = %X, expected 1D40" % T[0])
    if T[1] + EMPTY_BLOCK != n:
        r.problems.append("slot[1]+0x32 = %X != file length %X" % (T[1] + EMPTY_BLOCK, n))
    owners = collections.defaultdict(list)
    for s, t in enumerate(T):
        owners[t].append(s)
        if t < TABLE_END or t > T[1] or (t & 1):
            r.problems.append("slot[%d] = %X out of range/odd" % (s, t))
    for t, sl in owners.items():
        if t != T[0] and len(sl) > 1:
            r.problems.append("slots %s share block %X" % (sl, t))
    if r.problems:
        return r
    starts = sorted(owners)
    nxt = dict(zip(starts, starts[1:] + [n]))

    # ---- heap -----------------------------------------------------------
    p = TABLE_END
    visited = 0
    order = []
    pending_orphans = []
    while p < n:
        if p not in owners:
            r.problems.append("walk reached %X which no slot points to" % p)
            break
        slots = owners[p]
        slot = slots[0]
        ptr_end = nxt[p]
        hl = d[p + 2]
        size = None
        kind = None

        if p == T[1]:
            kind = "slot1 end sentinel"
            size = EMPTY_BLOCK
            if p + size != n:
                r.problems.append("sentinel does not end at EOF")
            if not is_end_mark(d, p + TRK_HDR):
                r.exceptions.append((slot, p, "sentinel body is not an end mark: %s" % d[p + 0x2C:p + 0x32].hex()))
            r.stats["sentinel_hdr_eq_slot0"] += d[p:p + TRK_HDR] == d[T[0]:T[0] + TRK_HDR]
            r.stats["sentinel_tail_" + d[p + 0x30:p + 0x32].hex()] += 1
        elif slot == 7 and len(slots) == 1:
            kind = "slot7 setup"
            ver = d[p + TRK_HDR + 0xFF] if p + TRK_HDR + 0xFF < n else None
            cands = [s for s in SETUP_SIZES if p + s == ptr_end and is_end_mark(d, p + s - 6)]
            # version byte 1 <=> small layout
            cands = [s for s in cands if (s == 0x1EAA) == (ver == 1)]
            if hl != 0xF5:
                r.exceptions.append((slot, p, "slot 7 header byte 2 = %02X, expected F5" % hl))
            if len(cands) == 1:
                size = cands[0]
            else:
                r.exceptions.append((slot, p, "slot 7 size not one of %s (ver=%s, ptr extent %d)" % (
                    [hex(s) for s in SETUP_SIZES], ver, ptr_end - p)))
            r.info["setup"] = (size, ver)
        else:
            is_prt = (slot == 6 and len(slots) == 1) or hl == 0xFF
            ev_end = None if is_prt else walk_events(d, p, ptr_end)
            if not is_prt and hl != TRK_HDR:
                r.exceptions.append((slot, p, "track header length byte = %02X, expected 2C" % hl))
            # A slot's extent may be followed by orphaned (unreferenced) but
            # well-formed track blocks: trap 0x17 re-points a slot at the
            # sentinel without freeing what it pointed to before.
            orphans = []
            q = ev_end
            # Import artefact (CREATOR 0x19562): the file loader appends a
            # second end mark 00 0F FF FF xx xx after the imported image.
            extra = 0
            while q is not None and q + 6 <= ptr_end and u32(d, q) == 0x000FFFFF:
                q += 6
                extra += 1
            if extra:
                ev_end = q
                r.stats["extra_end_marks"] += extra
                r.notes.append("slot %d block 0x%X carries %d appended import end mark(s)" % (slot, p, extra))
            while q is not None and q < ptr_end:
                e = walk_events(d, q, ptr_end) if (q + EMPTY_BLOCK <= ptr_end and d[q + 2] == TRK_HDR) else None
                if e is None:
                    orphans = None
                    break
                orphans.append((q, e))
                q = e
            if ev_end is not None and orphans is not None and q == ptr_end:
                kind = "empty template (slot 0)" if p == T[0] else "track"
                size = ev_end - p
                r.stats["endmark_" + d[ev_end - 6:ev_end - 2].hex()] += 1
                r.stats["endtail_zero" if d[ev_end - 2:ev_end] == b"\0\0" else "endtail_nonzero"] += 1
                for (oa, ob) in orphans:
                    pending_orphans.append((oa, ob))
                    r.notes.append("orphan (unreferenced) track block 0x%X-0x%X after slot %d, name %r" % (
                        oa, ob, slot, d[oa + 0x16:oa + 0x1E]))
            else:
                # printer adaptation layout (slot 6, or slot 2 = undo copy of one)
                c = [s for s in PRT_SIZES if p + s == ptr_end and is_end_mark(d, p + s - 6)
                     and (s == PRT_NATIVE or u32(d, p + s - 6) == 0x000FFFFF)]
                if (is_prt or slot == 2) and len(c) == 1:
                    size = c[0]
                    kind = "printer adaptation (slot %d)" % slot
                    r.info.setdefault("prt", []).append((slot, size, hl))
                else:
                    why = ("no end mark at 6-byte stride inside the pointer extent" if ev_end is None else
                           "first end mark ends at +%d, remainder is not well-formed orphan blocks" % (ev_end - p))
                    r.exceptions.append((slot, p, "%s; pointer extent is %d bytes (%s)" % (
                        why, ptr_end - p,
                        "0x2C+6k" if (ptr_end - p - TRK_HDR) % 6 == 0 else "NOT 0x2C+6k")))

        if size is None:               # fall back so the walk can continue
            size = ptr_end - p
            kind = "UNEXPLAINED block (slot %d)" % slot
            r.stats["bytes_fallback"] += size
        r.regions.append((p, p + size, kind))
        for (oa, ob) in pending_orphans:
            r.regions.append((oa, ob, "orphan track block"))
            r.stats["kind_orphan track block"] += 1
            r.stats["bytes_orphan"] += ob - oa
            size += ob - oa
        del pending_orphans[:]
        if p + size != ptr_end:
            r.problems.append("block %X (slot %d): rules give %d bytes but next slot value is at +%d" % (
                p, slot, size, ptr_end - p))
        r.stats["blocks"] += 1
        r.stats["kind_" + kind.split(" (")[0]] += 1
        if p != T[0] and p != T[1]:
            order.append(slot)
        visited += 1
        p += size

    if visited != len(starts) and not r.problems:
        r.problems.append("walk visited %d blocks, table names %d" % (visited, len(starts)))

    # ---- coverage -------------------------------------------------------
    pos = 0
    for a, b, _k in r.regions:
        if a != pos:
            r.problems.append("gap/overlap at %X..%X" % (pos, a))
        pos = b
    if pos != n and not r.problems:
        r.problems.append("coverage ends at %X, file length %X" % (pos, n))

    r.info["order"] = order
    pat = [x for x in order if x >= 16]
    r.info["order_sorted"] = pat == sorted(pat)
    r.info["nslots_used"] = len(order)
    return r


def collect(args, include_work=False):
    out = []
    for a in args:
        if os.path.isdir(a):
            for root, dirs, files in os.walk(a):
                if not include_work:
                    # emulator scratch area: files there are being written by
                    # live Hatari runs and are not a stable corpus
                    dirs[:] = [x for x in dirs if x != "hatari_work"]
                for f in files:
                    if f.upper().endswith(".SON"):
                        out.append(os.path.join(root, f))
        else:
            out.append(a)
    return sorted(out)


def main(argv):
    verbose = "-v" in argv
    args = [a for a in argv if not a.startswith("-")]
    files = collect(args or DEFAULT_ROOTS, include_work=bool(args) or "--all" in argv)
    seen = {}
    total = collections.Counter()
    stats = collections.Counter()
    setups = collections.Counter()
    prts = collections.Counter()
    serials = collections.Counter()
    exceptions = []
    bad = []
    order_sorted = 0
    for f in files:
        d = open(f, "rb").read()
        total["files"] += 1
        h = hashlib.md5(d).hexdigest()
        if h in seen:
            total["duplicates"] += 1
            continue
        seen[h] = f
        r = check(f, d)
        if r.problems and len(d) < TABLE_END + 2 * EMPTY_BLOCK:
            total["invalid (truncated/empty)"] += 1
            print("INVALID  %s: %s" % (f, r.problems[0]))
            continue
        total["unique valid"] += 1
        total["bytes"] += len(d)
        stats.update(r.stats)
        if "setup" in r.info:
            setups[r.info["setup"]] += 1
        else:
            setups["(no slot 7 block)"] += 1
        for x in r.info.get("prt", []):
            prts[x] += 1
        serials[(r.info.get("serial"), r.info.get("key"))] += 1
        order_sorted += bool(r.info.get("order_sorted"))
        if r.problems:
            bad.append(r)
            print("FAIL     %s" % f)
            for pr in r.problems:
                print("           " + pr)
        elif r.exceptions:
            print("EXCEPT   %s" % f)
        elif verbose:
            print("ok       %s  (%d bytes, %d blocks)" % (f, len(d), r.stats["blocks"]))
        for note in r.notes:
            print("NOTE     %s: %s" % (f, note))
        for s, p, why in r.exceptions:
            exceptions.append((f, s, p, why))
            print("           slot %d (pattern %s) block @0x%X: %s" % (
                s, ("%d track %d" % ((s - 16) // 16 + 1, (s - 16) % 16 + 1)) if s >= 16 else "-", p, why))
        if verbose:
            for a, b, k in r.regions:
                if k.startswith("UNEXPLAINED"):
                    print("           0x%06X-0x%06X %s" % (a, b, k))

    print()
    print("== summary ==")
    for k in ("files", "duplicates", "invalid (truncated/empty)", "unique valid", "bytes"):
        print("%-28s %d" % (k, total[k]))
    fb = stats["bytes_fallback"]
    print("%-28s %d" % ("files failing file-level layout", len(bad)))
    print("%-28s %d in %d files" % ("block-level exceptions", len(exceptions), len({e[0] for e in exceptions})))
    print("%-28s %d of %d (%.4f%%)" % ("bytes explained by rules", total["bytes"] - fb, total["bytes"],
                                      100.0 * (total["bytes"] - fb) / max(1, total["bytes"])))
    print("%-28s %d" % ("bytes in unexplained blocks", fb))
    print("%-28s %d" % ("bytes in orphan blocks", stats["bytes_orphan"]))
    print("blocks:", {k[5:]: v for k, v in sorted(stats.items()) if k.startswith("kind_")})
    print("end-mark long:", {k[8:]: v for k, v in sorted(stats.items()) if k.startswith("endmark_")})
    print("2 bytes after end mark: zero=%d nonzero=%d" % (stats["endtail_zero"], stats["endtail_nonzero"]))
    print("sentinel header == slot-0 header in %d files" % stats["sentinel_hdr_eq_slot0"])
    print("slot 7 (size, version byte):", dict(setups))
    print("printer blocks (slot, size, hdr byte 2):", dict(prts))
    print("(serial word 2, key long 0x3DC):", {("%04X" % a, "%08X" % b): c for (a, b), c in serials.items()})
    print("appended import end marks: %d" % stats["extra_end_marks"])
    print("files whose pattern-track blocks (slot >= 16) lie in ascending slot order: %d of %d" % (
        order_sorted, total["unique valid"]))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
