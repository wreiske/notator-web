// Read-only interpreters for the messages documented in docs/device-setup.md.
// A device address identifies a unit, not necessarily the part receiving notes.
import type { SysExEvent } from "@/lib/son-parser/types";
import { gsKit, gsMix, hrTriggers, type PartProfile } from "./device-profile";
import { K1, k1Slot } from "./kawai-k1";
export { K1, k1Slot };
import { M1 } from "./korg-m1";
import { GM_INSTRUMENTS } from "./gm-instruments";

type Bytes = SysExEvent["data"];
export type DevicePart = {
  channel: number;
  patch: string;
  detail: string;
  gm?: number | "drum";
  profile?: PartProfile;
  confidence?: "high" | "medium";
};
type Dump = { name: string; detail: string; parts: DevicePart[] };
type Warn = (detail: string) => void;

export const HR16 = "Alesis HR-16";

export const U20 = "Roland U-20";
export const GS = "Roland GS / Sound Canvas";

function ascii(data: Bytes, start: number, length: number) {
  return String.fromCharCode(...data.slice(start, start + length)).replace(/[^ -~]/g, " ").trim();
}

function kawai(data: Bytes, warn: Warn): Dump {
  const dump: Dump = { name: K1, detail: "K1 / K1m SysEx", parts: [] };
  if (data[3] === 0x21) {
    dump.detail = (data[6] ? "External" : "Internal") + " bank · " +
      (data[7] === 64 ? "Multis" : "Singles") + " · dump channel " + (data[2]+1);
    return dump;
  }
  if (data[3] !== 0x20) return dump;
  const slot = data[7];
  const size = slot < 64 ? 88 : 76;
  let sum = 0xa5;
  for (let i = 8; i < data.length - 2; i++) sum += data[i];
  if (data[6] > 1 || slot > 95 || data.length !== size + 9 || (sum & 127) !== data.at(-2)) {
    warn("Invalid K1 patch length, address or checksum.");
    return dump;
  }
  const title = ascii(data, 8, 10);
  const patch = `${data[6] ? "External" : "Internal"} ${k1Slot(slot)} ${title}`.trim();
  dump.detail = `${patch} · dump channel ${data[2] + 1}`;
  // K1-series hardware transmits eight Singles, eight low keys, etc.
  // A stored Multi describes section routing, not the currently selected voice.
  if (slot >= 64) {
    for (let section = 0; section < 8; section++) {
      const offset = 8 + 11 + section;
      const poly = data[offset + 24], rx = data[offset + 32];
      const mode = (poly >> 6) | ((rx >> 5) & 2);
      const channel = rx & 15;
      if ((mode !== 1 && mode !== 2) || data[offset] > 63 || (poly & 15) === 1 ||
          data[offset + 8] > data[offset + 16] || !data[offset + 56]) continue;
      dump.parts.push({
        channel, patch,
        detail: `Section ${section + 1} · ${k1Slot(data[offset])} · keys ${data[offset + 8]}–${data[offset + 16]}`,
      });
    }
  }
  return dump;
}

function alesis(data: Bytes, warn: Warn): Dump {
  const dump: Dump = { name: HR16, detail: "HR-16 SysEx", parts: [] };
  if (data[5] !== 0) return dump;
  // Packed MSB first, eight 7-bit MIDI bytes for each seven memory bytes.
  // Even a prefix may contain valid trigger settings. Rust validates and
  // follows the directory separately for complete banks.
  const memory: number[] = [];
  let bits = 0, word = 0;
  for (let i = 6; i < data.length - 1 && memory.length < 0xdc; i++) {
    word = (word << 7) | data[i];
    bits += 7;
    if (bits >= 8) {
      bits -= 8;
      memory.push((word >> bits) & 255);
    }
  }
  const channel = memory[0xc8], receive = memory[0xc9];
  if (memory.length < 0xdc || channel > 16 || receive > 1 || memory.slice(0xcb).some(v => v > 127)) {
    warn("Incomplete or invalid HR-16 trigger settings.");
    return dump;
  }
  const detail = `Kick ${memory[0xcc]} · snare ${memory[0xcd]} · closed hat ${memory[0xce]}`;
  dump.detail = `Memory dump · ${channel ? "channel " + channel : "Omni"} · triggers ${receive ? "on" : "off"} · ${detail}`;
  if (channel && receive) {
    dump.parts.push({
      channel: channel - 1, patch: "HR-16 drums", detail, gm: "drum", confidence: "high",
      profile: { name: HR16, kit: "HR-16 pads", triggers: hrTriggers(memory) },
    });
  }
  return dump;
}

