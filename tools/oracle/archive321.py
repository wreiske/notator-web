#!/usr/bin/env python3
"""Compare timing, event processing and notation commands across an archive."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess

from check321 import ROOT, RUST, scratch_dir
from sequence321 import capture

TOOL = RUST / 'target/debug/examples/archive_timing'
SWEEPS = {'all-adaptive': 8, 'all-preset': 18, 'all-grid': 60, 'all-user': 16, 'all-dynamic': 16}


def expand(name):
    if name not in SWEEPS:
        return [name]
    base = name.removeprefix('all-')
    return [base, *(f'{base}+{i}' for i in range(1, SWEEPS[name]))]


def check(root, work, suite, reuse, n):
    orig = root / f'{n:03}.out.SON'
    source = work / f'{n:03}.off.out.SON' if suite == 'restore' else orig
    prefix = work / f'{n:03}.{suite}'
    before = Path(f'{prefix}.in.SON')
    saved = Path(f'{prefix}.out.SON')
    stamp = Path(f'{prefix}.stamp')
    def inspect(*more):
        return json.loads(subprocess.check_output([TOOL, source, suite, str(n), orig, before, *more]))
    if suite == 'restore' and not source.exists():
        if json.loads(subprocess.check_output([TOOL, orig, 'off', str(n), orig]))['plan']:
            raise ValueError('Restore requires an Off capture first')
        return None
    initial = inspect()
    plan = initial['plan']
    if not plan:
        return None
    steps = []
    for slot, old, value, mode in plan:
        if suite == 'normalize':
            steps.append((0x19f0e, [slot, -2], [], []))
        elif suite in ('transform', 'delete', 'transcopy'):
            # C:32d94 receives D0=slot, D1=0 for the whole track and
            # A0=model (here in the Fast Transform temporary buffer).
            block = 0x4b3ea
            params = initial['settings'][str(slot)]
            fields = [(block + 2*i, params[i:i+8]) for i in range(0, len(params), 8)]
            editor = [(0x4b16c, 1), (0x4ba6a, slot)] if suite == 'transcopy' else []
            steps.append((0x32d94, [slot, 0, ('a0', block)], [], [*editor, *fields]))
        elif initial['settings']:
            # Hatari splits long lines. Keep each debugger write <= 16 bytes.
            params = initial['settings'][str(slot)]
            address, block, extra = ((0x3b092, 0x4bf42, []) if suite == 'attrs' else
                                     (0x2ed00, 0x4b92c, [(0x4b856, mode)]))
            fields = [(block + 2*i, params[i:i+8]) for i in range(0, len(params), 8)]
            steps.append((address, [slot, ('a0', block)], [], [*extra, *fields]))
        elif suite.split('+')[0] == 'dynamic':
            # C:10208 encodes the selected slot from two screen fields.
            # Use the Dynamic command itself, including its Undo copy.
            steps.append((0x3231e, [], [], [(0x4b89e, [slot % 16, slot // 16 - 1])]))
        elif value < 0 or suite == 'saved-groove' or suite.split('+')[0] == 'user':
            steps.append((0x323ca, [], [slot, value], []))
        else:
            steps.append((0x30b62, [slot, old, value], [], [(0x4b856, mode)]))
    digest = hashlib.sha256(before.read_bytes() + json.dumps(steps).encode()).hexdigest()
    if not (reuse and saved.is_file() and stamp.is_file() and stamp.read_text() == digest):
        stamp.unlink(missing_ok=True)
        capture(before, saved, steps, [(0x3c7a8, 0x3c7ae, 1)])
        stamp.write_text(digest)
    measured = inspect(saved, f'{prefix}.rust.SON')
    assert measured['plan'] == plan
    return dict(file=n, tracks=len(plan), notes=measured['notes'], diffs=measured['diffs'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pairs', type=Path, default=ROOT/'tmp/parity/resave')
    parser.add_argument('--work', type=Path, default=ROOT/'tmp/parity/archive')
    parser.add_argument('--jobs', type=int, default=2)
    parser.add_argument('--only', type=int, nargs='+')
    parser.add_argument('--reuse', action='store_true')
    parser.add_argument('suites', nargs='+', choices=['off', 'restore', 'reapply', 'saved-groove', *SWEEPS, 'user', 'dynamic', 'adaptive', 'grid', 'preset', 'normalize', 'process-grid', 'mix', 'range', 'attrs', 'transform', 'delete', 'transcopy'])
    args = parser.parse_args()
    work = scratch_dir(args.work, 'timing')
    subprocess.run(['cargo', 'build', '--manifest-path', RUST/'Cargo.toml', '--locked',
                    '--example', 'archive_timing'], check=True)
    numbers = args.only or sorted(int(p.name.split('.')[0]) for p in args.pairs.glob('*.out.SON'))
    if not numbers:
        parser.error('Run check321.py to prepare song pairs first')
    if args.jobs < 1:
        parser.error('--jobs must be positive')
    if len(set(numbers)) != len(numbers) or any(n < 0 for n in numbers):
        parser.error('Use unique, non-negative song numbers')
    failed = 0
    suites = dict.fromkeys(s for name in args.suites for s in expand(name))
    for suite in suites:
        rows = []
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            for index, out in enumerate(pool.map(
                    lambda n: check(args.pairs, work, suite, args.reuse, n), numbers)):
                if out:
                    rows.append(out)
                    if out['diffs']:
                        print(suite, out['file'], 'differences', len(out['diffs']), out['diffs'][0], flush=True)
                if (index+1) % 20 == 0:
                    print(suite, index+1, '/', len(numbers), flush=True)
        (work / f'{suite}.json').write_text(json.dumps(rows, indent=2)+'\n')
        tracks = sum(r['tracks'] for r in rows)
        notes = sum(r['notes'] for r in rows)
        diff = sum(len(r['diffs']) for r in rows)
        failed += diff
        print(f'{suite}: {len(rows)} files, {tracks} tracks, {notes} note-ons, {diff} differing tracks', flush=True)
    if failed:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
