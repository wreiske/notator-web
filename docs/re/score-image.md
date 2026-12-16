# Score printer output

The full score editor's **IMG / PDF** button opens a monochrome preview of the selected parts and print range. Choose the loaded printer, an original Notator size, or the A4 or Letter paper from the toolbar. Save a page as a GEM bitmap, download a ZIP of numbered 8.3 files or save the whole range in one PDF. All rendering and file generation happens locally. The printer's Atari path is never used as a download path.

## Dimensions

Three original image printer adaptations produced these headers under Notator SL 3.21. Each was loaded into an independent copy of the same one-staff test song on a temporary emulated drive. We changed the output path to point into the temporary drive, entered the score editor, opened Page Preview and printed the current page.

| Driver | Width in adaptation | Bitmap dimensions | X and Y header words |
| --- | ---: | ---: | ---: |
| IMG72__0.PRT | 428 | 424 × 280 | 0x0061 |
| IMG180_0.PRT | 1064 | 1064 × 710 | 0xff8d |
| IMG300_0.PRT | 1064 | 1064 × 1770 | 0x0055 |

Offsets below start at the Slot 6 printer body after the 44-byte header. For a current driver (byte 9 equals 1) of type IMG (byte 2 equals 4), the width is the word at 0 rounded down to a multiple of eight. Height is the word at 4. Changing byte 11 to 02, 12, 22, 32, 42 and 52 hex at 645 × 522 yielded 640 × 522 every time. The three pixel sizes repeated in the order 300, 72, 180, 300, 300, 72 dpi.

Those two header words match a sign-extended low byte of the rounded micrometre value. Keep the legacy values when matching a driver. For paper sizes use the full unsigned values 353, 141 and 85 respectively. This distinction matters to a desktop publishing package that sizes a bitmap from the metadata.

## Parallel printers

For a song with a parallel or SLM printer adaptation, open **Full Score → IMG / PDF → Page size → Song printer**. A4 or Letter remains available for a fresh layout. If the song lacks its driver, load the matching **.PRT** in **Layout / Staff** on a copy first. Loading a driver replaces the adaptation in that song. Adjusting the resolution in the export window leaves the song alone.

Three measurements matter when matching an old part.

| Measurement | Source in 3.21 | Effect |
| --- | --- | --- |
| Score size | F:2cac8–2cb0e reads bits 4 and 5 of Slot 6 body byte 11 | Codes 1, 2 and 3 select the 72, 180 and 300 grids for music and fonts. With code 0, an 8-pin driver uses 72 or 180, a 24-pin driver uses 180 or 300, and other drivers use 300. The higher choice applies when byte 10 selects interlacing. |
| System advance | F:2d418–2d4c6 and F:2ab2c–2ab4a | Each system advances by a multiple of the number of rows in a complete pass. At the 300 grid, a single treble staff normally advances 359 dots. It advances 360 on a 24-row printer and 384 on a 48-row printer. |
| Printed dimensions | Raster commands in the loaded adaptation | The PDF media box uses the printable dot area divided by the effective horizontal and vertical pitch. The exported image stores the two micrometre values separately. |

