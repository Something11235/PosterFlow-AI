const rate = 48000;
const tau = 2 * Math.PI;
const hz = note => 440 * 2 ** ((note - 69) / 12);

// An original F# minor cue. Each bar has a bass root, a pad voicing and a response
// to the opening bell. Reuse instrument samples across bars, even for long films.
const bars = [
  [30, [54, 57, 61, 68], [78, 73, 76, 80]],
  [26, [54, 57, 61, 62], [81, 76, 73, 69]],
  [33, [52, 57, 61, 71], [76, 73, 81, 85]],
  [28, [52, 56, 59, 66], [80, 76, 71, 73]],
  [35, [54, 57, 59, 62], [74, 78, 81, 85]],
  [26, [54, 57, 61, 64], [88, 85, 81, 78]],
  [33, [52, 59, 61, 64], [76, 73, 71, 69]],
  [28, [52, 56, 59, 66], [71, 76, 80, 85]],
];

function instrumentBank(period) {
  const cache = new Map();
  let seed = 7411;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1);
  function sample(name, seconds, wave) {
    if (cache.has(name)) return cache.get(name);
    const data = new Float32Array(Math.ceil(rate * seconds));
    let previous = 0, low = 0;
    for (let i = 0; i < data.length; i++) {
      const white = noise();
      low += 0.16 * (white - low);
      const value = wave(i / rate, (white - previous) * 0.5, low);
      data[i] = value * Math.min(1, (data.length - i) / 800);
      previous = white;
    }
    cache.set(name, data);
    return data;
  }
  const kick = sample("kick", 0.42, (t, air) =>
    Math.sin(tau * (46.25 * t + 3.1 * (1 - Math.exp(-48 * t)))) * Math.exp(-11 * t)
    + 0.34 * air * Math.exp(-420 * t));
  const snare = sample("snare", 0.38, (t, air, low) =>
    Math.sin(tau * 185 * t) * Math.exp(-31 * t) * 0.55
    + (air + 1.6 * low) * Math.exp(-16 * t) * (t < 0.028 ? 0.5 + 0.5 * Math.cos(460 * t) : 1));
  const hat = sample("hat", 0.14, (t, air) => air * Math.exp(-42 * t));
  const splash = sample("splash", 1.35, (t, air, low) => (air + 1.2 * low) * Math.exp(-3.9 * t));
  const swell = sample("swell", 2 * period, (t, air, low) => (air * 0.32 + 1.2 * low) * (t / (2 * period)) ** 2);
  function pad(n) {
    const speed = tau * hz(n);
    return sample("pad" + n, period * 4.9, t => {
      const p = speed * t;
      const gain = Math.min(1, t * 8) * Math.min(1, (period * 4.9 - t) / period);
      return gain * (Math.sin(p) + 0.53 * Math.sin(1.003 * p) + 0.24 * Math.sin(2.002 * p));
    });
  }
  function bell(n) {
    const speed = tau * hz(n);
    return sample("bell" + n, 1.25, t =>
      Math.sin(speed * t + 1.35 * Math.sin(2.01 * speed * t) * Math.exp(-22 * t))
      * Math.min(1, t * 340) * Math.exp(-4.9 * t));
  }
  function bass(n) {
    // A quiet fundamental and stronger upper partials keep the groove on phone speakers.
    const speed = tau * hz(n);
    return sample("bass" + n, period * 0.82, t =>
      (Math.sin(speed * t) + 0.61 * Math.sin(2 * speed * t) + 0.29 * Math.sin(3 * speed * t))
      * Math.min(1, t * 83) * Math.exp(-2.8 * t / period));
  }
  return { kick, snare, hat, splash, swell, pad, bell, bass };
}

export function makeSoundtrack({ duration, bpm }) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 120 || !Number.isFinite(bpm) || bpm < 60 || bpm > 180) {
    throw new Error("请检查配乐时长和节拍。");
  }
  const buffer = new AudioBuffer({ length: Math.round(rate * duration), sampleRate: rate, numberOfChannels: 2 });
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const period = 60 / bpm;
  const { kick, snare, hat, splash, swell, pad, bell, bass } = instrumentBank(period);
  function play(beat, data, amplitude, pan = 0) {
    const start = Math.round(beat * period * rate);
    const length = Math.min(data.length, buffer.length - start);
    const l = amplitude * Math.sqrt(1 - pan), r = amplitude * Math.sqrt(1 + pan);
    for (let i = 0; i < length; i++) {
      left[start + i] += data[i] * l;
      right[start + i] += data[i] * r;
    }
  }
  function chime(beat, note, gain, pan) {
    const data = bell(note);
    play(beat, data, gain, pan);
    play(beat + 0.75, data, gain * 0.32, -0.76);
    play(beat + 1.5, data, gain * 0.19, 0.76);
  }

  // Reserve the final downbeat for a resolved chord, even on a short cut.
  const resolve = Math.max(4, 4 * Math.floor((duration / period - 1.75) / 4));
  for (let at = 0; at <= resolve; at += 4) {
    const bar = at / 4, finish = at === resolve;
    const [root, chord, melody] = bars[finish ? 0 : bar % bars.length];
    const breakBar = bar % 8 === 7;
    const drop = bar % 8 === 2 || bar % 8 === 0;
    if (drop || finish) {
      play(at, splash, 0.18);
      if (at) play(at - 2, swell, 0.21, 0.22);
    }
    // A pickup before the fourth bar turns over, timed to the orbit transition.
    if (bar % 8 === 3 && !finish) {
      play(at + 1, swell, 0.17, -0.24);
      play(at + 3, splash, 0.16, 0.32);
      chime(at + 3, 88, 0.11, -0.16);
    }
    chord.forEach((n, j) => play(at, pad(n), 0.061, [0.58, -0.63, 0.27, -0.29][j]));
    if (finish) {
      play(at, kick, 0.78);
      play(at + 0.15, bass(root), 0.48);
      chime(at, 78, 0.23, -0.14);
      chime(at + 0.25, 85, 0.13, 0.3);
      break;
    }
    for (let j = 0; j < 4; j++) {
      const beat = at + j;
      if (!breakBar || j === 0) play(beat, kick, 0.65);
      if (j % 2 && bar && !breakBar) play(beat, snare, 0.36);
      play(beat + 0.5, hat, j % 2 ? 0.16 : 0.12, j % 2 ? 0.48 : -0.38);
      if (bar % 8 >= 2) play(beat + 0.77, hat, 0.08, 0.54);
      if (!breakBar || j < 2) play(beat + 0.28, bass(root), 0.32);
      if (j === 3 && bar % 2) play(beat + 0.75, bass(root + 12), 0.15);
      chime(at + [0, 1.5, 2, 3.25][j], melody[j], j % 2 ? 0.13 : 0.18, (j - 1.5) / 4);
      if (bar % 8 >= 2 && !breakBar) chime(beat + 0.5, chord[j] + 12, 0.095, 0.35 - j / 4);
    }
  }
  for (const channel of [left, right]) {
    for (let i = 0; i < channel.length; i++) {
      const fade = Math.min(1, i / 130, (channel.length - 1 - i) / (rate * 0.48));
      const x = channel[i] * 1.45;
      channel[i] = 0.94 * fade * x / Math.sqrt(1 + x * x);
    }
  }
  return buffer;
}