function gsPart(part: number, bank: number, tone: number, channel: number, drum: boolean): DevicePart {
  const gm = drum ? "drum" : bank === 0 ? tone : undefined;
  return {
    channel, gm, confidence: "high",
    patch: drum ? `GS rhythm set ${tone}` : bank ? `GS variation ${bank} / ${tone}` : GM_INSTRUMENTS[tone],
    detail: `GS part ${part} · bank ${bank} · program ${tone}`,
  };
}

type GSBulk = { data: Int16Array; dump: Dump; aligned: boolean; conflict: boolean };
type GSPartWrite = { part: number; parameters: Map<number, number>; dump: Dump; conflict: boolean };

type DrumBlock = { data: Int16Array; conflict: boolean; dump: Dump };
type DrumMap = NonNullable<ReturnType<typeof gsKit>>;

function gsBulk({ data: nibbles, aligned, conflict }: GSBulk, warn: Warn,
                kits: Map<number, DrumMap>, unit: number): DevicePart[] {
  if (!aligned || conflict) {
    warn("Incomplete or incompatible GS bulk dump.");
    return [];
  }
  // 16 system nibbles + 128 common nibbles + 16 blocks of 224 nibbles.
  const parts: DevicePart[] = [];
  for (let block = 0; block < 16; block++) {
    const i = 144 + block * 224;
    if (nibbles.subarray(i, i + 224).includes(-1)) continue;
    const byte = (offset: number) => (nibbles[i + offset * 2] << 4) | nibbles[i + offset * 2 + 1];
    const bank = byte(0), tone = byte(1), channel = byte(4), flags = byte(5);
    const drum = !!(flags & 0x10);
    if (bank > 127 || tone > 127 || channel > 16 || (flags & 15) > 2 ||
        (flags & 0x60) === 0x60 || drum !== !!(flags & 0x60)) {
      warn("Unrecognized GS part layout.");
      return [];
    }
    if (channel === 16) continue;
    const voice = gsPart(gsPartNumber(block), bank, tone, channel, drum);
    const kit = drum ? kits.get(2 * unit + ((flags >> 5) & 3) - 1) : undefined;
    const mix = gsMix(byte);
    if (kit?.kit) voice.patch += " · " + kit.kit;
    if (mix || kit) voice.profile = { name: voice.patch, mix, ...kit };
    parts.push(voice);
  }
  return parts;
}

function gsPartNumber(block: number) {
  return block === 0 ? 10 : block < 10 ? block : block + 1;
}

// U-20 internal PCM tones, numbered 1–128 in the manual. Each upper bound
// ends a family. The GM voice is a listening approximation, not a patch ID.
const u20Families: [number, number | "drum" | null][] = [
  [10, 0], [17, 4], [20, 11], [22, 14], [23, 12], [28, 25], [32, 27],
  [34, 30], [46, 36], [48, 33], [50, 34], [52, 35], [53, 32], [61, 38],
  [65, 52], [69, 48], [78, 16], [80, 18], [82, 56], [85, 61], [90, 65],
  [91, 61], [92, 73], [94, 77], [95, 88], [96, null], [100, 54], [102, 82],
  [103, null], [106, 62], [107, null], [110, 50], [111, 45], [114, null],
  [115, 46], [118, 80], [120, 81], [121, 45], [127, null], [128, "drum"],
];

type UTimbre = { name: string; tone: number; media: number };
type UState = { patch?: number[]; timbres: Map<number, UTimbre>; dump?: Dump };

function u20Parts({ patch, timbres, dump }: UState) {
  if (!patch || !dump) return;
  const rhythm = patch[0x1b] & 31;
  if (rhythm < 16) dump.parts.push({
    channel: rhythm, patch: "U-20 rhythm", detail: `Rhythm setup ${1 + ((patch[0x1a] >> 5) & 3)}`,
    gm: "drum", confidence: "high",
  });
  for (let i = 0; i < 6; i++) {
    const channel = patch[0x20 + i * 8] & 31;
    if (channel >= 16) continue;
    const timbre = patch[0x1e + i * 8] & 127;
    const temp = timbres.get(i);
    const gm = temp?.media === 0 ? u20Families.find(([last]) => temp.tone <= last)?.[1] : null;
    dump.parts.push({
      channel, gm: gm ?? undefined, confidence: "medium",
      patch: temp?.name || `U-20 timbre ${timbre + 1}`,
      detail: `Part ${i + 1} · timbre ${timbre + 1}` +
        (temp ? ` · ${temp.media ? "card " + temp.media : "internal"} tone ${temp.tone}` : ""),
    });
  }
}

