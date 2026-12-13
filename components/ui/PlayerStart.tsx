import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  ChevronRight,
  Drum,
  FolderOpen,
  Library,
  ListMusic,
  Metronome,
  Music,
  Piano,
  Plus,
  Rows3,
} from "lucide-react";
import { DEMO_FILES } from "@/lib/notator/demos";
import { FileDropZone } from "./FileDropZone";

const icons = {
  alexa: AudioLines,
  drummap: Drum,
  saving02: Metronome,
  savingrc: Rows3,
  example: Music,
  polyphon: Piano,
  tuplets: ListMusic,
  autoload: Plus,
};

interface PlayerStartProps {
  onFileLoad: (buffer: ArrayBuffer, fileName: string) => void;
  onError: (message: string) => void;
  onNew: () => void;
  onPicker: () => void;
  onDemo: (path: string, name: string) => void;
  children?: ReactNode;
}

export function PlayerStart({
  onFileLoad,
  onError,
  onNew,
  onPicker,
  onDemo,
  children,
}: PlayerStartProps) {
  return (
    <main className="player-start">
      <header>
        <div>
          <p className="player-kicker">Notator SL 3.21</p>
          <h1>Open a song</h1>
        </div>
        <div className="start-actions">
          <Link prefetch={false} href="/files">
            <FolderOpen size={17} aria-hidden /> My files
          </Link>
          <button type="button" id="landing-new-song-btn" onClick={onNew}>
            <Plus size={17} aria-hidden /> New blank song
          </button>
        </div>
      </header>
      <section className="start-sources" aria-label="Open a file">
        <FileDropZone onFileLoad={onFileLoad} onError={onError} />
        <button type="button" className="open-library" onClick={onPicker}>
          <Library size={19} aria-hidden />
          <span>
            <strong>Library &amp; disk images</strong>
            <small>Browse saved songs, shared drives, .BON backups and .ST disks.</small>
          </span>
          <ChevronRight size={18} aria-hidden />
        </button>
      </section>
      {children}
      <section aria-labelledby="demo-heading">
        <div className="start-group">
          <h2 id="demo-heading">Atari ST demos</h2>
          <Link href="/community" prefetch={false}>
            Community songs <ArrowUpRight size={16} aria-hidden />
          </Link>
        </div>
        <div className="start-demos">
          {DEMO_FILES.map(({ id, name, path, desc, bpm }) => {
            const Icon = icons[id as keyof typeof icons] ?? Music;
            return (
              <button
                key={name}
                type="button"
                onClick={() => onDemo(path, name)}
                id={`demo-${name.replace(/\./g, "-")}`}
              >
                <span className="demo-art">
                  <Icon size={19} aria-hidden />
                </span>
                <span className="demo-description">
                  <strong>{name}</strong>
                  <small>{desc}</small>
                </span>
                <span className="demo-bpm">{bpm} BPM</span>
                <ChevronRight size={16} aria-hidden />
              </button>
            );
          })}
        </div>
      </section>
      <nav aria-label="Player guides">
        <Link prefetch={false} href="/guides/getting-started">
          <BookOpen size={16} aria-hidden /> Getting started
        </Link>
        <Link prefetch={false} href="/guides/connect-midi">
          MIDI setup
        </Link>
        <Link prefetch={false} href="/guides/no-sound">
          No sound?
        </Link>
      </nav>
    </main>
  );
}
