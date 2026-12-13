import { MIDI_SOURCES, sourceIndex, sourceLabel } from "./source";
import type { SongData, SysExEvent, TrackEvent } from "@/lib/son-parser/types";
import { gsVoices, type GsLibrary } from "./sound-canvas";
import { hrLibraries, hrSlot, type Hr16Library } from "./hr16";
import { u20Libraries, type U20Library } from "./roland-u20";
import { k1Libraries, type K1Library } from "./kawai-k1";
import { M1, m1Libraries, type M1Library } from "./korg-m1";
import { isLocalProfile, universalVolume, type RoutedProfile } from "./device-profile";
import { decodeDumps, GS, HR16, K1, k1Slot, U20, type DevicePart } from "./device-dumps";

export type DeviceEvidence = {
  displayName: string;
  source: "sysex" | "name" | "both";
  messageCount: number;
  sysexCount: number;
  /** Zero-based sources (port * 16 + channel). A device ID alone never creates a channel. */
  channels: number[];
  evidence: string[];
};

export type DeviceChannel = {
  devices: string[];
  /** Original, zero-based MIDI Program Changes. */
  programs: number[];
  patchName: string | null;
  /** Suggested zero-based General MIDI voice, if a conversion is supported. */
  program: number | null;
  drum: boolean;
  confidence: "high" | "medium" | "low" | null;
  evidence: string[];
  /** Only unambiguous presets are offered to the built-in player. */
  profile?: RoutedProfile;
  backup?: boolean;
};

export type BankHint = {channel:number; port:number; program:number};
export type DeviceSetup = {
  namedPrograms?: Record<string,BankHint[]>;
  gs?: GsLibrary[];
  m1?: M1Library[];
  k1?: K1Library[];
  u20?: U20Library[];
  hr16?: Hr16Library[];
  channels: DeviceChannel[];
  devices: DeviceEvidence[];
  warnings: string[];
  sysexCount: number;
  masterVolumes: number;
  programCount: number;
};

/** A matching number makes a useful starting point for a local audition.
 * It never establishes the contents of a programmable slot. */
export function bankHint(setup:DeviceSetup,name:string):BankHint|undefined{
  const matches=setup.namedPrograms?.[name];
  if(matches?.length!==1) return;
  const [hint]=matches;
  const ch=setup.channels[sourceIndex(hint.channel, hint.port, setup.channels.length)];
  if(ch?.devices.length===1 && ch.programs.length===1) return hint;
}

function deviceLabel(name: string) {
  if (/\bm[- ]?1r?\b/i.test(name)) return M1;
  if (/\bhr[- ]?16b?(?!\d)/i.test(name)) return HR16;
  if (/\bu[- ]?2?20\b/i.test(name)) return U20;
  if (/\bk[- ]?1m?\b/i.test(name)) return K1;
  if (/\bk[- ]?5\b/i.test(name)) return "Kawai K5";
  if (/^quad(?:ra?v[er]?b|rvrb|vrb)/i.test(name)) return "Alesis QuadraVerb";
  if (/^sc(?:[- ]?\d{1,3}|[- ](?:power|drum|setup|sex))\b/i.test(name)) return GS;
  return null;
}

function describeProgram(name: string, channel: number, program: number): DevicePart {
  if (name === HR16) {
    const slot = String(program % 100).padStart(2, "0");
    return {
      channel, patch: `Pattern / song ${slot}`, detail: "Drum machine · stored pattern or song",
      gm: "drum", confidence: "medium",
    };
  }
  if (name === K1) return { channel, patch: k1Slot(program), detail: "Normal mode · programmable patch" };
  if (name === U20) return { channel, patch: `Program ${program}`, detail: "Patch or timbre depends on the receive mode" };
  return { channel, patch: `Program ${program}`, detail: "Device program" };
}

function add<T>(list: T[], item: T, limit = 16) {
  if (list.length < limit && !list.includes(item)) list.push(item);
}

const MAX_PACKETS = 1024;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

/**
 * Inspect the file once, outside playback. A named Program Change is a hint
 * about the target hardware. Only a known program convention or decoded
 * part can produce a suggestion. No SysEx bytes leave this function.
 */
