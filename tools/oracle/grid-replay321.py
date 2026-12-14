#!/usr/bin/env python3
"""Reapply each saved grid to its own 3.21 Off result in that same mode."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from check321 import run_original, scratch_dir
from edits321 import track


def jobs(source, work, reuse):
    kind = (source / '.notator-oracle').read_text()
    if kind not in ('Quantize Off', 'Undo offsets'):
        raise ValueError('Use the output of offsets321.py')
    for path in sorted(source.glob('*.in.SON')):
        data = path.read_bytes()
        slot = 36 if kind == 'Quantize Off' else int.from_bytes(data[0x24:0x26], 'big')
        offset = track(data, slot)
        index = data[offset + 4]
        if index >= 10 or data[offset + 8]:
            continue
        for mode in range(6):
            name = path.name.replace('.in.SON', f'-mode{mode}')
            before = source / (name + '.SON')
            off = before.read_bytes()
            assert off[track(off, slot) + 4] == 10
            after = work / (name + '.SON')
            meta = work / (name + '.sha256')
            key = sha256(data + off).hexdigest()
            if reuse and after.is_file() and meta.is_file() and meta.read_text() == key:
                continue
            yield before, after, slot, index, mode, meta, key


def capture(job):
    before, after, slot, index, mode, meta, key = job
    run_original(before, after, 'C:0x30b62', '--reg', f'd0={slot}',
                 '--reg', 'd1=10', '--reg', f'd2={index}',
                 '--mem', f'C:0x4b856={mode:04x}')
    meta.write_text(key)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('work', type=Path)
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    parser.add_argument('--reuse', action='store_true')
    args = parser.parse_args()
    target = scratch_dir(args.work, 'Grid replay')
    pending = list(jobs(args.source, target, args.reuse))
    print(f'Capturing {len(pending)} grid replays', flush=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as workers:
        for n, _ in enumerate(workers.map(capture, pending), 1):
            if n % 100 == 0 or n == len(pending):
                print(f'{n}/{len(pending)}', flush=True)
