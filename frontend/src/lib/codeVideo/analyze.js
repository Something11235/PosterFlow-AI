// Ten millisecond windows, capped at the longest video we can render.
const ticks = 100;

function onsets(buffer) {
  const rate = buffer.sampleRate;
  const length = Math.min(buffer.length, 120 * rate);
  const envelope = new Float32Array(Math.ceil(length * ticks / rate));
  const cutoff = 1 - Math.exp(-2 * Math.PI * 160 / rate);
  // Work on individual channels. A mono sum can lose attacks in a wide stereo mix.
  for (let ch = 0; ch < Math.min(buffer.numberOfChannels, 2); ch++) {
    const samples = buffer.getChannelData(ch);
    let low = 0, last = 0, baseline = 0;
    for (let i = 0, bin = 0; i < length; bin++) {
      const end = Math.min(length, Math.round((bin + 1) * rate / ticks));
      let bass = 0, body = 0, treble = 0;
      const n = end - i;
      for (; i < end; i++) {
        const x = samples[i];
        low += cutoff * (x - low);
        bass += low * low;
        body += x * x;
        treble += (x - last) ** 2;
        last = x;
      }
      const level = Math.sqrt(bass / n) + Math.sqrt(body / n) + 0.5 * Math.sqrt(treble / n);
      envelope[bin] += Math.max(0, level - 1.15 * baseline);
      baseline += 0.36 * (level - baseline);
    }
  }

  let peak = 0;
  for (const value of envelope) peak = Math.max(peak, value);
  const threshold = Math.max(0.0005, peak * 0.06);
  const hits = [];
  for (let i = 0; i < envelope.length; i++) {
    if (envelope[i] < threshold || envelope[i] < envelope[i - 1] || envelope[i] <= envelope[i + 1]) continue;
    const prev = hits.at(-1);
    if (prev && i - prev.tick < 7) {
      if (prev.strength >= envelope[i]) continue;
      hits.pop();
    }
    hits.push({ tick: i, strength: envelope[i] });
  }
  return hits;
}

// Match pairs at one to four beats rather than extrapolating from one gap.
// The first lag gets the most weight to avoid locking to double time.
function tempo(hits) {
  let best = 0, bpm = 120;
  const scores = new Float64Array(181);
  for (let candidate = 60; candidate <= 180; candidate++) {
    const period = 60 * ticks / candidate;
    let score = 0;
    for (let lag = 1; lag <= 4; lag++) {
      let next = 1;
      for (const hit of hits) {
        const target = hit.tick + lag * period;
        while (next < hits.length && hits[next].tick < target - 4) next++;
        if (next >= hits.length) break;
        const delta = Math.abs(hits[next].tick - target);
        if (delta < 4) score += hit.strength * hits[next].strength * (1 - (delta / 4) ** 2) / lag;
      }
    }
    scores[candidate] = score;
    if (score > best) { best = score; bpm = candidate; }
  }
  // Strong downbeats alternating with quieter kicks can win at half tempo.
  // Prefer the faster grid only if it has substantial support of its own.
  if (bpm <= 75 && scores[bpm * 2] > 0.85 * best) return bpm * 2;
  return bpm;
}

function phase(hits, bpm) {
  const period = 60 * ticks / bpm;
  const bins = new Float32Array(Math.round(period));
  for (const hit of hits) {
    const point = hit.tick % period;
    for (let i = 0; i < bins.length; i++) {
      const gap = Math.abs(i - point);
      const distance = Math.min(gap, period - gap);
      if (distance < 5) bins[i] += hit.strength * (1 - (distance / 5) ** 2);
    }
  }
  const offset = bins.indexOf(Math.max(...bins));
  return period - offset < 1 ? 0 : offset / ticks;
}

function highlights(hits, seconds) {
  // Keep the strongest hit in each section before filling spare slots.
  const ranked = [...hits].sort((a, b) => b.strength - a.strength);
  const sections = new Set();
  const selected = new Set();
  for (const hit of ranked) {
    const section = Math.floor(hit.tick / (ticks * seconds / 16));
    if (!sections.has(section)) selected.add(hit.tick);
    sections.add(section);
  }
  for (const hit of ranked) {
    if (selected.size >= 16) break;
    selected.add(hit.tick);
  }
  return [...selected].sort((a, b) => a - b).map(tick => tick / ticks);
}

export function analyzeTrack(buffer) {
  const seconds = Math.round(buffer.duration * ticks) / ticks;
  const hits = onsets(buffer);
  const accents = highlights(hits, Math.min(buffer.duration, 120));
  if (hits.length < 3) return { seconds, bpm: 120, offset: 0, accents };
  const bpm = tempo(hits);
  return { seconds, bpm, offset: phase(hits, bpm), accents };
}