export function analyzeDeviceSetup(song: SongData): DeviceSetup {
  const count = song.channelConfig?.programs.length === MIDI_SOURCES ? MIDI_SOURCES : 16;
  const channels: DeviceChannel[] = Array.from({ length: count }, () => ({
    devices: [], programs: [], patchName: null, program: null, drum: false, confidence: null, evidence: [],
  }));
  const devices = new Map<string, DeviceEvidence>();
  const namedPrograms:Record<string,BankHint[]>={};
  const warnings: string[] = [];
  const warn = (message: string) => add(warnings, message, 6);
  const conflicts = new Set<number>();
  const ports = channels.map(() => new Set<number>());
  let masterVolumes = 0, sysexCount = 0, programCount = 0, bytes = 0;

  function record(name: string, source: "sysex" | "name", detail: string) {
    const device: DeviceEvidence = devices.get(name) ?? {
      displayName: name, source, channels: [], messageCount: 0, sysexCount: 0, evidence: [],
    };
    if (device.source !== source) device.source = "both";
    device.messageCount++;
    if (source === "sysex") device.sysexCount++;
    add(device.evidence, detail, 8);
    devices.set(name, device);
    return device;
  }

  function part(device: DeviceEvidence, voice: DevicePart, port: number, origin: string, source: "name" | "sysex", muted: boolean) {
    const { channel, gm, patch, detail } = voice;
    const index = sourceIndex(channel, port, count);
    const ch = channels[index];
    if (!ch) return;
    add(device.channels, index, count);
    add(ch.devices, device.displayName);
    add(ch.evidence, `${origin} · ${patch} · ${detail}`, 8);
    if (!ch.patchName || (source === "sysex" && ch.confidence === "low")) ch.patchName = patch;
    ch.confidence ??= "low";
    // Muted dump tracks often hold deliberate backups. Keep their patch
    // suggestions available for review, but ignore muted PC-only hints.
    if (muted && source === "name") return;
    ports[index].add(port);
    if (gm === undefined) {
      // A layered, unrecognized part makes any static override ambiguous.
      if (source === "sysex") conflicts.add(index);
      return;
    }
    if (voice.profile) {
      const next = { ...voice.profile, channel, port };
      if (ch.profile && JSON.stringify(ch.profile) !== JSON.stringify(next)) conflicts.add(index);
      ch.profile = next;
    }
    if (source === "sysex") ch.backup = (ch.backup ?? true) && muted;
    const prior = ch.drum ? "drum" : ch.program;
    if (prior !== null && prior !== gm) conflicts.add(index);
    ch.program = gm === "drum" ? null : gm;
    ch.drum = gm === "drum";
    if (ch.confidence !== "high") ch.confidence = muted ? "medium" : (voice.confidence ?? "medium");
  }

  const gs = song.soundCanvas?.libraries ?? [];
  const u20 = u20Libraries(song.rolandU20);
  const k1 = k1Libraries(song.kawaiK1);
  const seen = new Set<number>();
  // The opening SETUP is often stored in a higher-numbered pattern.
  const rows = new Map<number, { order: number; name: string }>();
  for (const row of song.arrangement ?? []) {
    for (const index of [row.patternIndex, ...(row.chains ?? []).map(chain => chain.pattern)]) {
      if (index && !rows.has(index)) rows.set(index, { order: rows.size, name: row.name?.trim() ?? "" });
    }
  }
  const patterns = song.patterns?.length ? [...song.patterns] : [{ index: song.activePatternIndex || 1, tracks: song.tracks }];
  patterns.sort((a, b) => (rows.get(a.index)?.order ?? rows.size) - (rows.get(b.index)?.order ?? rows.size));
  for (const pattern of patterns) {
    if (!pattern.index) continue;
    const row = rows.get(pattern.index)?.name;
    for (const track of pattern.tracks) {
      // Notator's 32-track view can expose the same physical slot twice.
      if (track.slot > 0) {
        if (seen.has(track.slot)) continue;
        seen.add(track.slot);
      }
      const label = track.name.trim().slice(0, 32);
      const hint = deviceLabel(label);
      const muted = !!track.params?.muted;
      const filtered = !!((track.params?.eventFilter ?? 0) & 0x80);
      const port = track.params?.port ?? track.trackConfig?.midiPort ?? 0;
      const origin = [`P${pattern.index} T${track.trackIndex + 1}`, row, label].filter(Boolean).join(" · ") +
        (muted ? " (muted)" : "");
      const packets: SysExEvent["data"][] = [];

      function visit(events: TrackEvent[], outputs?: number[], dumpsOnly = false) {
        for (let index = 0; index < events.length; index++) {
          const event = events[index];
          if (event.type === "sysex") {
            sysexCount++;
            if (sysexCount > MAX_PACKETS || event.data.length > MAX_MESSAGE_BYTES ||
                bytes + event.data.length > MAX_TOTAL_BYTES) {
              warn("SysEx inspection limit reached. Some messages were skipped.");
              continue;
            }
            bytes += event.data.length;
            if (universalVolume(event.data) !== undefined) masterVolumes++;
            else packets.push(event.data);
          } else if (!dumpsOnly) {
            // A remote-control template can send a PC on a channel that
            // differs from the host track (e.g. an M1 combination select).
            const raw = event.type === "hardware" && event.message.kind === "rmg"
              ? event.message.bytes : undefined;
            if (event.type !== "program_change" && !(raw && raw.length === 2 &&
                raw[0] >= 0xc0 && raw[0] <= 0xcf)) continue;
            const program = event.type === "program_change" ? event.program : raw![1];
            const channel = raw ? raw[0] & 15 : outputs?.[index] ?? track.channel;
            const ch = channels[sourceIndex(channel, port, count)];
            if (!ch || !Number.isInteger(program) || program < 0 || program > 127) continue;
            programCount++;
            add(ch.programs, program, 128);
            const label = event.type === "program_change" ? event.comment?.trim() : undefined;
            const detail = `${origin} · ch ${channel + 1} · PC ${program}` + (label ? " · " + label : "");
            if (!hint) {
              add(ch.evidence, detail, 8);
              continue;
            }
            if(!muted){
              const programs=namedPrograms[hint]??=[];
              if(programs.length<2 && !programs.some(p=>p.channel===channel&&p.port===port&&p.program===program))
                programs.push({channel,port,program});
            }
            const voice = describeProgram(hint, channel, program);
            const device = record(hint, "name", `${detail} · ${voice.patch}`);
            part(device, voice, port, detail, "name", muted);
          }
        }
      }
      visit(track.leadIn ?? [], track.leadInChannels);
      visit(track.played ?? track.events, track.playedChannels);
      if (filtered && track.played && !packets.length) visit(track.events ?? [], undefined, true);
      if (!packets.length) continue;
      const location = filtered ? `${origin} (filtered)` : origin;
      for (const dump of decodeDumps(packets, warn, !!song.rolandU20, !!song.soundCanvas)) {
        const device = record(dump.name, "sysex", `${location} · ${dump.detail}`);
        // A stored K1 Multi can describe a different slot than the one
        // actually selected. Only its selected sections are actionable.
        if (dump.name === K1 && k1.some(b => b.port === port && b.parts.length)) continue;
        for (const voice of dump.parts) part(device, voice, port, location, "sysex", muted || filtered);
      }
      const canvas = devices.get(GS);
      if (canvas) {
        for (const library of gs) {
          if (library.slot !== track.slot || library.port !== port) continue;
          for (const voice of gsVoices(library, song.soundCanvas)) {
            part(canvas, voice, port, location, "sysex", muted || filtered || !library.completePlayback);
          }
        }
      }
    }
  }
  for (const message of song.soundCanvas?.warnings ?? []) warn(message);
  for (const message of song.kawaiK1?.warnings ?? []) warn(message);
  const kawai = devices.get(K1);
  if (kawai) {
    for (const b of k1) for (const v of b.parts) part(kawai, v, b.port, K1, "sysex", false);
  }
  for (const message of song.rolandU20?.warnings ?? []) warn(message);
  const roland = devices.get(U20);
  if (roland) {
    for (const b of u20) for (const v of b.parts) part(roland, v, b.port, U20, "sysex", false);
  }
  const hr16 = hrLibraries(song.hr16);
  for (const message of song.hr16?.warnings ?? []) warn(message);
  for (const lib of hr16) {
    const ch = channels[sourceIndex(lib.memory.channel - 1, lib.port, count)];
    if (!ch?.profile || !lib.kit || lib.selected === undefined ||
        ch.profile.name !== HR16 || lib.port !== ch.profile.port ||
        !lib.kit.every((pad, i) => ch.profile?.triggers?.[i]?.note === pad.note)) continue;
    const name = "HR-16 pattern " + hrSlot(lib.selected);
    ch.profile = { ...ch.profile, kit: name, triggers: lib.kit };
    ch.patchName = name;
    add(ch.evidence, name + " · " + (lib.inferred ? "Program change" : "SysEx selection"), 8);
  }
  const m1 = m1Libraries(song.korgM1);
  for (const message of song.korgM1?.warnings ?? []) warn(message);
  const korg = devices.get(M1);
  if (korg) {
    for (const library of m1) {
      for (const voice of library.parts) {
        part(korg, voice, library.port, M1, "sysex", false);
      }
    }
  }
  channels.forEach((ch, channel) => {
    if (!ch.drum && ch.program === null) return;
    // A static GM override must not flatten patch changes or merge devices.
    if (conflicts.has(channel) || ports[channel].size > 1 || ch.devices.length > 1 ||
        (!isLocalProfile(ch.profile) && !ch.drum && ch.programs.some(value => value !== ch.program))) {
      ch.program = null;
      ch.drum = false;
      ch.confidence = "low";
      delete ch.profile;
      warn(`Channel ${sourceLabel(channel, count)} has multiple assignments. Check the setup manually.`);
    }
  });
  const list = [...devices.values()];
  for (const device of list) device.channels.sort((a, b) => a - b);
  list.sort((a, b) => (a.channels[0] ?? 16) - (b.channels[0] ?? 16));
  return { channels, namedPrograms, devices: list, sysexCount, masterVolumes, programCount, warnings,
    ...(gs.length ? { gs } : {}), ...(u20.length ? { u20 } : {}), ...(k1.length ? { k1 } : {}), ...(hr16.length ? { hr16 } : {}), ...(m1.length ? { m1 } : {}) };
}
