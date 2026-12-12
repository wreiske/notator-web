/** Local tutorial songs. The id is also the allowlist for /player?demo=. */
export const DEMO_FILES = [
  { id: "alexa", name: "ALEXA'S.SON", desc: "Full arrangement", bpm: 93 },
  { id: "drummap", name: "DRUMMAP.SON", desc: "Drum map", bpm: 100 },
  { id: "saving02", name: "SAVING02.SON", desc: "Tempo changes", bpm: 119 },
  { id: "savingrc", name: "SAVINGRC.SON", desc: "Arrangement", bpm: 102 },
  { id: "example", name: "EXAMPLE.SON", desc: "Score tutorial", bpm: 100 },
  { id: "polyphon", name: "POLYPHON.SON", desc: "Polyphony", bpm: 100 },
  { id: "tuplets", name: "N_TUPLET.SON", desc: "Tuplets", bpm: 100 },
  { id: "autoload", name: "AUTOLOAD.SON", desc: "Empty template", bpm: 120 },
].map((demo) => ({ ...demo, path: `/demos/${demo.name}` }));
