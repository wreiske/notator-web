import {
  ArrowRight,
  Cable,
  CirclePlay,
  Clock3,
  Cloud,
  Drum,
  FileMusic,
  FolderClosed,
  History,
  KeyboardMusic,
  ListMusic,
  Music2,
  Pause,
  Piano,
  RadioTower,
  Save,
  SlidersHorizontal,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import type { Figure } from "@/lib/site/types";

type Point = [LucideIcon, string, string];
const stories: Record<
  Exclude<Figure, "loop">,
  { points: [Point, Point, Point]; caption: string }
> = {
  wire: {
    points: [
      [Piano, "Keyboard", "MIDI out"],
      [Cable, "Interface", "MIDI in"],
      [Volume2, "Browser synth", "Audio out"],
    ],
    caption: "Follow a key press through the interface to your speakers.",
  },
  drive: {
    points: [
      [FileMusic, "Local .SON", "On your device"],
      [Cloud, "Upload", "My files"],
      [FolderClosed, "Library", "Private"],
    ],
    caption: "The upload creates a separate copy in your private library.",
  },
  versions: {
    points: [
      [Save, "Revision 3", "Bass take"],
      [History, "Revision 4", "New ending"],
      [Save, "Revision 5", "Restored r3"],
    ],
    caption:
      "Restoring revision 3 creates a new revision. The previous ending remains in history while retained.",
  },
  first: {
    points: [
      [CirclePlay, "Start", "0"],
      [Pause, "Pause", "Space"],
      [Music2, "Continue", "Period"],
    ],
    caption: "On the main screen, press Enter to stop. Press it again to rewind.",
  },
  timing: {
    points: [
      [ListMusic, "Ports A + B", "Two parts"],
      [Cable, "One cable", "Shared queue"],
      [RadioTower, "Module", "In sequence"],
    ],
    caption:
      "A single physical output sends one message at a time. Both logical ports share its transmission time.",
  },
  routing: {
    points: [
      [Drum, "Kick + snare", "Track names"],
      [SlidersHorizontal, "Channel A9", "Source"],
      [Volume2, "Kit on A10", "GM route"],
    ],
    caption: "Example of a drum assignment for General MIDI on port A.",
  },
  score: {
    points: [
      [FileMusic, "Written", "One phrase"],
      [Clock3, "Track loop", "4 passes"],
      [Music2, "Playback", "Four phrases"],
    ],
    caption: "The playback view expands a loop without adding notes to the source.",
  },
  ports: {
    points: [
      [KeyboardMusic, "Port A", "Ch 1–16"],
      [KeyboardMusic, "Port B", "Ch 1–16"],
      [KeyboardMusic, "Port C", "Ch 1–16"],
    ],
    caption: "Each of the six independent outputs can address sixteen channels.",
  },
};
export function Diagram({ kind }: { kind: Figure }) {
  if (kind === "loop")
    return (
      <figure className="nt-diagram nt-pattern">
        <div aria-hidden>
          {["Source", "Repeat 1", "Repeat 2", "Repeat 3"].map((s) => (
            <div key={s}>
              <span>{s}</span>
              <div>
                <i />
                <i />
                <i />
                <i />
              </div>
            </div>
          ))}
        </div>
        <figcaption>
          One bar of four hits, played four times. The orange note is the same event on every pass.
        </figcaption>
      </figure>
    );
  const { points, caption } = stories[kind];
  return (
    <figure className="nt-diagram">
      <ol>
        {points.map(([Icon, label, detail], i) => (
          <li key={label}>
            {i > 0 && <ArrowRight aria-hidden size={18} />}
            <Icon size={28} strokeWidth={1.75} aria-hidden />
            <strong>{label}</strong>
            <span>{detail}</span>
          </li>
        ))}
      </ol>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