function unNibbleU20(data: number[]) {
  // U-20 sends the low nibble first. GS uses the opposite order.
  const bytes: number[] = [];
  for (let i = 0; i < data.length; i += 2) bytes.push(data[i] | (data[i + 1] << 4));
  return bytes;
}

const manufacturers: Record<number, string> = {
  0x40: "Kawai", 0x41: "Roland", 0x42: "Korg", 0x43: "Yamaha",
};

/** One track at a time, to prevent assembly across patterns or MIDI ports. */
export function decodeDumps(packets: Bytes[], warn: Warn): Dump[] {
  const dumps: Dump[] = [];
  const gsBlocks = new Map<number, GSBulk>();
  const drums = new Map<number, DrumBlock>();
  const gsWrites = new Map<number, GSPartWrite>();
  const blocks = new Map<number, number[]>();
  const u20 = new Map<number, UState>();
  for (const data of packets) {
    const n = data.length;
    if (n < 4 || data[0] !== 0xf0 || data[n - 1] !== 0xf7 ||
        data.some((v, i) => i > 0 && i < n - 1 && (!Number.isInteger(v) || v < 0 || v > 127))) {
      warn("Malformed SysEx message skipped.");
      continue;
    }
    const id = data[1], unit = data[2], model = data[3];
    if (id === 0 && n >= 7 && unit === 0 && model === 14 && data[4] === 1) {
      dumps.push(alesis(data, warn));
      continue;
    }
    if (id === 0x42 && unit >= 0x30 && unit <= 0x3f && model === 0x19 && n >= 6) {
      const commands: Record<number,string> = {
        0x23: "Load acknowledged", 0x24: "Device load error", 0x40: "Program edit buffer",
        0x49: "Combination edit buffer", 0x4c: "Program bank", 0x4d: "Combination bank",
        0x4e: "Mode change", 0x50: "Full memory dump", 0x51: "Global settings and drum kits",
      };
      dumps.push({name:M1, detail:`${commands[data[4]] ?? "Device message"} · global ch ${(unit&15)+1}`,parts:[]});
      continue;
    }
    if (id === 0x40 && n >= 9 && unit <= 15 && data[4] === 0 && data[5] === 3) {
      dumps.push(kawai(data, warn));
      continue;
    }
    if (id !== 0x41 || (model !== 0x42 && model !== 0x2b) || data[4] !== 0x12) {
      const name = id === 0 && unit === 0 && model === 14 && n >= 6 ? "Alesis" : manufacturers[id];
      if (name) dumps.push({ name, detail: "Manufacturer ID only", parts: [] });
      continue;
    }
    const gs = model === 0x42;
    const name = gs ? GS : U20;
    let sum = 0;
    for (let i = 5; i < n - 1; i++) sum += data[i];
    if (n < 11 || n > 138 || (sum & 127)) {
      warn(`Invalid ${name} packet length or checksum.`);
      continue;
    }
    const dump: Dump = { name, detail: `Data Set 1 · device ID ${unit}`, parts: [] };
    dumps.push(dump);
    const area = data[5], page = data[6], offset = data[7];
    const body = Array.from(data.slice(8, -2));
    if (gs && area === 0x49) {
      const which = page >> 4;
      const key = unit * 2 + which;
      const start = (page & 15) * 128 + offset;
      dump.detail = "GS drum map " + (which + 1);
      if (which > 1 || start + body.length > 1816 || body.some(b => b > 15)) {
        warn("Invalid GS drum map data.");
        continue;
      }
      const block = drums.get(key) ?? {
        data: new Int16Array(1816).fill(-1), dump, conflict: false,
      };
      if (body.some((b, i) => block.data[start+i] !== -1 && block.data[start+i] !== b)) block.conflict = true;
      block.data.set(body, start);
      drums.set(key, block);
    } else if (gs && area === 0x40 && page >= 0x10 && page <= 0x1f) {
      const key = unit * 128 + page;
      const write: GSPartWrite = gsWrites.get(key) ?? {
        part: gsPartNumber(page & 15), parameters: new Map(), dump, conflict: false,
      };
      for (const field of [0, 1, 2, 0x15]) {
        const value = body[field - offset];
        if (value === undefined) continue;
        if (write.parameters.has(field) && write.parameters.get(field) !== value) write.conflict = true;
        write.parameters.set(field, value);
      }
      gsWrites.set(key, write);
    } else if (gs && area === 0x48) {
      // A lead-in can reorder packets. Use the actual 7-bit address and
      // only read whole blocks in the verified 48 01 10 part layout.
      const start = page * 128 + offset;
      const block = gsBlocks.get(unit) ?? {
        data: new Int16Array(3728).fill(-1), dump, aligned: false, conflict: false,
      };
      if (start + body.length > block.data.length || body.some(b => b > 15)) {
        warn("Invalid GS bulk data.");
        continue;
      }
      if ((start >= 144 && (start - 144) % 224 === 0) || start + body.length === 3728) block.aligned = true;
      if (body.some((b, i) => block.data[start + i] !== -1 && block.data[start + i] !== b)) block.conflict = true;
      block.data.set(body, start);
      gsBlocks.set(unit, block);
    } else if (!gs && area === 0 && page >= 6 && page <= 7) {
      const start = (page - 6) * 128 + offset;
      if (start === 0) blocks.set(unit, []);
      const block = blocks.get(unit);
      if (!block || start !== block.length || start + body.length > 160 || body.some(b => b > 15)) {
        blocks.delete(unit);
        warn(`Incomplete or unsupported ${name} bulk dump.`);
        continue;
      }
      block.push(...body);
      if (block.length !== 160) continue;
      blocks.delete(unit);
      const state: UState = u20.get(unit) ?? { timbres: new Map() };
      if (state.patch) {
        u20Parts(state);
        state.timbres.clear();
      }
      state.patch = unNibbleU20(block);
      state.dump = dump;
      dump.detail = `Sound patch ${ascii(state.patch, 0, 12)}`.trim();
      u20.set(unit, state);
    } else if (!gs && area === 0 && page >= 16 && page <= 21 && offset === 0 &&
               body.length === 64 && body.every(v => v <= 15)) {
      const state: UState = u20.get(unit) ?? { timbres: new Map() };
      const bytes = unNibbleU20(body);
      const name = ascii(bytes, 0, 12);
      const tone = (bytes[12] & 127) + 1, media = (bytes[12] >> 7) | ((bytes[13] & 15) << 1);
      state.timbres.set(page - 16, { name, tone, media });
      u20.set(unit, state);
      dump.detail = `Part ${page - 15} · ${name || "timbre"} · tone ${tone}`;
    }
  }
  const kits = new Map<number, DrumMap>();
  for (const [key, block] of drums) {
    const which = 1 + (key & 1);
    const kit = !block.conflict && gsKit(block.data, which);
    if (!kit) {
      warn(`Incomplete or incompatible GS drum map ${which}. Using default percussion.`);
      continue;
    }
    kits.set(key, kit);
    block.dump.detail += " · " + kit.kit;
  }
  for (const [unit, block] of gsBlocks) {
    block.dump.parts = gsBulk(block, warn, kits, unit);
    if (block.dump.parts.length) block.dump.detail = `GS setup · ${block.dump.parts.length} enabled parts`;
  }
  for (const { part, parameters, dump, conflict } of gsWrites.values()) {
    if (conflict) {
      warn(`GS part ${part} changes during this track. No static mapping applied.`);
      continue;
    }
    const bank = parameters.get(0), tone = parameters.get(1);
    const channel = parameters.get(2) ?? part - 1;
    const rhythm = parameters.get(0x15) ?? (part === 10 ? 1 : 0);
    if (channel >= 16 || rhythm > 2 || bank === undefined || tone === undefined) continue;
    const voice = gsPart(part, bank, tone, channel, rhythm > 0);
    if (!parameters.has(2) || !parameters.has(0x15)) {
      voice.confidence = "medium";
      voice.detail += " · GS defaults assumed for missing fields";
    }
    dump.parts.push(voice);
    dump.detail = voice.detail;
  }
  for (const state of u20.values()) u20Parts(state);
  if (blocks.size) warn("Incomplete Roland bulk dump. Some parts could not be decoded.");
  return dumps;
}
