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
