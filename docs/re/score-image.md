# Score printer output

The full score editor's **IMG** button opens a monochrome preview of the selected parts and print range. Choose the loaded printer, an original Notator size, or the A4 or Letter paper from the toolbar. Save a page as a GEM bitmap or download a ZIP of every page with numbered 8.3 filenames. All rendering and file generation happens locally. The printer's Atari path is never used as a download path.

## Dimensions

Three original image printer adaptations produced these headers under Notator SL 3.21. Each was loaded into an independent copy of the same one-staff test song on a temporary emulated drive. We changed the output path to point into the temporary drive, entered the score editor, opened Page Preview and printed the current page.

| Driver | Width in adaptation | Bitmap dimensions | X and Y header words |
| --- | ---: | ---: | ---: |
| IMG72__0.PRT | 428 | 424 × 280 | 0x0061 |
| IMG180_0.PRT | 1064 | 1064 × 710 | 0xff8d |
| IMG300_0.PRT | 1064 | 1064 × 1770 | 0x0055 |

Offsets below start at the Slot 6 printer body after the 44-byte header. For a current driver (byte 9 equals 1) of type IMG (byte 2 equals 4), the width is the word at 0 rounded down to a multiple of eight. Height is the word at 4. Changing byte 11 to 02, 12, 22, 32, 42 and 52 hex at 645 × 522 yielded 640 × 522 every time. The three pixel sizes repeated in the order 300, 72, 180, 300, 300, 72 dpi.

Those two header words match a sign-extended low byte of the rounded micrometre value. Keep the legacy values when matching a driver. For paper sizes use the full unsigned values 353, 141 and 85 respectively. This distinction matters to a desktop publishing package that sizes a bitmap from the metadata.

## Encoding and verification

The encoder writes the [GEM raster header and scanline packets](https://bus-error.nokturnal.pl/atari_compendium/html/appendc.htm) in big-endian order. It groups repeated lines, uses solid runs even for a single solid byte and stores other bytes as literals. Repeated scanline counts include the first line. See also the [GEM file format notes](https://www.seasip.info/Gem/ff_img.html).

```sh
cargo test --manifest-path crates/son-parser/Cargo.toml --lib gem_img
node --test tests/gem-img.test.cjs
SON_GEM_PRINT=/path/to/independent/captures node --test tests/gem-img.test.cjs
```

The optional check uses FFmpeg to decode original uppercase .IMG files to PBM, passes those pixels back through the browser's Rust/WASM encoder, then compares every byte. The initial nine files (three drivers and six custom sizes) all matched. A separate check rendered one staff, a tuplet example and a four-track excerpt at all three driver sizes and A4 at three resolutions. An independent decode preserved all visible pixels in those 18 exports. The 12-page ZIP also passed extraction and the individual page download matched its archive entry.

These checks cover encoding, print size and preservation of rendered pixels. The web engraver draws its own music and uses available fonts. Print layout and symbol placement require separate comparisons.

## Bar and page counters

Comparing page images while changing one field at a time identified two independent checkboxes.

* Header 0x3EA bit 0 enables bar numbers. With the bit clear, even step 1 prints no numbers. With it set, the step tests the displayed value **after** applying the signed offset. For a four-bar passage with step 4, offset 0 prints 4 and offset 10 prints 12 at bar 2. The encoded step 101 (zero in the dialog) prints just the start of each line. The same passage prints 1 and 3 in the 72 dpi profile and 1 and 4 at 180 dpi.
* Header 0x3F5 bit 7 enables page numbers at the top. The low seven bits offset the first page. Alternating numbers follow the displayed number with odd pages right and even pages left. The left and right alignment positions follow the margins.

The Rust fields are now `bar_numbers_on` and `page_numbers_on`, exposed as `barNumbersOn` and `pageNumbersOn`. This corrects a mislabeled field and replaces `flag3f5Bit7`. Existing song files require no conversion.

## Positions, pickups and printed spacing

Page limits at 0x3E0 and 0x3E4 are signed file ticks. A full pickup in 4/4 starts at −768 with 192 ticks per quarter and −1536 with 384. The score keeps the native tick for marking and the source event index for editing. Negative ticks are allowed down to −7680 in the file. A selection may end before bar one. The opening meter also governs the pickup.

The following measurements use a single treble staff, a 4/4 signature, zero margins, and the supplied Atari image drivers. The top and line pitch are in printer dots. The last column gives the X coordinates of the right barlines for the first system of twelve quarter notes on MIDI key 65 followed by an empty measure, at distance 50.

| dpi | Column unit | Margin multiplier | Top staff line | System pitch | First system |
| --- | --- | --- | --- | --- | --- |
| 72 | 8 | 1 | 34 | 108 | 240, 423 |
| 180 | 16 | 2 | 68 | 216 | 430, 746, 1062 |
| 300 | 25 | 3 | 113 | 359 | 615, 1061 |

The code addresses here refer to the FTN file offset plus 0x10000. The distance routine at 27356–2742E limits an interval T to 768 ticks after conversion to 192 ticks per quarter. The minimum extra distance is `(distance * unit * T * (1536 - T)) >> 22`. Apply the printer's column minimum separately. Dotted durations retain the spacing of their constituent columns. The final column at a cut inside the bar can omit the usual end gap.

The justification pass at 2760C–276BA projects each column start and advance independently with integer division, preserving the initial clef width. It places the final column backwards from the right edge. Scaling the entire SVG shifts interior attacks and makes crowded rows shorter vertically. The web version keeps a size fallback for extreme forced line counts.

For comparison, the local reference set covered 105 combinations of density and distance, 126 settings of margins, counters, line breaks and ranges, and 87 partial bars. The 318 first-page comparisons agreed on measured system starts, barlines and 2,357 stem positions. A separate raster comparison read the rendered quarter-note example at all three resolutions. `tests/score-print.test.cjs` preserves numeric reference values for the layout calculations. Font shapes, crowded polyphonic systems, custom headers and page flow still need independent visual checks.

## Reading note lengths

The FTN score routines at 10510, 22F4C–23090, 23096–230EE and 288C4–28938 separate Interpretation, REST correction and voice rest visibility. A release before the next beat can be interpreted at the subdivision implied by the onset or at the beat itself. For longer notes the original prefers the earlier beat in a tie. REST compares the remaining gap with two binary or three triplet subdivisions.

In the 1/64 straight grid probes, consecutive binary duration components print as augmentation dots. A half note held for 756 ticks can show five dots. Moving that same end relative to the next attack can change the result under REST or Interpretation. Drawing several tied heads retains one source note and one performed duration. See the [duration comparison](../../tools/oracle/321.md#duration-and-rest-comparison) for the measured scope.
