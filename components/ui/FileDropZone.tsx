"use client";

import { useRef, useState } from "react";
import artwork from "@/lib/site/artwork.json";

interface FileDropZoneProps {
  onFileLoad: (buffer: ArrayBuffer, fileName: string) => void;
  onError: (message: string) => void;
}

export function FileDropZone({ onFileLoad, onError }: FileDropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function open(file: File) {
    if (!/\.son$/i.test(file.name)) {
      onError("Choose one .SON file. For .BON backups and .ST disks, use Library & disk images.");
      return;
    }
    try {
      onFileLoad(await file.arrayBuffer(), file.name);
    } catch {
      onError("Could not read this file. Try opening another .SON file.");
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".son,.SON"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void open(file);
        }}
      />
      <button
        type="button"
        id="file-drop-zone"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length > 1) {
            onError("Open one song at a time, or use My files to upload multiple songs.");
            return;
          }
          const file = e.dataTransfer.files[0];
          if (file) void open(file);
        }}
        className="song-drop"
        data-dragging={dragging}
      >
        <picture>
          <source type="image/avif" srcSet={artwork.disk} sizes="min(25vw, 134px)" />
          {/* Local, pre-sized artwork shared with the getting started guide. */}
          <img src="/studio/art/disk.webp" alt="" width={134} height={134} />
        </picture>
        <span className="drop-caption">
          <strong>{dragging ? "Drop to open" : "Open a .SON file"}</strong>
          <small>Drop a file here to play it locally.</small>
        </span>
        <span className="drop-choose">Choose file</span>
      </button>
    </>
  );
}
