"""Measure a synthesized cycle against the scan in the K1/K1m Wave List.

Requires the 336 dpi monochrome PGM pages and the 48 kHz local renders
from gs-audio.cjs. See 321.md. Only the summary belongs in the report.
"""
from pathlib import Path
import sys

import numpy as np
from PIL import Image


def borders(page, wave):
    # Ten charts per column. Locate the actual rule near its approximate
    # position on this scan. Avoid the spectrum immediately to its right.
    column, row = divmod((wave - 1) % 30, 10)
    x = 3 * ([105, 405, 705][column] if wave <= 30 else 102)
    y = round(3 * (102.5 + row*106.1 if wave <= 30
                   else 95 + row*105.8 + (5 if row >= 2 else 0)))

    def rule(histogram, center, radius):
        hits = np.flatnonzero(histogram > histogram.max() * .72)
        return center - radius + round(hits[abs(hits-histogram.argmax()) <= 5].mean())

    def vertical(center, radius):
        area = page[y+36:y+201, center-radius:center+radius]
        return rule(area.sum(axis=0), center, radius)

    def horizontal(center):
        area = page[center-34:center+34, x+21:x+206]
        return rule(area.sum(axis=1), center, 34)

    left = vertical(x, 21)
    right = vertical(left+240, 8)
    top, bottom = horizontal(y), horizontal(y+225)
    if abs(right-left-240) > 8 or abs(bottom-top-225) > 10:
        raise ValueError(f'Unexpected chart boundaries for wave {wave}')
    return page[top:bottom+1, left:right+1]


def correlate(chart, samples):
    height, width = chart.shape
    # Avoid the borders. Reject the horizontal centre rule where a trace
    # is clearly present elsewhere in the column.
    points = np.arange(4, width-4)
    center = (height-1)/2
    rows = np.arange(5, height-4)
    trace = []
    for col in points:
        hits = rows[chart[rows, col]]
        away = hits[abs(hits-center) > 4]
        if len(away):
            hits = away
        trace.append(center-hits.mean() if len(hits) else 0)
    positions = (points/(width-1) + 3) * (48000/55)
    rendered = np.interp(positions, np.arange(len(samples)), samples)
    return np.corrcoef(trace, rendered)[0, 1]


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    pages = [np.asarray(Image.open(folder/f'k1-{i:02}.pgm')) < 161 for i in (2, 3)]
    matches = []
    for wave in range(14, 40):
        samples = np.fromfile(folder/f'v{wave}.raw', dtype=np.float32)
        if len(samples) != 9600:
            raise ValueError(f'Unexpected render length for wave {wave}')
        chart = borders(pages[(wave-1)//30], wave)
        r = correlate(chart, samples)
        matches.append(r)
        print(wave, round(r, 5))
    print('Minimum and median over 26 waves', np.min(matches), np.median(matches))
    if not np.min(matches) > .97:
        raise SystemExit('Inspect chart alignment or oscillator shape')
