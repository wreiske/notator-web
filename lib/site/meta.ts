import type { Metadata } from "next";
import artwork from "./artwork.json";

export const origin = "https://notator.online";
export const brand = "Notator Online";
export const source = "https://github.com/wreiske/notator-web";
export const evidence = source + "/blob/main/tools/oracle/321.md";
export const report = source + "/blob/main/docs/parity.md";
export const published = "2026-12-16";
export const absolute = (path: string) => new URL(path, origin).href;

export const publicPages = {
  "/": [
    "Notator Online — Atari ST .SON to MIDI Converter & Sequencer",
    "Play, edit, and convert Atari ST Notator SL and Creator .SON files to MIDI (.MID) in your browser. Free online .SON player, score editor, and MIDI studio.",
  ],
  "/son-to-midi": [
    "Atari ST .SON to MIDI Converter (Online)",
    "Convert Atari ST C-Lab Notator SL and Creator .SON, .BON, and .ST disk files to Standard MIDI (.MID) free in your browser. DAW-ready, private, no install.",
  ],
  "/features": [
    "Sequencer features for Notator SL and Creator",
    "Tour the piano roll, event list, score editor, groove tools and MIDI routing. See what browser playback, cloud saves and shared drives add to Notator.",
  ],
  "/guides": [
    "Atari ST Notator guides & .SON to MIDI how-tos",
    "Learn how to open an Atari ST .SON file, convert .SON to MIDI (.MID), recover songs from .ST disk images, connect MIDI gear, edit notes, and print scores.",
  ],
  "/compatibility": [
    "Notator SL 3.21 compatibility checklist",
    "Compare Notator Online with the Atari ST sequencer. Check playback, editing, groove, score and MIDI hardware features against the original program.",
  ],
  "/demos": [
    "Atari ST .SON demo songs",
    "Listen to short arrangements, then open the original Notator songs in the sequencer. Explore tempo changes, drum maps, polyphony and tuplets.",
  ],
  "/whats-new": [
    "What’s different from Atari Notator?",
    "Compare a classic Atari ST studio with Notator Online. Try local disk recovery, Auto Map, private storage, shared playback and revision history.",
  ],
  "/glossary": [
    "Notator & MIDI glossary",
    "Look up Atari song formats, MIDI commands, arrangement and score terms. See examples and follow a guide for each task in Notator Online.",
  ],
  "/faq": [
    "Notator Online FAQ — .SON files, MIDI export & Atari ST",
    "Answers about opening Atari ST .SON files, converting .SON to .MID, reading .ST floppy images, Auto Map, Web MIDI hardware, and private cloud storage.",
  ],
  "/about": [
    "About the Notator Online project",
    "How Notator Online reads Atari songs, checks its Rust sequencer against Notator SL 3.21 and helps musicians preserve their music.",
  ],
  "/player": [
    "Play, edit & convert Notator .SON files online",
    "Open an Atari ST Notator SL or Creator .SON, .BON, or .ST disk image in your browser. Play with built-in GM sounds, edit MIDI tracks, print scores, or export .MID.",
  ],
  "/community": [
    "Community songs and Atari ST studios",
    "Explore public Notator songs. Listen to original arrangements, discover hardware setups and share a song from your own collection.",
  ],
} as const;
export type StaticPath = keyof typeof publicPages;
export const shareImage = (path: string) =>
  "/studio" + (path === "/" ? "/notator-online" : path) + ".jpg";
export const shareImageUrl = (path: string) =>
  absolute(path === "/" ? artwork.atariCard : shareImage(path));

export function pageMeta(
  path: string,
  name: string,
  description: string,
  article = false,
): Metadata {
  const title = name.includes(brand) ? name : name + " · " + brand;
  const picture = { url: shareImageUrl(path), width: 1200, height: 630, alt: name };
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: absolute(path) },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
    openGraph: {
      title,
      description,
      url: absolute(path),
      siteName: brand,
      locale: "en_US",
      images: [picture],
      ...(article
        ? { type: "article", publishedTime: published, modifiedTime: published, authors: [brand] }
        : { type: "website" }),
    },
    twitter: { card: "summary_large_image", title, description, images: [picture] },
  };
}
export function meta(path: StaticPath) {
  const [title, description] = publicPages[path];
  return pageMeta(path, title, description);
}
export function privateMeta(title: string): Metadata {
  return {
    title: title + " · " + brand,
    robots: { index: false, follow: false, noarchive: true },
    referrer: "no-referrer",
  };
}
