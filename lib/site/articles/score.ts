import { type Action, type Guide } from "../types";

const example: Action = ["Open the score example", "/player?demo=example"];

export const scoreGuides: Guide[] = [
  {
    slug: "edit-score",
    topic: "Scores",
    art: "score",
    title: "Read and edit a Notator score",
    description:
      "Open the full score editor, follow a part across patterns, enter a note and compare the written music with the performance.",
    keywords:
      "notation sheet music insert note score editor pitch clef notes rests sharp flat staff part split events follow",
    action: example,
    parts: [
      {
        title: "Follow one part",
        body: "Open the score example and select a populated track. The lower score follows your track slot across patterns. For a larger view choose **Edit → Music Score Editor**. On a phone, tap **Score** if the lower score is hidden, then **Full Score**. Open **Tools** for the entry palette.",
        steps: [
          "Use the active track selector to choose the part you want to work on.",
          "Choose **Scroll** and enable **Catch** to follow the playing position. Stop on the first phrase.",
          "Turn on **Split Events** to see the MIDI records above the score.",
        ],
      },
      {
        title: "Choose what to read",
        body: "Under **Show**, choose **Written** for the stored events. Switch to **Playback** to include track loops, delay, transpose and note filters. A short written part may fill several bars when performed.",
        diagram: "score",
        note: "Display quantize changes how rhythm is shown. To move the played notes, use the separate [track timing tools](/guides/quantize-groove).",
      },
      {
        title: "Enter and correct a note",
        body: "Work on a copy in Written view. Choose a voice when the staff offers more than one.",
        steps: [
          "Select a value under **Insert Notes**. Toggle **Dotted** if needed. Tap the staff where the note belongs.",
          "Return to **Select / Seek**. Select a note and try **H** or **Shift + H** for a different spelling. **Alt + H** returns to automatic spelling.",
          "Use the quarter rest tool to place an explicit rest. Move vertically to set its height. Return to Select before navigating.",
        ],
      },
      {
        title: "Check the whole phrase",
        body: "Listen from the preceding bar. Watch the highlighted record, then switch to **Page** and check spacing. For connected voices, review [staff style and tuplets](/guides/polyphonic-score). Save the song to retain the notation along with the notes.",
      },
    ],
    related: ["polyphonic-score", "note-signs", "print-score"],
  },
  {
    slug: "polyphonic-score",
    topic: "Scores",
    art: "score",
    title: "Separate voices and write tuplets",
    description:
      "Use the polyphonic and tuplet examples to lay out independent lines, choose a display grid and correct the written grouping of a phrase.",
    keywords:
      "triplet n-tuplet quintuplet stem voices score polyphony chord independent rests beaming 4 staff style",
    action: ["Open Polyphony", "/player?demo=polyphon"],
    parts: [
      {
        title: "Trace the voices to their channels",
        body: "Open the Polyphony demo. Select a music track, open **Music Score Editor** and turn on **Split Events**. Compare the channels of a long held note and the short notes sounding above it. In a polyphonic staff the channel can identify the voice.",
      },
      {
        title: "Set up the staff",
        body: "Open **Layout / Staff**. In the staff style settings, find **Polyphonic voices**. Match up to four voices to the original MIDI channels. Check the rest settings on each line before choosing **Apply Staff Style**.",
        steps: [
          "Read the part in Written view with the original **Track format**.",
          "Choose the intended entry voice before inserting another note. Check its channel in the split list.",
          "If a note appears on the wrong line, inspect that note’s channel and staff assignment first.",
        ],
      },
      {
        title: "Compare straight and triplet values",
        body: "Save any changes before opening the [N-Tuplet demo](/player?demo=tuplets). Compare a straight eighth-note display grid with **Q 1/8 + 1/12**. The second grid gives the layout engine both straight and triplet positions to work with. Listen for the same performance after switching the display.",
      },
      {
        title: "Adjust an individual group",
        body: "In **Layout / Staff**, select the note in the single-note attributes panel. Check **N-Tuplet**, its count, span and direction. Save note attributes and inspect the result in Page view.",
        note: "Check where the beam breaks and whether an explicit rest belongs in the group. A display problem is easiest to fix while the performed timing is still intact.",
      },
    ],
    related: ["edit-score", "step-input", "print-score"],
  },
  {
    slug: "drum-score",
    topic: "Scores",
    art: "score",
    title: "Turn a drum track into readable percussion",
    description:
      "Map kick, snare and hi-hat triggers to positions, noteheads and voices on a percussion staff while retaining the original MIDI pitches.",
    keywords:
      "percussion score map drums cymbal cross notehead staff snare notation drum map slot 7",
    action: ["Open Drum Map", "/player?demo=drummap"],
    parts: [
      {
        title: "Identify the actual keys",
        body: "Start with the Drum Map demo or your own kit. Select the percussion track. Use **E** to check the incoming note numbers and play an isolated hit. A custom drum machine may use different trigger notes from a General MIDI kit.",
      },
      {
        title: "Set the score mapping",
        body: "Open **Options → Drum Map**. If the song lacks a Slot 7 setup, save a separate copy before upgrading. Filter by the note or drum name and look at the row for the trigger you identified.",
        table: [
          ["Field", "What to set"],
          ["In Note", "Find the original trigger here"],
          ["Name", "A short label up to four characters"],
          ["Head", "A readable shape, such as a cross for the hat"],
          ["Voice", "The rhythmic line the hit belongs to"],
          ["Display", "Where this trigger should appear on the staff"],
        ],
      },
      {
        title: "Check a bar with two voices",
        body: "Save your map changes. Open **Edit → Music Score Editor**. Select **Percussion** for the staff. Inspect a beat where kick and hat sound together. If they compete for the same space, check the display positions, voices and stems.",
      },
      {
        title: "Test the round trip",
        body: "Choose the intended drum key in the score editor before placing a new hit. Check its original pitch in Split Events and listen to the bar. If the written position is right but the kit sounds wrong, inspect the [instrument map](/guides/auto-map). The display pitch and the sound assignment do different jobs.",
      },
    ],
    related: ["hyper-edit", "hr16", "print-score"],
  },
  {
    slug: "print-score",
    topic: "Scores",
    art: "score",
    title: "Print sheet music or export a score",
    description:
      "Save a print-size PDF, export vector SVG or make a monochrome Atari GEM .IMG. Choose A4, US Letter or the dimensions of an original Notator printer.",
    keywords:
      "print score sheet music export PDF page layout engraving printer compare Atari printouts split bracket GEM IMG SVG fonts GDOS zoom margins PRT PRN BIN dot matrix parallel printer Epson LaserJet SLM804 SMM804 Prowriter",
    action: example,
    parts: [
      {
        title: "Decide which version to print",
        body: "Open **Edit → Music Score Editor** or tap **Full Score** in the lower score panel. **Written** shows the saved part. **Playback** includes looped and transformed material. Use **Page** for sheets and **Scroll** for a continuous view. Select the intended part and check the opening clef, key and time signature.",
      },
      {
        title: "Prepare the pages",
        body: "Choose **A4** or **US Letter** to match your printer. When a saved range is available, compare it with **All bars** so an old print selection does not cut off the ending.",
        steps: [
          "Open **Layout / Staff** to check margins, staff style and fonts.",
          "Look at the most crowded system, a tie across a line break and the last bar. Check the space for lyrics or chord names.",
          "When matching an archival print, use the original printer adaptation and local GDOS fonts if available. Missing faces can change letter shapes.",
        ],
      },
      {
        title: "Restore the original lettering",
        body: "Open **Layout / Staff → Fonts**. The first three slots are built in. Choose **+** on another slot to attach a local GDOS .FNT file. Enable it and select its number and scale for the style you want. Choose **Save Fonts & Styles**. The song saves names and settings. Font files stay in your browser for this session.",
        steps: [
          "Match the three columns to your files. The screen and 72 dpi share one column. The 180 and 300 dpi printers have their own.",
          "Open **IMG / PDF** and check the lettering. Look for a missing filename if a word appears in a small substitute face.",
          "If strokes look scrambled, enable **GDOS byte-order detection** and attach the file again. Leave that setting off for original Notator fonts.",
          "If the original print clipped small letters, **Match the 3.21 font reduction** reproduces that effect with a reduced local font. Leave it off for clearer words.",
        ],
      },
      {
        title: "Choose the output",
        body: "Keep the editable .SON with the exported sheet. The three output controls serve different purposes.",
        table: [
          ["Control", "Output"],
          ["Print", "Browser print dialog. Choose a printer or Save as PDF where available."],
          [
            "SVG",
            "A single vector file containing all pages in Page mode, or the scrolling score.",
          ],
          [
            "IMG / PDF",
            "Monochrome print preview. Save one GEM image, all images in a ZIP or the whole range in a single PDF.",
          ],
        ],
      },
      {
        title: "Keep the page at its intended size",
        body: "Choose **IMG / PDF**. For a regular sheet, select **A4** or **Letter** and choose the resolution. For a copy of an Atari page, choose a song printer or a 3.21 profile. Confirm the dimensions under the preview before saving.",
        steps: [
          "Select **Save PDF** for a single sheet or **All pages (.PDF)** for a longer score.",
          "Choose **Actual size** or **100%** when printing. Check the preview for clipped edges if the printer needs margins.",
          "If you need to enlarge an Atari part to fill a modern sheet, choose **Fit** in the print dialog. This changes the physical size.",
        ],
        note: "A 1064-dot line measures about 150 mm at 180 dpi and 90 mm at 300 dpi. The PDF keeps that distinction. Actual pixels zooms the preview on screen.",
      },
      {
        title: "Check the printed size with a ruler",
        body: "If a score prints smaller than the Atari original or the printer cuts off a staff, open **IMG / PDF → Check printed size**. Choose the paper and orientation first.",
        steps: [
          "Save **Test sheet (.PDF)** and print it at 100%. Turn off Fit. Measure the width and height of the square between the corner crosses.",
          "Enter the two lengths in millimetres. If the square measures 98 mm across and 100 mm down, only the width needs correction.",
          "Read the first complete mark at each edge. Set **Margin** to the largest distance. The dashed line in the preview shows that boundary.",
          "Use **Shift the score** or choose larger paper if the ink crosses the line. Changing paper resets the measurements.",
          "Choose **Save print copy (.PDF)** and print at 100% with the same settings. The player checks every page, including the ones outside the preview.",
        ],
        note: "The correction applies only to this PDF copy. The song, printer driver, regular PDF and GEM image keep their settings.",
      },
      {
        title: "Match an old printer",
        body: "A Notator printer file can tell you how far apart the staves were and how large the page should be. The score grid and the printer’s dots per inch can differ.",
        steps: [
          "If the song already has the original driver, open **IMG / PDF**. Otherwise, work on a copy and choose **Layout / Staff → Load .PRT…** first. This replaces the printer settings in the song.",
          "Under **Page size**, select **Song printer**. Check the PDF dimensions below the preview. If the size says **Estimated**, expand the printer name, enter both resolutions and choose **Apply size**.",
          "To match a draft print, turn on **Match the 3.21 draft printer**. Check the right side of the score for missing notes. On an Atari SMM804, **Match the 3.21 paper feed** overlaps one row per pass. Leave these off for a clearer copy.",
          "Choose **Compare print…** for a .PRN or .BIN capture from that driver. You can open the whole Print Single Pattern job. For an Atari SLM, use a single bitmap from the laser printer call. A matching .IMG also works.",
          "Use **Next** and **Previous** to turn both prints together. If the archived job starts at another bar, set **Capture page** to the sheet you want. Switch between the original, the new page and the differences. On a driver marked **Manual feed**, the Atari waited for a keypress between sheets.",
          "Use **Fit page** to see the paper shape. Choose **Actual pixels** to examine each dot. Changing the size in this window leaves the music and .PRT alone.",
        ],
        note: "The capture stays on this device. You can compare the ink without connecting a printer. The PDF covers the printable area, so check your paper margins before printing.",
      },
      {
        title: "Compare a saved Atari print with a new page",
        body: "Open **IMG / PDF** and select the printer, parts and range used for the old print. Go to the page you want to check. Choose **Compare .IMG…** and open the matching monochrome GEM image. The file stays on this device.",
        steps: [
          "Use **Preview** to switch between the original, the new print and the differences. Both pages must have the same pixel dimensions.",
          "Blue marks dots found only in the new print. Orange marks dots found only in the original. Use **Actual pixels** for small details. At page scale, overlapping colors appear purple.",
          "Set **Tolerance** to **Exact dots** to check every pixel. Allowing four dots hides small shifts while keeping a missing note or displaced bracket visible.",
        ],
        note: "The download always contains the new print. The reference and the difference colors stay out of the saved page.",
      },
      {
        title: "Check a very narrow part",
        body: "On a narrow 4/4 part, the Atari sometimes repeated the same beat on the next line. **IMG → Match the 3.21 narrow page** reproduces the first sheet when this happens. If the beat still repeats at the bottom, the export ends there. Leave the option off when you need the whole song.",
      },
      {
        title: "Match a slur that crosses the wrong notes",
        body: "On a very short slur at a line break, the original printer could draw the continuation on the far side of the page. If you need that detail, open **IMG** and select **Match the 3.21 slur**. The preview takes you to the first affected page. Leave it off to keep the curve over its phrase.",
      },
      {
        title: "Follow a bracket that changes sides",
        body: "When three bars fit into two display steps, the Atari can draw one part of the bracket above the staff and another below. The same song can print differently on the next run. If you have an original .IMG, compare it on the first page and select **Match the 3.21 print grid**. Then set **End bracket** to **Match original .IMG**. Check the preview before saving. This setting can hide the third bar.",
        note: "Without an image, use the last note’s stem or choose **Above** or **Below**. Leave the print grid option off to show all three bars. Nothing changes in the song.",
      },
      {
        title: "Match the end of an old printout",
        body: "Some Atari prints have an extra 3 below the music or a tie running off the page. Select the part. To use the original range, choose **Saved ticks** under **Pages and print range**. On a phone, open **More** first. Open **IMG** and choose a Notator 3.21 or song printer.",
        note: "On eligible parts, choose **Match the 3.21 end bracket** or **Match the 3.21 end tie**. Check **Fit page** before downloading. These settings affect only the print.",
      },
      {
        title: "Check the physical size",
        body: "Inspect the print preview before making a full set. Browser margins, headers and scaling can move the music. Check the page size and compare one test sheet at actual size. If a mark appears clipped in the preview, return to the score layout and adjust the spacing first.",
      },
    ],
    related: ["edit-score", "chords-and-lyrics", "drum-score"],
  },
];
