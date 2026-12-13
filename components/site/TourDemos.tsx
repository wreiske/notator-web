"use client";

import { useState } from "react";
import { Check, FileMusic, SlidersHorizontal, History, RotateCcw } from "lucide-react";
import { ArrowLink } from "./Shared";

const formats = [
  [
    ".SON",
    "Open a song",
    "Drop a song on the player or use Open .SON. Choose a library file to work on its saved version.",
    "getting-started",
  ],
  [
    ".BON",
    "Open a backup",
    "Use the full song picker for a backup made by the original program. Save a separate .SON copy before editing.",
    "son-file-format",
  ],
  [
    ".ST",
    "Read a disk image",
    "Use the song picker to browse an uncompressed FAT12 disk image on your device. Open a song or look for additional recoverable files.",
    "atari-disk-images",
  ],
  [
    ".MID",
    "Import a MIDI file",
    "Start a new 3.21 song. Choose File → Import Standard MIDI (.MID). Save a separate .SON if you want to keep editing in Notator.",
    "import-midi",
  ],
];
const gear = [
  [
    "HR-16",
    "Alesis HR-16 / HR-16B",
    "Preview a kit, an individual pad or a recorded drum machine song. Save the hits as MIDI. The RAM backup contains performance settings and sequences, without the original samples.",
    "hr16",
  ],
  [
    "K1",
    "Kawai K1 / K1m",
    "Follow the sections of a Multi to the Singles they use. Check velocity ranges and listen for timed percussion hits. A missing card can leave a section without its source.",
    "kawai-k1",
  ],
  [
    "U-20",
    "Roland U-20 / U-220",
    "Load related DT1 files together. Inspect temporary and stored sound patches, timbres, rhythm keys and PCM card references before staging complete parts.",
    "roland-u20",
  ],
  [
    "M1",
    "Korg M1",
    "Browse programs, combinations and kits. Try a split or a velocity switch. A Multi keeps its original channel layout. The preview approximates the oscillator families.",
    "korg-m1",
  ],
  [
    "GS",
    "Roland Sound Canvas",
    "Inspect a GS part or find one hit by key in a drum map. Hear a local approximation of a variation tone and its effect sends. Some models use different bulk layouts.",
    "sound-canvas",
  ],
];
const sheets = [
  [
    "Triplets",
    2,
    "Four groups of three. In the first three groups, a rest occupies the middle position.",
  ],
  [
    "Mixed groups",
    5,
    "Groups of six and three share the same bar. Look at the numbers under the beams.",
  ],
  [
    "Quintuplets",
    8,
    "Five notes fit into one beat. Compare the bracket above the five notes with the following quarter note.",
  ],
] as const;

export function ScoreDemo() {
  const [choice, set] = useState(0);
  const [, pattern, caption] = sheets[choice];
  return (
    <figure className="nt-sample nt-score-sample">
      <div className="nt-tag">N_TUPLET.SON · Pattern {pattern}</div>
      <div className="nt-page-paper">
        {/* This SVG is generated directly from the public demo by scripts/site-scores.cjs. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img width={742} height={140} src={"/studio/pattern-" + pattern + ".svg"} alt={caption} />
      </div>
      <div className="nt-chips" role="group" aria-label="Select a score example">
        {sheets.map(([name, num], i) => (
          <button key={num} onClick={() => set(i)} aria-pressed={i === choice}>
            {name}
          </button>
        ))}
      </div>
      <figcaption aria-live="polite">{caption}</figcaption>
    </figure>
  );
}

export function SelectExample({ device = false }: { device?: boolean }) {
  const data = device ? gear : formats;
  const [choice, set] = useState(0);
  const [, title, body, slug] = data[choice];
  const Icon = device ? SlidersHorizontal : FileMusic;
  return (
    <div className="nt-sample">
      <div className="nt-tag">
        <Icon size={19} aria-hidden />
        {device ? "Sound bank reader" : "Supported files"}
      </div>
      <div
        className="nt-chips"
        role="group"
        aria-label={device ? "Select instrument" : "Select file type"}
      >
        {data.map(([name], i) => (
          <button key={name} onClick={() => set(i)} aria-pressed={i === choice}>
            {name}
          </button>
        ))}
      </div>
      <div className="nt-choice" aria-live="polite">
        <h2>{title}</h2>
        <p>{body}</p>
        <ArrowLink href={"/guides/" + slug}>
          {device ? "Open device guide" : "Read the guide"}
        </ArrowLink>
      </div>
    </div>
  );
}

const initial = ["Original upload", "Added a bass line", "Changed the ending"];
export function HistoryExample() {
  const [from, set] = useState<number>();
  const rows = from === undefined ? initial : [...initial, initial[from]];
  return (
    <div className="nt-sample">
      <div className="nt-tag">
        <History size={19} aria-hidden />
        Example history
      </div>
      <ol className="nt-history" reversed>
        {rows
          .map((label, i) => (
            <li key={i}>
              <b>r{i + 1}</b>
              <span>{label}</span>
              {i === rows.length - 1 ? (
                <strong>
                  <Check size={14} aria-hidden />
                  Current
                </strong>
              ) : (
                from === undefined && (
                  <button onClick={() => set(i)} aria-label={"Restore example revision " + (i + 1)}>
                    Restore
                  </button>
                )
              )}
            </li>
          ))
          .reverse()}
      </ol>
      <div className="nt-revision" role="status">
        {from === undefined ? (
          "A simulation only. Choose an earlier take to try it."
        ) : (
          <>
            Restored r{from + 1} as r4. The other takes are still available.
            <button onClick={() => set(undefined)}>
              <RotateCcw size={14} aria-hidden />
              Reset example
            </button>
          </>
        )}
      </div>
    </div>
  );
}
