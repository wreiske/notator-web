// N:13a4c..13a84 sets tone A, mixer FE, volume 10 (envelope),
// envelope period 0180. N:15e4c..15e58 writes 003B and 0D00 on every
// beat. Shape 0 restarts the envelope, leaving the square wave running.
// The comparison STE's separate sound oscillator runs at 8,010,613 Hz.
const counterHz = 8_010_613 / 4 / 8;
const halfPeriod = 0x3b;
const step = 0x180;

// Peak-to-peak levels of the 32 envelope steps measured on the isolated
// 3.21 reference, before the output's DC filter. No audio samples needed.
const levels = [
  17355, 14154, 11542, 9218, 7362, 6195, 5214, 4301, 3547, 3031, 2590, 2134,
  1755, 1497, 1279, 1055, 869, 743, 635, 519, 425, 359, 303, 242, 195, 158, 128,
  106, 88, 74, 62, 0,
];

export const atariClickSeconds = 0.14; // includes the filter tail

/** Integrate the chip edges across each output sample. Starting the tone
 * from the AudioContext clock keeps phase continuous across rapid clicks. */
export function renderAtariClick(
  pcm: Float32Array,
  sampleRate: number,
  time: number,
) {
  const stride = counterHz / sampleRate;
  const phase = (time * counterHz) % (2 * halfPeriod);
  const retain = Math.pow(1 - 1 / 512, 44100 / sampleRate);
  let dc = 0;
  let edge = halfPeriod - (phase % halfPeriod);
  let high = phase < halfPeriod;
  let env = 0;
  let next = step;
  for (let i = 0; i < pcm.length; i++) {
    const end = (i + 1) * stride;
    let area = 0;
    let pos = i * stride;
    while (env < levels.length && pos < end) {
      const stop = Math.min(end, edge, next);
      if (high) area += (stop - pos) * levels[env];
      if (stop === edge) {
        high = !high;
        edge += halfPeriod;
      }
      if (stop === next) {
        env++;
        next += step;
      }
      pos = stop;
    }
    const sample = area / (stride * 32768);
    pcm[i] = sample - dc;
    dc += (sample - dc) * (1 - retain);
  }
}
