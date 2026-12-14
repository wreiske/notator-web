#!/usr/bin/env python3
"""Try the grid saved in the opposite take, in both directions on 3.21.

Use the synthetic groove suite or the paired Undo inputs from offsets321.py.
All inputs, including the local Undo pointer swaps, stay in the work directory.
"""
import argparse
import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from check321 import run_original, scratch_dir
from edits321 import track


def commands(before, after, slot):
    # Include unchanged controls in this test. Use the saved settings of
    # the source song. Never transfer a template or assume an OS random seed.
    start, end = track(before, slot), track(after, slot)
    old, index = before[start + 4], after[end + 4]
    prev = int.from_bytes(before[start+8:start+9], 'big', signed=True)
    groove = int.from_bytes(after[end+8:end+9], 'big', signed=True)
    if index <= 18:
        for mode in (range(6) if index <= 10 else [1]):
            yield ('q' + str(index) + 'm' + str(mode),
                   ['C:0x30b62', '--reg', f'd0={slot}', '--reg', f'd1={old}',
                    '--reg', f'd2={index}', '--mem', f'C:0x4b856={mode:04x}',
                    '--skip', 'C:0x3c7a8,C:0x3c7ae,1'])
    if -18 <= groove <= 16 and (groove or prev):
        yield ('g' + str(groove),
               ['C:0x323ca', '--stack', f'w:{slot}', '--stack', f'w:{groove}',
                '--mem', 'C:0x4b856=0001'])
    # C:32336 remembers a nonzero groove. With no selection it uses
    # the most recent one. Test the user slot seen on the other track.
    if 1 <= (prev or groove) <= 16:
        cmd = ['C:0x3231e', '--skip', f'C:0x32322,C:0x32328,{slot}',
               '--skip', f'C:0x32382,C:0x32388,{slot}']
        if not prev:
            cmd.extend(['--mem', f'C:0x463f6={groove:04x}'])
        yield 'dynamic', cmd
    yield ('fix', ['C:0x309d6', '--reg', f'd0={slot}'])


def examples(folder, undo):
    for src in sorted(folder.glob('*.in.SON')):
        if '-restore.' in src.name:
            continue
        before = src.read_bytes()
        if undo:
            now = bytearray(before)
            slot = int.from_bytes(now[0x24:0x26], 'big')
            if not 32 <= slot < 1616:
                raise ValueError('Invalid Undo destination')
            # Physical ownership swap N:17086, leaving the heap untouched.
            x, y = 1024 + 4 * slot, 1024 + 4 * 2
            now[x:x+4], now[y:y+4] = now[y:y+4], now[x:x+4]
            current, backup = before, bytes(now)
        else:
            slot = 36
            current = src.with_name(src.name.replace('.in.', '.out.')).read_bytes()
            backup = before
        for side, (a, b) in enumerate([(backup, current), (current, backup)]):
            yield src.name, slot, side, a, b


def switches(folder):
    # Vary the initial selection independently of the edit. These are
    # additional pairs, derived from captures rather than new song data.
    for scale in (1, 2):
        for v in (0, 1, 2, 3):
            for kind, value, arg in (('groove', 1, 0), ('groove', 16, 0),
                                     ('dynamic', 1, 15), ('groove', -4, 0)):
                if value < 0 and v >= 2:
                    continue
                key = f'{scale}-{v}-{kind}-{value}-{arg}'
                prior = bytearray((folder / f'{key}.in.SON').read_bytes())
                now = (folder / f'{key}.out.SON').read_bytes()
                prior[track(prior, 36) + 8] = 0
                yield key + '.in.SON', 36, 0, bytes(prior), now
                yield key + '.in.SON', 36, 1, now, bytes(prior)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('work', type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--undo', action='store_true')
    modes.add_argument('--switches', action='store_true')
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    parser.add_argument('--reuse', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    work = scratch_dir(args.work, 'take-replay')
    jobs, lines = {}, []
    inputs = switches(args.inputs) if args.switches else examples(args.inputs, args.undo)
    for name, slot, side, a, b in inputs:
        h = hashlib.sha256(a).hexdigest()
        start = work / f'{h}.SON'
        if not start.exists():
            start.write_bytes(a)
        elif start.read_bytes() != a:
            raise ValueError('Changed input')
        for command, runner in commands(a, b, slot):
            # C:323ca is called after the editor writes header byte 8.
            # The input for other commands keeps its current selection.
            src, prefix = start, h
            if command.startswith('g'):
                off = track(a, slot) + 8
                if a[off] != int(command[1:]) % 256:
                    changed = bytearray(a)
                    changed[off] = int(command[1:]) % 256
                    prefix = hashlib.sha256(changed).hexdigest()
                    src = work / f'{prefix}.SON'
                    src.write_bytes(changed)
            key = hashlib.sha256((prefix + repr(runner)).encode()).hexdigest()
            lines.append(f'{name} {slot} {side} {command} {h} {key}')
            dest = work / f'{key}.out.SON'
            if not args.reuse or not dest.exists():
                jobs[key] = src, dest, runner
    (work / 'cases.txt').write_text('\n'.join(lines) + '\n')

    def run_job(job):
        src, dest, runner = job
        run_original(src, dest, *runner)

    print(f'{len(lines)} cases, capturing {len(jobs)} distinct edits', flush=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        for n, _ in enumerate(pool.map(run_job, jobs.values()), start=1):
            if n % 100 == 0 or n == len(jobs):
                print(f'{n}/{len(jobs)}', flush=True)


if __name__ == '__main__':
    main()
