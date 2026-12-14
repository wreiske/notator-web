import type { Action, Guide } from "../types";

const example: Action = ["Try the score example", "/player?demo=example"];

export const notationGuides: Guide[] = [
  {
    slug: "note-signs",
    topic: "Scores",
    art: "score",
    title: "Make a score accent change how a note plays",
    description:
      "Compare a written accent with an attached sign, adjust velocity and staccato length with MIDI Meaning and inspect the underlying performance.",
    keywords:
      "score accent articulation MIDI meaning note signs fixed velocity staccato notation fermatas gate handgrip chords",
    action: example,
    parts: [
      {
        title: "Read the note before you change it",
        body: "Open a copy in **Edit → Music Score Editor**. Pick a populated part in **Written** view and enable **Split Events**. Find one long, moderately loud note. Write down its velocity and length. You’ll use those numbers to tell a change in playback from a change in appearance.",
      },
      {
        title: "Set up MIDI Meaning",
        body: "From the main page, open **MIDI → MIDI Options, Thru & Chase** and choose **Meaning**. Turn on **MIDI Meaning** if you want to hear the articulation. Choose **Save MIDI Meaning**. Existing notes keep their current values until you work on them.",
        table: [
          ["Choice", "Result when placing a sign"],
          ["MIDI Meaning off", "A written sign only"],
          ["Additive accent", "Adds the configured amount to the velocity"],
          ["Fixed velocities", "Uses the configured velocity for that accent"],
          ["Staccato divisor", "Shortens the played length down to a minimum of one tick"],
        ],
      },
      {
        title: "Attach the accent",
        body: "Reopen the same score and find your note.",
        steps: [
          "Choose **Note signs** and select an accent. Click the note. Shift-click applies to the displayed chord.",
          "Check the velocity in Split Events. Play from one beat before the change.",
          "Try a staccato sign. Compare the sounding length with the written note on the staff.",
        ],
        note: "For a separate accent that you can position on the page, choose **Markings → Accent**. This creates a separate event.",
      },
      {
        title: "Remove or undo",
        body: "With **Erase Note/Sym**, click directly on the sign. Removing a fixed accent sets the velocity to 64. An added accent may have been clipped at 127. For the original values, undo the placement before making further changes. Repeated staccato placements can shorten the same note again.",
      },
    ],
    related: ["edit-score", "event-list-matrix", "print-score"],
  },
  {
    slug: "chords-and-lyrics",
    topic: "Scores",
    art: "keys",
    title: "Add chord names, guitar grids and lyrics",
    description:
      "Prepare a lead sheet with chord symbols, six-string diagrams and syllables under the melody. Adjust each mark and check the printed result.",
    keywords:
      "score chords lyrics text guitar chord grid diagram melody fret six string lead sheet notation Am7 sheet music",
    action: example,
    parts: [
      {
        title: "Choose the part and bar",
        body: "Open **Edit → Music Score Editor** and select the melody in **Written** view. Start with a bar that has two chord changes and a few separated notes. On a small screen, open **Tools** to reach the symbol palette.",
      },
      {
        title: "Write the harmony",
        body: "Choose **CHORD** and tap the staff at the first change. Enter a chord name like **Am7** and choose **Insert**. Add the next change at its own position. Return to **Select / Seek** and select a chord to inspect its root, text and offsets.",
        table: [
          ["Entry", "Try this for"],
          ["Am7", "A minor seventh"],
          ["F#maj7", "A sharp root and major seventh"],
          ["Am|7", "Separate lower and upper chord text"],
        ],
        note: "Chord text labels the harmony. To hear a chord, enter or record the actual notes on a musical track.",
      },
      {
        title: "Add a guitar shape",
        body: "Choose **Markings → Guitar grid**. Pick a shape or build one with the fret controls.",
        steps: [
          "Check all six strings. The area above the nut sets open and muted strings.",
          "Choose **Above staff** or **Below staff**, then position the diagram.",
          "Select the chord name to inspect the stored mark. Click the diagram to change a string. The arrow keys move within the fret control.",
        ],
      },
      {
        title: "Fit the words",
        body: "Choose **LYRICS** and place one syllable under its sung note. Use **TEXT** for directions such as “repeat softly”. Switch to **Page** and check the densest part of the line. Adjust crowded marks with the X and Y offsets. Use [print preview](/guides/print-score) to check the words and diagrams at the final page size.",
        steps: [
          "Choose a **Font style** from 1 to 16. To change it later, select the label and edit it in the inspector.",
          "Use **Text position** to center a direction over a note, start at its left edge, align to either margin or center it across the line. A line or margin setting ignores the horizontal offset.",
          "End a lyric with a hyphen when it leads into the next syllable. On an Atari printer page the hyphen replaces the extra space at the end of the word.",
        ],
        note: "For chords, **Layout / Staff → Fonts** sets separate styles for the root and the suffix. The change applies to chord names throughout the song.",
      },
    ],
    related: ["edit-score", "polyphonic-score", "print-score"],
  },
];