For example, HPL150H3 draws music with the 300 grid and asks for 150 dots per inch. Its 1,200 × 1,600 dots cover 203.2 × 270.9 mm. The player reads the raster resolution from the [HP PCL commands](https://www.hp.com/ctg/Manual/bpl13205.pdf#page=22). With pin printers it reads the [24- and 48-pin](https://files.support.epson.com/pdf/general/escp2ref.pdf#page=185) and [9-pin](https://files.support.epson.com/pdf/general/escp2ref.pdf#page=186) bit-image modes and accounts for repeated columns, horizontal draft reduction and interlaced passes. It ignores printer names when choosing pitch. Without a recognized setting, **Estimated** uses the spacing grid as the initial pitch. Expand the driver name to enter both resolutions and choose **Apply size**. **Use driver size** resets them. **Fit page** shows the paper shape. **Actual pixels** maps the source dots one to one for inspection.

The [C. Itoh manual](https://manualzz.com/doc/59814601/c.itoh-8510a-user-manual) gives 96 columns per inch in Elite graphics mode. PRO_WRIT requests 768 columns and 16/144 inch per eight rows. The [Atari SMM804](https://retrotechwiki.com/images/1/18/Atari_SMM804_Dot_Matrix_Graphics_Printer_Owner%27s_Manual_C026248.pdf#page=70) uses ESC K at 60 columns per inch. Its eight wires are 1/72 inch apart, but [ESC 1](https://retrotechwiki.com/images/1/18/Atari_SMM804_Dot_Matrix_Graphics_Printer_Owner%27s_Manual_C026248.pdf#page=42) feeds only 7/72 inch. **Match the 3.21 paper feed** combines the two strikes on each shared line. The 800-row example occupies 701 rows on paper. The regular export separates all 800 rows.

**Match the 3.21 draft printer** reproduces a special case on EPSONMFD and P6_DRAFT. F:2d120–2d168 scans 16-dot words of the left half of each pass before it knows the final length of the line. F:2d18a–2d23a combines pairs of dots into a single strike. On a staff with sparse marks, this can drop ink on the right. The option starts off to preserve the complete music. It leaves the notes, staff layout and printer settings intact.

**Compare print…** reads a Page Preview sheet, a [Print Single Pattern job](../../tools/oracle/321.md#multi-page-printer-jobs) from the same 3.21 parallel printer (.PRN or .BIN) or a monochrome .IMG. Use **Previous** and **Next** to turn both sets of pages. Use **Capture page** to pair a sheet with a different page of the archive. If the archive ends first, the player keeps the last archived sheet visible and highlights the page numbers. The capture stays local. Only the new print is exported.

The [Rust decoder](../../crates/son-parser/src/printer_page.rs) checks driver commands as data. It never runs them. A capture may occupy up to 16 MiB and expand to 64 MiB of bitmaps. F:2d38c–2d3ea loads the job prefix, line, feed, page break, job suffix and page prefix from Slot 6 body offsets 32, 64, 96, 128, 160 and 266. The job prefix is sent once. The page prefix can repeat after each page break. The decoder reads rows by length, expands paired PCL runs and separates pin passes. It accepts a page break only after a complete row or group of interlaced passes. The same byte can be part of a note. A job can end after the final staff, leaving the bottom of the sheet blank.

**Manual feed** comes from Slot 6 body byte 11, bit 0. F:2d360–2d36a saves this flag and F:2d2ac–2d2c0 pauses after the page break for a keypress. The P7 and SL230 A3 jobs both stopped at the paper prompt on the Atari. Digital exports need no pause.

### SLM laser frames

The [Atari laser printer](https://atarimuseum.nl/wp-content/uploads/2018/07/SLM804_Manual.pdf#page=61) uses 300 dots per inch on both axes. F:2d458–2d484 reads the page selector at body offset 62, falls back to A4 for an invalid selector and caps the height. F:2d60a reads the stride. At F:2e2ec the first device argument is a one-bit raster in A0. **Compare print…** accepts this frame as .BIN, with its full buffer and one final blank row. The logical and physical widths must agree. The decoder rejects trailing data and ink below the selected print area.

| Selector | Profile | Dots | Bytes per row | Bytes captured |
| --- | --- | --- | --- | --- |
| 0 | LASER_A4 | 2336 × 3386 | 292 | 989,004 |
| 1 | LAS_STD | 2400 × 4080 | 300 | 1,224,300 |
| 2 | L_LETTER | 2400 × 3180 | 300 | 954,300 |

The [comparison runs](../../tools/oracle/321.md#parallel-printer-pages) measure data before it reaches any equipment. Margins, clipping, ribbon wear, paper feed, driver substitutions and scaling at the destination still need a physical print check.

## Check printed size

Open **Score → IMG / PDF → Check printed size** to put an Atari print on a standard sheet without changing its driver. Choose A4, Letter, Legal, A3, A2 or Tabloid and an orientation. The controls apply only to **Save print copy (.PDF)**. The ordinary PDF and .IMG use the size shown under the main preview.

1. Save **Test sheet (.PDF)**. Print it at 100% with the same paper, tray and printer settings you plan to use. Disable automatic fitting.
2. Measure the horizontal and vertical sides of the 100 mm square between the centres of the corner crosses. Enter both readings. A width of 98 mm applies a horizontal correction of 100/98. The height has its own correction.
3. On each edge, read the first complete mark. The marks are one millimetre apart. Enter the largest of those four distances as **Margin**. Zero checks only the paper boundary.
4. Inspect the small preview. The dashed outline marks the protected edge. Use **Shift the score** to move the whole print in millimetres. Positive values move right or down. Changing paper or orientation resets the measurements.
5. Choose **Save print copy (.PDF)**. Every page must clear the margin before the player downloads the copy. Use the same 100% setting to print it.

The player centres the source bitmap on the sheet, scales each axis by 100 divided by its measurement and applies the offsets in corrected units. It checks the outer edges of set bits, including partial bytes. Only blank paper may cross a margin. The PDF contains the original one-bit rows, so the correction never rescales the stored bitmap. A printer can still introduce nonuniform feed or change its scaling by tray or driver. See the [file-backed comparison](../../tools/oracle/321.md#paper-placement-and-calibration).

## PDF page size

**IMG / PDF** shows the intended dimensions in millimeters. A4 uses 210 × 297 mm and Letter uses 8.5 × 11 inches. An original or song printer uses the bitmap dimensions divided by its nominal resolution. The PDF page size therefore avoids interpreting the sign-extended pixel word as an unsigned length. At 180 dpi the 1,064 × 710 page measures 150.1 × 100.2 mm. The .IMG export still writes the original header.

Each sheet embeds the preview as a one-bit grayscale image with inverted sample values so a set bit means ink. The file requests no print scaling. On dot-sized sheets the page box avoids rounding up a fractional point to the next device pixel in a single-precision viewer. A sub-dot inset prevents a transform rounded below zero from dropping a full row. Use **Actual size** or **100%** in the print dialog. An individual driver can override that choice or have unprintable margins.

Nine two-page files covered A4, Letter and the three original printer sizes at 72, 180 and 300 dpi. Reading the page boxes and decompressing each embedded bitmap independently preserved all 18 arrays of source bytes. Poppler and PDFium both reproduced all six Atari-size pages dot for dot at their native resolutions with a 50% grayscale threshold. The test runs independently of the 3.21 page comparisons. It verifies digital output only.

```sh
SON_PDF_PRINT=1 node --test tests/score-pdf.test.cjs
```

The optional rendering check uses Poppler's `pdftoppm`. The other tests read the PDF object offsets, compressed or raw image streams and page dimensions directly. They also exercise invalid bitmaps and cancellation.

Five parallel-printer tests used 120 × 72, 150 × 150, 360 × 360, 240 × 216 and 300 × 300 dpi. At the specified pitch the PDF readback kept every dot in the test masks. The largest page was 5,760 × 4,000 dots. Another had a 2,338-dot line with six padding bits per row.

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

The justification pass at 2760C–276BA projects each column start and advance independently with integer division, preserving the initial clef width. It places the final column backwards from the right edge. Scaling the entire SVG shifts interior attacks and makes crowded rows shorter vertically. On crowded sheets the printer compresses only the horizontal axis even when compressed columns coincide or overlap a closing barline (`advance < unit / 2`). The web version accepts coinciding and barline-overlapping projections on native DPI sheets (`tests/score-print.test.cjs` checks 15-bar eighth and sixteenth lines at 72, 180 and 300 dpi), falling back to vertical scaling only if a bar has non-positive width or interior attack columns invert.

The opening clef and key signature have a fixed width. At 27146–27246 the printer takes the maximum of each staff's own combination. The five key advances are 14, 7, 5, 22 and 2 dots in the order of the size table at FTN file offset 0x2B0C8. Without a clef at the start, a nonempty key adds half a column unit. Explicit key and clef events still apply when automatic repetition is off, including at tick zero.

A later key change on the same system reserves one extra key advance and a second when the new key follows cancellation naturals. It leaves half an advance between the two groups. Inside a measure the printer uses the available space before the beat first. The signs align to the left edge of the following note or rest, independent of how far the measure was stretched. A new system shows the resulting key without the previous system's cancellation naturals.

Note accidentals use a separate advance of 18, 9, 6, 29 or 3 dots (table at 0x2B0D2). Each step of the stored accidental distance adds a full column. At the start of a measure the printer reserves the entire width. At later beats it uses the larger of the available rhythmic advance and the space required for the following head and signs. A forced accidental adds the same width as a regular one. The editor shows courtesy parentheses on screen. The IMG profile uses the plain sign as on the measured sheets.

The page preview divides an image into strips that fit in a centered 512-dot area (2AB64–2ABA2). The initial divisor is 3, 6 or 10 for 72, 180 or 300 dpi. Divide using whole numbers, then round up to 16 dots. Increase the divisor until the strip is at most 448 dots. The copier at 2D694–2D6A6 and 2DB74–2DB88 advances by whole groups of 32 dots. If a complete strip aligns exactly with the right edge, the clipping rectangle leaves that edge's last dot white. The printed image keeps its original width. At 72 dpi a flush one-dot barline can disappear entirely. This behavior is confined to legacy IMG profiles.

The **Clef**, **Key** and **Time signature** controls apply to all parts of a system. The original setting named First Stave repeats on the first system on each sheet. First Page refers to the first system in the print range. The displayed page number, including its offset, has no effect. The layout computes the line break again when the system moves to a fresh page and needs room for the repeated symbols.

For comparison, the local reference set covered 105 combinations of density and distance, 126 settings of margins, counters, line breaks and ranges, and 87 partial bars. The 318 first-page comparisons agreed on measured system starts, barlines and 2,357 stem positions. A separate raster comparison read the rendered quarter-note example at all three resolutions. `tests/score-print.test.cjs` preserves numeric reference values for the layout calculations. Font shapes, crowded polyphonic systems, custom headers and page flow still need independent visual checks.

## Reading note lengths

The FTN score routines at 10510, 22F4C–23090, 23096–230EE and 288C4–28938 separate Interpretation, REST correction and voice rest visibility. A release before the next beat can be interpreted at the subdivision implied by the onset or at the beat itself. For longer notes the original prefers the earlier beat in a tie. REST compares the remaining gap with two binary or three triplet subdivisions.

In the 1/64 straight grid probes, consecutive binary duration components print as augmentation dots. A half note held for 756 ticks can show five dots. Moving that same end relative to the next attack can change the result under REST or Interpretation. Drawing several tied heads retains one source note and one performed duration. See the [duration comparison](../../tools/oracle/321.md#duration-and-rest-comparison) for the measured scope.

F:20312–2035E uses a 192-tick pulse, except for multiples of three eighths (288) and multiples of three sixteenths (144). This affects automatic beams, rests and Interpretation. F:20D60–20ED4 chooses individual columns. In compound time the first sustained value at a pulse starts with the binary portion of the completed pulses. A column longer than a pulse can take a half-length continuation, including a following rest. Shorter rests align to their own division. After the first quarter of 4/4, the gap to the barline takes a quarter rest followed by a half rest.

F:209DE–20A78 combines a column half as long as its predecessor as a dot, with checks at pulse boundaries and at the center of a bar. In 18/8 a note from the beginning through seven eighths takes a dotted half tied to an eighth. Holding for fourteen eighths gives a double-dotted whole. When a written release rounds a few ticks beyond an off-grid barline, keep the final written value together and retain the performed release for highlighting.

F:24FF8–25158 uses the tie side, the two stem columns and the printer resolution. An unsplit tie crosses the closing rule. At a system break the outgoing and incoming ends are separate. The high-resolution paths use two slur strokes. The 72 dpi output advances in increasing horizontal steps from both ends. The [page measurements](../../tools/oracle/321.md#rests-compound-pulses-and-ties) include single notes and stacks across all twelve driver and size combinations.

### The extra 3 at the end of a part

Select the part. If the bars come from the stored print range, switch **Pages and print range** to **Saved ticks** first (under **More** on a phone). Use **IMG** with a 3.21 printer or a song printer. For an eligible image, **Match the 3.21 end bracket** adds the stray bracket and number seen on some original printouts. Leave it off to read the musical groups alone. The setting belongs to this export and resets when the printer changes. It never writes notes or display events.

**Fit page** counts the black printer dots in each screen pixel and boosts the contrast of thin strokes. **Actual pixels** shows each dot at one CSS pixel and lets you scroll to the mark. Both views use the same packed bitmap for the one-bit GEM download.

The [printed rest comparisons](../../tools/oracle/321.md#rests-compound-pulses-and-ties) start in a fresh editor. The measured case is one fixed bar starting at zero on a single normal-size staff with a straight 1/64 display. The bar ends between grid positions, as in 1/6 at tick 128. Opening the score, previewing and printing all use the same implicit triplet state.

- At `F:2607e–260de` a length indivisible by three enters the implicit group logic. A pulse-aligned start stores the current horizontal position at `+0x2a` and clears the flag at `+0xc9`. Two unaligned passes can complete the group.
- At a 12-tick display step the first aligned whole-bar silence after the music starts three bars in. The editor walks intervening columns and subsequent blank bars across its 576-pixel pane. The last aligned silence leaves a screen position behind. A long bar can leave zero here.
- The extra column in the preview and then the printer has a whole-bar duration but starts past the rule. In 1/6 it starts at 132. At `F:26232–26384` the left edge is still 566 from the screen. On a 1,144-dot sheet at 180 dpi the right edge is 1,183. Centering the 3 before clipping puts it at 874.

The [additional part prints](../../tools/oracle/321.md#triplet-meters-and-end-marks) include fixed opening lines up to three bars long and straight, triplet and inherited grids. A second partial bar can leave the mark. A third 1/6 bar brings the grid back into alignment.

- At `F:20e06–20f18` the rhythm writer finishes the display cell that crosses a rule. At a 12-tick step the second and third 1/6 bars start at ticks 128 and 256. Their first columns land at 132 and 264. There is no extra four- or eight-tick rest. A written head can start before the attack while the performed interval stays attached to its source.
- At `F:22efc–22f44` a held note can have its written release rounded against the new bar. If an extra tie goes past the page edge, **Match the 3.21 end tie** can add that stroke to the IMG.
- At `F:27390–27430` the spacing threshold advances from the column that reached it. The barline and the extra clearance can fall at different positions.

For a display step one and a half bars long, the editor keeps one downbeat per bar. On eligible two- or three-bar parts **Match the 3.21 print grid** can reproduce the older spacing. **It can leave the third bar off the page.** Check the preview first. If the last two notes are a second apart, they need room for both heads in a single column. In the 300 dpi 1/12 probes, its advance grew from 53 to 75 dots. Adding another 25 dots to the first value would move the opening downbeat by six dots after justification.

### Compare an archived page

Open **IMG / PDF**, select the printer and page, and choose **Compare .IMG…**. The reader accepts a local monochrome version 1 GEM bitmap and requires matching dimensions in dots. It reads solid, literal, pattern and row repeats into byte-aligned scanlines. A run must stay within its line, a row repeat must stay within the sheet, and both input file and decoded bitmap are limited to 16 MiB in the dialog. The comparison uses pixel coordinates even if the two headers disagree about pixel size.

**Differences** marks ink found only in the new print in blue and only in the reference in orange. A purple screen pixel combines both at reduced scale. **Actual pixels** separates them. **Exact dots** compares each position. A tolerance of 1, 4 or 8 dots searches that far in both axes for any ink on the other page, in both directions, including the margins. The original file stays in this dialog. Every download uses the new print.

On a three-bar part with the print grid option enabled, **End bracket** follows the last note’s stem by default. Choose **Above** or **Below** to override it. Some Atari prints change sides partway through. To reproduce that, select **Match original .IMG**. For each rectangle the printer processed separately, the browser compares two possible drawings against the reference, allowing a one-dot shift. It considers only the places where the two drawings differ. The selection controls the bracket and its clearance above or below the music. No reference pixels enter the drawing. Removing the reference resets a match to the natural setting.

The [3.21 print runs](../../tools/oracle/321.md#printer-strips-and-the-off-page-stem) explain why this choice is missing from the song. The original can re-use an uninitialized stem override on each pass. Some sheets have gaps or two brackets in the same horizontal span.

### Tuplets

F:2212E–22164 takes onsets strictly before the current column plus half the rounded step, dropping the fractional tick from that half. This can move the cutoff earlier than a nearest fractional grid. For a group of 14 over 48 ticks the column at 21 already excludes tick 22. It appears at 24. The source attack keeps its file tick.

An explicit group can carry its beam across a beat. The bracket covers rests even when the beam is interrupted. Automatically filled silence inside an explicit group takes the remaining subdivisions. A user rest can span several of them as one value, as in pattern 7 of N_TUPLET. On a mixed grid the score looks for attacks at both interior divisions before choosing a triplet. A fixed triplet format also groups sparse rhythms.

F:21850 and F:21AAA measure beam clearance from the shortest column. F:25290–252F0 selects the flag count from the rounded subdivision. In seven over a sixteenth, six-tick columns can require more clearance than the seven-tick nominal step. The [printer checks](../../tools/oracle/321.md#tuplet-groups-and-accidentals) cover fast groups, changing pitch, hidden numbers, opposite-side brackets, manual direction, vocal mode and individual accidentals.

## Editing a part and the full score

The score editor opens in **Written**. It reads the stored notes and signs at their native ticks, including material beyond a track loop. It retains staff transpose. Track transpose, arrange transpose, note filters, delay and loop repetition belong to **Playback**. The lower player score continues to show the performance. A note added in Written keeps the entered pitch and tick, while in Playback a click on a repetition edits the source.

Press **U** for the full score or one part, and **P** for pages or continuous scrolling. Choose the saved IMG printer in the paper menu to see its actual page width, height and staff sizes. A4 and Letter keep room for a heading, names and captions. The range choice controls whether the score uses the stored print limits.

On a page, select a line on the sheet or in the line menu. The minus and plus buttons move a bar to or from the next line. **L** switches between local changes to adjacent lines and reflowing all later lines. **F** stores the visible page's breaks. Release line and Release page remove displayed overrides for the current view. The undo button swaps the last track edit with the original undo slot.

* Format Part (P_USER 84) and Format Score (85) are independent. The full score reads the first displayed part. The byte for the number of bars applies only at the exact file tick where the system starts. A mark inside a line has no effect on that line.
* On insertion, format records follow the notes at the same tick and precede the other user symbols. A change to an existing record retains its position. No delay or repetition applies to an override.
* The print driver takes each gap in sixths of a staff space, truncating to whole dots before summing. The default gap after the last staff is 50 units at the normal size. Two default 180 dpi staves take 332 dots per system. A 995-dot sheet holds two, a 996-dot sheet holds three.

### Staff controls

With automatic clefs and Select active, drag the clef up or down. A normal drag moves the staves below it too. Right-drag or Alt-drag transfers space between adjacent staves. Click immediately left of a part for a brace, right-click there for a bracket, or click a barline to connect it to the part above. Shift applies the grouping to the full score. The **Staff** controls offer the same switches without fine pointer movements. Use **Layout / Staff** to enter the distances numerically.

| Setting | Control | Track header |
| --- | --- | --- |
| Distance above a part | Upper clef | +0x21 |
| Distance in a split staff | Lower clef | +0x22 |
| Miniature | M, Shift-M for all visible parts | +0x25 low two bits select the printer size |
| Square bracket | Right-click left of part | +0x25 bit 2 |
| Vocal, with manual beaming available | V | +0x25 bit 3 |
| Round brace | Click left of part | +0x25 bit 4 |
| Exclude from full score | Hide in full score | +0x25 bit 5 |
| Blank staff with signs and captions | Empty | +0x25 bit 6 |
| Joined barlines | Click barline | +0x25 bit 7 |
| Interpretation | I | +0x26 bit 4 |
| Rest correction | R | +0x26 bit 5, inverted |

For the original controls, see the [Notator SL manual](https://storage.atari-source.org/atari/mirrors/atari-midi/C-Lab_Notator-SL-v3-Manual.pdf), chapter 11 on score display, particularly the sections on staff distances, vocal mode, groups and miniature staves. The bytes above were measured by editing synthetic scores in 3.21. Layout changes on a ghost use its own header. Multi-part changes have a grouped undo in the current document session. The saved .SON retains the lead part in the single Notator undo slot.

### Bars that continue on another line

In automatic layout a single wide bar can run over several lines or pages. Page Preview first tries a whole bar. If it cannot fit one, the position of the last available quarter-note boundary determines the break. Leave the right side open and resume with the next beat on the following line. **Fix page** writes a count only for lines that reach a barline. A saved number of bars on a line takes priority over automatic wrapping.

In a synthetic 180 dpi part, a bar of sixteen sixteenth notes on a 352-dot sheet broke after the fourth and twelfth notes. The next line ended at the barline. The first Format Part event after **F** landed at tick 576. The editor keeps one event per attack as the page width changes. Hit testing, selection, note beams and text all use the offset of each continuation.

At `F:27494–274a4` a column whose right bearing reaches the limit is too wide. The line end first rounds back to a bar. When that gives zero, `F:27552–27568` rounds the candidate to a whole beat instead. Zero is possible again. At `F:275b8` the last column pointer can be a record before the table, leaving the natural positions on the page.

On a 216-dot sheet at 180 dpi, 3.21 printed the first three sixteenths and repeated them in a complete beat on the second line. The time signature had made the opening line too narrow. At 128 dots even a quarter note could repeat indefinitely. The 160-dot eighth-note example stalled at tick 576, where the closing rule no longer fit.

The editor advances by a shorter subdivision or a single column. To reproduce a [narrow original](../../tools/oracle/321.md#narrow-sheets) on a single 4/4 staff, try **IMG → Match the 3.21 narrow page**. It is offered for automatic layout when a complete beat in the opening bar cannot fit. If a beat still repeats at the bottom, export stops on that sheet. This can omit later music, so leave the option off for a full score.

### Unbeamed notes

Stem height starts at seven half-spaces. For notes farther from the middle line, a stem pointing toward it reaches at least that line. This was measured with ascending runs from MIDI 40 to 93. The innermost flag uses a fixed shoulder for each staff size. Each added flag extends the group by one space. These measurements count the two endpoints of the stem, including the center of an upward F4 head.

| Dots between lines | Quarter or eighth | 16th | 32nd | 64th | Ledger width |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 8 | 9 | 11 | 13 | 5 |
| 4 | 15 | 17 | 21 | 25 | 9 |
| 6 | 22 | 27 | 33 | 39 | 13 |
| 12 | 43 | 55 | 67 | 79 | 25 |
| 20 | 71 | 85 | 105 | 125 | 38 |

On the largest staff, downward groups of two or more flags have one less dot at the tip. Ledger rules use the same thickness as staff lines. See the [full-page comparison](../../tools/oracle/321.md#unbeamed-stems-and-full-page-comparisons) for the test inputs and the narrow-page exception.

### Beam groups and adjacent pitches

The beam attribute on a note controls its link to the following chord. An explicit join can cross a beat. The last explicit stem choice sets the initial state of the group, and an interior change can hide or restore subsequent stems. Automatic direction uses the outermost pitches. A tie about the middle line gives downward stems. The head on the side of the beam controls clearance. Successive heads a step apart alternate sides of the stem, starting from the bottom for upward stems and the top for downward stems.

In the 3.21 grouping routine at `F:21aaa..21e70`, the minimum slope is a cutoff on the interval per gap. For a sloping beam, multiply the interval by the factor, limit the result to the maximum times the gap count, then convert quarter steps to printer dots with signed truncation. Test each intermediate head against the line before raising or lowering the group. Additional levels of a sloping beam use an extra printer margin between their strokes. The strokes themselves use the final justified columns at `F:24de8..24f32`. See the [print cases](../../tools/oracle/321.md#beams-seconds-and-dots).

## Slurs and lines

Both the editor and the printer use the left edge of a head as the horizontal anchor. Horizontal offsets are quarter head widths. The initial offset rounds down and the end offset divides toward zero. Vertical offsets run down from the top staff line in half spaces. A zero offset puts the point on the line. The last byte of a slur encodes a rise from that point, positive upwards, also in half spaces. Curvature sets the height through which to bend the curve. Its neutral value is 64 for a level slur.

The slur pen at FTN file offset 0x13630 constructs 5 to 33 segments. The slope rotates the control point. Each inner stroke removes points at both ends, then moves the interior one dot. The stored slur weight sets the limit. Weight zero still prints a hairline. At 180 and 300 dpi the pen trims twice as many points and the weight can produce twice as many strokes.

The line routine at 0x139E2 uses a quarter staff space for the opening of each side of a wedge. A straight line uses the same unit for the rise above 64. An ending uses it for the hook. Values below 64 put the free end of the hook below the horizontal bar. The label goes under the bar. Only kinds 4 and 5 have arrowheads. The other high values, 6 and 7, print as straight lines.

The first segment projects beyond the line before clipping. At 0x1FF2A the continuation scan adds 96 file ticks to the system start. Only slurs and wedges extending past that point carry over. The same rule applies at high resolution, where 96 file ticks occupy half as much music. The SVG uses a continuous stroke on modern pages. For an IMG sheet the renderer projects onto the printer grid, clips each stroke into the original 16-dot strips, advances by whole 32-dot groups and emits runs of black dots.

At 180 dpi a slur from tick 960 to 1,633 has just one file tick left after the 1,536 system break plus 96. The next line starts at x = 61 and the slur ends at 142. The projected start is 61 − 81 × 672 = −54,371. At `F:200b0` a word subtraction wraps this to 11,165 (`$2b9d`), observed in D0 at `F:13630` on all six strips. The pen also uses word sums and differences at `F:13666` and `F:137dc–13886`.

The normal score clips the curve to the phrase. When an IMG contains such a continuation, **Match the 3.21 slur** uses the signed word and jumps to the first affected page for review. The [rendered sheet comparison](../../tools/oracle/321.md#slurs-and-lines) checks the full visible mark with the original arithmetic, excluding ink hidden by other symbols.

## Chords, text and lyrics

[Print probes](../../tools/oracle/321.md#compound-signs-and-lyric-spacing) show that guitar grids and tempo marks keep their size when the part changes size. The fret pitch is 6 dots on IMG72 and 12 dots on IMG180 and IMG300. Position the top left of the grid at the head's left edge plus the signed offsets. Arpeggios use one staff space per wave with a minimum of one. The graphic grace note takes its height from written pitch and has its own ledger lines. None of these graphical records adds a sounding note.

The factory text style uses 8-dot cells on IMG72 and 16-dot cells on IMG180 and IMG300. The ink for capitals starts 3, 5 or 19 dots below the anchor. A saved Y of zero is meaningful. The continuous view still separates overlapping captions.

### Decoding the text pen

F:24558 reads all four channel bits as a zero-based index into the 16 style rows in Slot 7. Text and lyrics use the low seven data bits for effects. These include bold (1), light (2), italic (4), underline (8), outline (16) and frame (64). Adding 32 produced the same ink. The inspector preserves this bit. A packed value of 128 used to appear to mean small text. In fact this selects style 9 instead of 1. Pointing styles 3 and 11 at the same three slots produced identical letters in both cases.

F:2453e reads the byte at +8 even if the extension count is two. Values above 4 are masked with 3. F:24894–24940 maps the result to note center (0), left margin (1), right margin (2), line center (3) and note left edge (4). The right anchor is two pen widths inside the end. The three line anchors ignore horizontal offsets. Lyrics center on the note.

Chord roots start at the left edge. F:246e2 and F:24826/2487a read the third and fourth global style selectors for the root and suffix respectively. The accidental uses the music face. F:2476a reserves eight pen widths, adding three more on higher resolution sharps. The suffix follows the root and accidental. F:24852 raises the upper field by the larger of the suffix cell height and the difference between root and suffix cell heights.

### Local faces and lyric bearings

F:1f532 builds the face table. A named file loads when the last byte of its 14-byte record is zero. A GEMDOS file trace confirmed that changing just this byte stopped the load. The first three slots are built in. The printer falls back to the third if a named slot is unavailable. F:1fd22 selects the screen, matrix or laser entry at 72, 180 or 300 dpi. The print dialog lists missing filenames. Font bytes remain in browser memory.

F:24d10–24da2 measures a lyric with one lowercase **a** appended unless it ends in a hyphen. F:27350 receives a left and right bearing in the first two words of each twelve-byte column record. Reserve half this width on each side, taking the signed X shift from the left and adding it to the right. At 180 dpi six ordinary factory letters reserve 56 dots per side. The same string entered as text leaves note spacing unchanged.

The GDOS size request uses an integer height above the baseline. Counter patterns in a synthetic .FNT showed the printer interpolating fractional advances with a 16-bit accumulator, rounding halves down. When reducing a row, ink advances through this accumulator but a white dot advances one whole output dot. This can discard strokes at the right edge. Atari TOS VDI applies text effects in the fixed order `THICKEN → SKEW → OUTLINE → LIGHT`, shifting outlined centered/right-aligned runs by `+1` dot relative to the frame box (`NOTATOR.FTN` `0x14978`), computing `0x5555` light phase bottom-to-top per vertical printer band for glyphs and top-to-bottom per band for underlines (`0x1d980..0x1de18`), and (on direct blitter paths without italic or outline `0x14`) clipping source runs at `stripAdvance` boundaries before applying bold thickening while resetting reduced-scale DDA phase across strips. **Match the 3.21 font reduction** opts into this reduced-font and strip-boundary behavior for local faces. The normal preview scales complete letters. The [198-page comparison](../../tools/oracle/321.md#gdos-lettering) reproduces all non-builtin GDOS effect, band-phase and strip-boundary pages without error; remaining differences belong to independent built-in screen fonts and lyric-shifted noteheads vs blank controls.

## Repeats and multibar rests

The first column that reaches `F:27350` in a normal empty measure on IMG180 has side coordinates 16 and 32. With subtype 68 these become 24 and 40, with 69 they become 32 and 48. Reserve the largest of the normal bearing, one and a half head widths for repeats, and two head widths for multibar rests before line breaking. After justification, take half the distance from the first head's left edge to the closing rule, round down in printer dots and subtract one head width. Use that location relative to the head for both the body and the count. On the smallest two-dot staff, both repeat variants show the same compact sign. Editing keeps the stored repeat count. See the [printer comparison](../../tools/oracle/321.md#repeats-and-multibar-rests).
