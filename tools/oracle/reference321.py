"""Query the two original Sync Reference lookups using local Hatari.

Each call returns to the idle point used by the normal function runner.
Provide a fresh four-byte result slot on the emulated stack. Skip only
the modal alert at the end of the reference, preserving its zero return.
No original code, MIDI data or song files are written by the probe.
"""
from concurrent.futures import ThreadPoolExecutor
import importlib.util
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
from types import SimpleNamespace

from check321 import RUNNER


def check(song, calls):
    spec = importlib.util.spec_from_file_location('local_fn', RUNNER)
    core = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(core)
    answers = []

    def run(cmd, **options):
        root = Path(cmd[cmd.index('--parse')+1]).parent
        entry = root / 'step1_main.ini'
        if not entry.is_file():
            raise RuntimeError('Sync probe needs the step1/step2 version of run_321_fn.py')
        paths = [entry, *(root / f'step-{i}.ini' for i in range(1, len(calls)+1))]
        for i, path in enumerate(paths):
            with path.open('w') as script:
                if i:
                    script.write('e d0\ne (a7).l\nr a7 = "a7+4"\n')
                if i == len(calls):
                    script.write('q\n')
                    break
                kind, value = calls[i]
                addr = {'tick': 0x39b48, 'time': 0x3d312, 'snap': 0x3d312}[kind]
                if not 0 <= value <= 0x3fffffff:
                    raise ValueError('Invalid reference query')
                data = struct.pack('>II', core.MAIN_LOOP_RET, 0xfedcba98)
                script.write(f'r a7 = "a7-8"\nw "a7" {core.ini_bytes(data)}\nr a0 = "a7+4"\n')
                script.write(f'r d0 = ${value:x}\nr d1 = ${int(kind == "snap")}\n')
                script.write(f'b pc = ${core.MAIN_LOOP_RET:x} :once :file {paths[i+1]} :noinit\n')
                script.write(f'r pc = ${core.RELOC+addr:x}\n')
        result = subprocess.run(cmd, **options)
        values = [int(v, 16) for v in re.findall(rb'^= .*?\$([a-f0-9]+) \(hex\)', result.stdout, re.M)]
        if len(values) != 2 * len(calls) or result.returncode:
            raise RuntimeError(f'{song.name} incomplete, {len(values)} readings')
        for (kind, _), status, output in zip(calls, values[::2], values[1::2]):
            if kind == 'tick':
                if (status & 65535 == 0) == (output == 0xfedcba98):
                    raise RuntimeError('Unexpected tick result')
                answers.append(output if status & 65535 == 0 else None)
            else:
                answers.append(status or None)
        return result

    core.subprocess = SimpleNamespace(run=run, PIPE=subprocess.PIPE, STDOUT=subprocess.STDOUT,
                                      DEVNULL=subprocess.DEVNULL)
    core.run_fn(str(song), str(song.parent/'unused.SON'), core.RELOC + 0x39b48,
                no_save=True, skips=[(core.RELOC+0x3d3ac, core.RELOC+0x3d3ba, None)])
    return answers


def probe(path):
    calls = json.loads(path.read_text())
    out = path.with_suffix('.result')
    with out.open('x') as f:
        json.dump(check(path.with_suffix('.SON'), calls), f)
    print(path.stem, len(calls), flush=True)


if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(probe, sorted(Path(sys.argv[1]).glob('*.calls'))))
