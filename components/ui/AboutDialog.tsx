"use client";

import { NativeDialog } from "@/components/ui/NativeDialog";

interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
}

const CREDITS = [
  {
    name: "Notator SL",
    desc: "C-Lab / eMagic (Gerhard Lengeling)",
  },
  {
    name: "son2midi",
    desc: "Simon Cozens",
    url: "https://github.com/simoncozens/son2midi",
  },
  {
    name: "WebAudioFont",
    desc: "Sergey Surikov",
    url: "https://github.com/surikov/webaudiofont",
  },
  {
    name: "RetroGhidra",
    desc: "Andrew Dunstan",
    url: "https://github.com/hippietrail/RetroGhidra",
  },
  {
    name: "Atari ST Community",
    desc: "For preserving these files",
  },
];

export function AboutDialog({ open, onClose }: AboutDialogProps) {
  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="About Notator Online"
      widthClass="w-[400px]"
      bodyClassName="px-5 py-4"
      id="about-dialog"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="notator-btn mx-auto rounded border-notator-border px-6 py-1 text-[11px] text-notator-text-muted hover:border-notator-accent hover:text-notator-accent"
        >
          OK
        </button>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1 text-center">
          <div className="text-lg font-bold tracking-[0.2em] text-notator-text">
            N O T A T O R
          </div>
          <div className="flex items-center justify-center gap-2">
            <span className="text-sm font-bold text-notator-accent">3.21</span>
            <span className="text-notator-text-dim">web</span>
          </div>
          <div className="mt-2 text-[10px] text-notator-text-muted">
            The Atari ST Sequencer, in your browser
          </div>
        </div>

        <div className="notator-menu-separator" />

        <div className="text-center">
          <div className="mb-1 text-[10px] uppercase tracking-widest text-notator-text-dim">
            Created by
          </div>
          <div className="text-sm font-bold text-notator-text">
            William Reiske
          </div>
        </div>

        <div className="notator-menu-separator" />

        <div>
          <div className="mb-2 text-[10px] uppercase tracking-widest text-notator-text-dim">
            Credits &amp; Acknowledgments
          </div>
          <div className="space-y-1.5">
            {CREDITS.map((credit) => (
              <div key={credit.name} className="flex items-start gap-2">
                <span className="mt-0.5 text-notator-accent">▸</span>
                <div>
                  {credit.url ? (
                    <a
                      href={credit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-notator-accent transition-colors hover:text-notator-accent-hover"
                    >
                      {credit.name}
                    </a>
                  ) : (
                    <span className="font-bold text-notator-text">
                      {credit.name}
                    </span>
                  )}
                  <span className="text-notator-text-muted">
                    {" "}
                    — {credit.desc}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="notator-menu-separator" />

        <div className="flex flex-wrap items-center justify-center gap-3 text-[10px]">
          <a
            href="https://notator.online"
            target="_blank"
            rel="noopener noreferrer"
            className="text-notator-accent transition-colors hover:text-notator-accent-hover"
          >
            notator.online ↗
          </a>
          <span className="text-notator-border">│</span>
          <a
            href="https://github.com/wreiske/notator-web"
            target="_blank"
            rel="noopener noreferrer"
            className="text-notator-accent transition-colors hover:text-notator-accent-hover"
          >
            GitHub ↗
          </a>
          <span className="text-notator-border">│</span>
          <span className="text-notator-text-dim">MIT License</span>
        </div>
      </div>
    </NativeDialog>
  );
}
