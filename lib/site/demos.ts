import { DEMO_FILES } from "@/lib/notator/demos";

const selections = [
  [
    "alexa",
    "Alexa’s Song",
    "Follow the arrangement",
    "Let the opening bar pass. Watch the drums, BassLine and guitar parts enter. Follow 18 arrangement entries or press K on the main screen to see how they fit together.",
    "getting-started",
  ],
  [
    "saving02",
    "Tempo changes",
    "Listen to the tempo map",
    "Watch the tempo counter during the six-entry arrangement. Check the 28 entries in the tempo map before exporting to a DAW.",
    "export-midi",
  ],
  [
    "savingrc",
    "A different take",
    "Compare arrangements",
    "Open this four-entry arrangement after SAVING02. Look for the string, choir and organ tracks and compare where each part enters.",
    "arrange-patterns",
  ],
  [
    "drummap",
    "Drum map",
    "Read percussion",
    "Select pattern 1 and compare the Example and Raw tracks. Open the Drum Map to see how a trigger key gets a position on the staff.",
    "drum-score",
  ],
  [
    "example",
    "Score tutorial",
    "Study accidentals",
    "Start with pattern 2. Choose the Example track in Music Score Editor and compare its accidentals with the Raw and Exercise tracks.",
    "edit-score",
  ],
  [
    "polyphon",
    "Polyphony",
    "Separate the voices",
    "Open the score for pattern 1. Look at the 9/8 meter and the independent voices. Compare the original channels in Split Events.",
    "polyphonic-score",
  ],
  [
    "tuplets",
    "Tuplets",
    "Read a five-note group",
    "Compare triplets in pattern 2 with the group of five in pattern 8. Check how the stems and brackets change in the printed score.",
    "polyphonic-score",
  ],
  [
    "autoload",
    "Empty template",
    "Write the first note",
    "This file starts silent. Pick an empty track and use Step Input to enter four quarter notes. Save a .SON copy under a name of your own.",
    "new-song",
  ],
];
export const demos = selections.map(([id, title, task, summary, guide], i) => {
  const file = DEMO_FILES.find((f) => f.id === id)!;
  return {
    ...file,
    title,
    task,
    summary,
    guide,
    preview: i < 3 ? "/listen/" + id + ".mp3" : undefined,
    url: "/player?demo=" + id,
  };
});
