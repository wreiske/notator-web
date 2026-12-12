"use client";

import { useRef, useState } from "react";

interface FileDropZoneProps {
  onFileLoad: (buffer: ArrayBuffer, fileName: string) => void;
  onError: (message: string) => void;
}

export function FileDropZone({ onFileLoad, onError }: FileDropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function open(file: File) {
    if (!/\.son$/i.test(file.name)) {
      onError("Choose a Notator or Creator song with the .SON extension.");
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
          const file = e.dataTransfer.files[0];
          if (file) void open(file);
        }}
        className={`song-drop flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-7 text-center transition-colors sm:py-10 [&>*]:pointer-events-none ${
          dragging
            ? "border-notator-green bg-notator-green/10"
            : "border-notator-border-bright bg-notator-surface/50 hover:border-notator-accent hover:bg-notator-surface"
        }`}
      >
        <svg
          width="44"
          height="44"
          viewBox="0 0 44 44"
          aria-hidden="true"
          fill="none"
          strokeWidth="2"
          stroke="currentColor"
          className="mb-1 text-notator-accent"
        >
          <path d="M5 4h28l6 6v30H5z" fill="currentColor" fillOpacity=".14" />
          <path d="M12 4v13h19V4M11 40V24h22v16M25 8v5M16 30h12M16 35h8" />
        </svg>
        <span className="text-base font-bold">
          {dragging ? "Drop to open" : "Open a .SON file"}
        </span>
        <span className="text-xs text-notator-text-muted">
          Drop a file here or click to browse
        </span>
        <span className="mt-2 rounded bg-notator-highlight px-5 py-2 text-sm font-bold text-white">
          Choose file
        </span>
      </button>
    </>
  );
}
