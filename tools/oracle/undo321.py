#!/usr/bin/env python3
"""Capture the original Track Undo service once and twice on local 3.21 saves."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from check321 import scratch_dir
from sequence321 import capture


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("resave", type=Path)
    parser.add_argument("work", type=Path)
    parser.add_argument("--jobs", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    work = scratch_dir(args.work, "Track Undo")
    jobs = []
    for song in sorted(args.resave.glob("*.out.SON")):
        data = song.read_bytes()
        slot = int.from_bytes(data[0x24:0x26], "big")
        if not 32 <= slot < 1616:
            continue
        stem = song.name.removesuffix(".out.SON")
        before = work / f"{stem}.in.SON"
        first, second = (work / f"{stem}.{s}.SON" for s in ("undo", "redo"))
        if not before.is_file() or before.read_bytes() != data:
            for path in (first, second):
                path.unlink(missing_ok=True)
            before.write_bytes(data)
        for calls, path in enumerate((first, second), start=1):
            if not args.reuse or not path.is_file():
                jobs.append((before, path, calls))

    def swap(job):
        before, after, calls = job
        # C:110cc..110d4 passes two words to the trap #8 wrapper.
        capture(before, after, [(0x4227c, (), (0x0c, 0x6100), ())] * calls)

    print(f"Capturing {len(jobs)} Undo and Redo saves", flush=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for n, _ in enumerate(pool.map(swap, jobs), start=1):
            if n % 25 == 0 or n == len(jobs):
                print(f"{n}/{len(jobs)}", flush=True)


if __name__ == "__main__":
    main()
