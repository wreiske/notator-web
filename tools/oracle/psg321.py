"""Compare the 3.21 metronome with the file-only STE sound chip."""
import json
import re
import wave

BASE = 0x5f94
PULSE = BASE + 0x15e4c
PAIR = BASE + 0x17340


def capture(init, root):
    marker = root / 'psg.ini'
    marker.write_text('e VBL\ne FrameCycles\nm $2013e-$2014a\n')
    for pc in (PULSE, PAIR):
        init.write(f'b pc = ${pc:x} :trace :file {marker} :noinit\n')


def export(log, trace, root, work, start):
    """No PCM goes in a fixture. Only save the local test WAV on request."""
    before = 0
    pulses = []
    midi = []
    pc = None
    where = []
    with log.open('rb') as handle:
        for line in handle:
            if match := re.match(rb'\s+pc = \$([0-9a-f]+) :trace :noinit', line):
                pc = int(match[1], 16)
                where = []
            elif pc in (PULSE, PAIR):
                if match := re.search(rb'#(\d+) \(dec\)', line):
                    where.append(int(match[1]))
                elif line.startswith(b'0002013E:'):
                    vbl, cycles = where
                    tick = int(b''.join(line.split()[9:13]), 16) - 7680
                    if vbl >= start:
                        (pulses if pc == PULSE else midi).append([tick, (vbl-start)*501*224 + cycles])
                    elif pc == PULSE:
                        before += 1
                    pc = None
    regs, beats = [], []
    with trace.open('rb') as handle:
        for line in handle:
            match = re.search(rb'ym write data reg=0x(\w+) val=0x(\w+) .* pc=(\w+)', line)
            if not match:
                continue
            reg, value, pc = [int(part, 16) for part in match.groups()]
            offset = pc - BASE
            if 0x13a4c <= offset <= 0x13a84:
                regs.append([reg, value])
            if offset in (0x15e50, 0x15e58):
                beats.append([reg, value])
    if not regs or len(beats) != 2 * (before + len(pulses)):
        raise ValueError('Incomplete sound register trace')
    wav = root / 'click.wav'
    with wave.open(str(wav)) as f:
        if f.getnchannels() != 2 or f.getsampwidth() != 2 or not f.getnframes():
            raise ValueError('Missing stereo audio')
    (work / 'click.wav').write_bytes(wav.read_bytes())
    (work / 'click.json').write_text(json.dumps(dict(
        regs=regs, writes=beats[2*before:], pulses=pulses, midi=midi)))
