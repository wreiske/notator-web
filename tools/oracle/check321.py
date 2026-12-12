#!/usr/bin/env python3
"""Compare Rust and local Notator SL 3.21. All emulator I/O uses scratch copies."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[2]
RUST = ROOT / 'crates/son-parser'
HATARI = ROOT / 'st/hatari_work'
RUNNER = Path(os.environ.get('NOTATOR321_RUNNER', HATARI / 'run_321_fn.py'))
RESAVE = Path(os.environ.get('NOTATOR321_RESAVE', HATARI / 'notator321_oracle.py'))


def scratch_dir(path, category):
    path = path.resolve()
    path.mkdir(parents=True, exist_ok=True)
    marker = path / '.notator-oracle'
    if not marker.exists() and not any(path.iterdir()):
        marker.write_text(category)
    if not marker.is_file() or marker.read_text() != category:
        raise ValueError(f'Choose a fresh work directory for {category}')
    return path


def run_original(song, output, fn=None, *args):
    # Publish a complete result atomically. A timed-out capture must never
    # turn an old or partial file into a passing result on a later --reuse.
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        candidate = Path(tmp) / output.name
        output.unlink(missing_ok=True)
        _run(song, candidate, output.with_suffix('.log'), fn, *args)
        candidate.replace(output)


def _run(song, output, log, fn, *args):
    if fn is None:
        # Wait for the score module to initialize. The faster function runner
        # can return before wildcard font paths are resolved on load.
        cmd = [sys.executable, str(RESAVE), 'resave', str(song), str(output)]
    else:
        cmd = [sys.executable, str(RUNNER), str(song), str(output), '--fn', fn, *args]
    result = subprocess.run(cmd, capture_output=True, text=True, errors='replace', timeout=200)
    if result.returncode or not output.is_file():
        log.write_text(result.stdout + result.stderr)
        raise RuntimeError(f'3.21 did not save {output.name}. See {log}')


def songs(roots):
    seen = set()
    for folder in roots:
        if not folder.is_dir():
            raise ValueError(f'Invalid input folder {folder}')
        for path in sorted(folder.rglob('*')):
            if not path.is_file() or path.suffix.lower() != '.son':
                continue
            data = path.read_bytes()
            digest = hashlib.sha256(data).hexdigest()
            if digest in seen:
                continue
            seen.add(digest)
            if len(data) < 0x1d40 or data[:2] != b'\x3b\x9e':
                print(f'Excluded invalid or truncated input {path.name}', file=sys.stderr)
                continue
            yield path, digest


def corpus(args):
    paths = list(songs(args.root))
    if not 0 < len(paths) <= 999:
        raise ValueError(f'Expected 1 to 999 unique inputs, got {len(paths)}')
    manifest = args.work / 'manifest.json'
    ids = {f'{i:03d}': d for i, (_, d) in enumerate(paths, start=1)}
    if manifest.exists() and json.loads(manifest.read_text()) != ids:
        raise ValueError('Input set changed. Select a fresh work directory.')
    manifest.write_text(json.dumps(ids, indent=2) + '\n')

    def capture(pair):
        number, (path, digest) = pair
        src = args.work / f'{number:03d}.in.SON'
        dst = args.work / f'{number:03d}.out.SON'
        try:
            if src.exists() and hashlib.sha256(src.read_bytes()).hexdigest() != digest:
                raise ValueError(f'{src} does not match input')
            if not src.exists():
                src.write_bytes(path.read_bytes())
            if not args.reuse or not dst.exists():
                run_original(src, dst)
        except (RuntimeError, subprocess.TimeoutExpired) as err:
            return str(err)

    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        errors = [e for e in pool.map(capture, enumerate(paths, 1)) if e]
    if errors:
        raise RuntimeError('\n'.join(errors))
    result = subprocess.run(
        ['cargo', 'test', '--manifest-path', str(RUST / 'Cargo.toml'), '--locked',
         '--all-features', '--test', 'upgrade', 'corpus_pairs_match_321', '--', '--nocapture'],
        env={**os.environ, 'SON_321_PAIRS': str(args.work)}, capture_output=True, text=True)
    print(result.stdout + result.stderr)
    count = re.search(r'(\d+) of (\d+) songs upgrade', result.stderr)
    if result.returncode or not count or int(count[1]) != len(paths) or int(count[2]) != len(paths):
        raise RuntimeError('Some captures differ or could not be read by Rust')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--work', type=Path, default=ROOT / 'tmp/parity/resave')
    parser.add_argument('--jobs', type=int, choices=range(1, 5), default=2)
    parser.add_argument('--reuse', action='store_true', help='Recheck outputs for the same inputs')
    parser.add_argument('root', type=Path, nargs='+', help='Local directories containing .SON files')
    args = parser.parse_args()
    if not RESAVE.is_file():
        parser.error('Set NOTATOR321_RESAVE to the local notator321_oracle.py adapter')
    args.work = args.work.resolve()
    if any(args.work.is_relative_to(d.resolve()) for d in args.root):
        parser.error('Keep the scratch directory outside the input directories')
    scratch_dir(args.work, "resave")
    corpus(args)


if __name__ == '__main__':
    main()
