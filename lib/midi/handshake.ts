import type { EventInfo, SysExHandshake } from "@/lib/son-parser/types";

export const handshakes = {
  ignoreBytes: { code: 120, name: "Ignore bytes" },
  waitEox: { code: 125, name: "Wait for EOX" },
  waitBytesContinue: { code: 126, name: "Wait and continue" },
  waitBytesRestart: { code: 127, name: "Wait and restart" },
} as const satisfies Record<
  SysExHandshake["kind"],
  { code: number; name: string }
>;

export function handshakeLabel(kind: SysExHandshake["kind"]) {
  const { code, name } = handshakes[kind];
  return `P_USER ${code} · ${name}`;
}

const commands = Object.values(handshakes);

/** The 3.21 list shows the high bit even when the sender discards it. */
export function handshakeEvent(e?: EventInfo) {
  if (e?.status !== 7 || e.extRecords) return;
  const command = commands.find((h) => h.code === e.data1);
  if (!command) return;
  const value = e.data2 | ((e.channel & 8) << 4);
  let detail = "";
  if (command.code === 125)
    detail = value < 128 ? "immediate timeout" : "wait for F7";
  else if (command.code >= 126 && value >= 128)
    detail = `3.21 counts ${value & 127}`;
  return { ...command, value, detail };
}
