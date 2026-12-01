/**
 * Automatic bass transcription: the track's low end pitch-tracked into notes,
 * then laid out as 4-string bass tablature (E A D G, standard tuning).
 *
 * The mix is rendered through a steep low-pass so the bass is (mostly) the
 * only periodic thing left, then tracked frame by frame with YIN, which needs
 * only a couple of periods per frame and so keeps note timing tight even at
 * E1 (41 Hz), where an FFT would need most of a second to resolve a semitone.
 * It is a monophonic tracker on a polyphonic mix: approximate by nature, meant
 * as a starting point to check by ear, not a score.
 */

export interface BassNote {
  /** onset, seconds */
  t: number;
  /** end, seconds */
  end: number;
  /** MIDI note number, as recorded (before any pitch shift) */
  midi: number;
}

export interface TabNote extends BassNote {
  /** 0 = E (lowest) … 3 = G */
  string: number;
  fret: number;
}

/** Open-string MIDI notes, lowest first: E1 A1 D2 G2. */
export const STRINGS = [28, 33, 38, 43];
export const STRING_NAMES = ["E", "A", "D", "G"];
const MAX_FRET = 20;

/** Rate the low-passed mix is rendered at; decimated by 2 for tracking. */
const RENDER_RATE = 8000;
export const TRACK_RATE = RENDER_RATE / 2;
const LOWPASS_HZ = 420;
/** band the pitch tracker reads: bass fundamentals, under most guitar ones */
const PITCH_HZ = 170;

const F_MIN = 38; // a little under E1
const F_MAX = 420; // a little over G4 (G string, 12th fret)
const TAU_MAX = Math.ceil(TRACK_RATE / F_MIN);
const TAU_MIN = Math.floor(TRACK_RATE / F_MAX);
/** analysis window, samples: ~2.4 periods of the lowest note */
const WIN = 256;
/** pitch frame hop, samples (16 ms at TRACK_RATE) */
export const HOP = 64;
/** YIN absolute threshold on the cumulative mean normalized difference */
const YIN_THRESHOLD = 0.2;
/** frames whose best dip is still above this are unpitched (drums, noise) */
const YIN_UNVOICED = 0.5;
/** pitched frames a segment needs to count as a note (~48 ms) */
const MIN_VOICED = 3;
/** onset detection: band, frame, hop (8 ms) */
const ONSET_HZ = 200;
const O_WIN = 128;
const O_HOP = 32;
/** log-energy rise that makes a note on an eighth slot of the beat grid */
const ONSET_EIGHTH = 0.4;
/** …on an eighth slot inside a dense eighth-note line */
const ONSET_FAINT = 0.15;
/** …and on a sixteenth in between, where drum bleed lands */
const ONSET_SIXTEENTH = 1.3;
/** how hard the beat tracker holds the tempo (Ellis' tightness) */
const BEAT_TIGHTNESS = 100;
/** time after an onset whose pitch frames are skipped (the attack) */
const ATTACK = 0.02;

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

/** "E1", "C#2" */
export function midiName(m: number): string {
  return NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

/**
 * YIN pitch of one frame (`x[start … start+WIN+TAU_MAX)`), in Hz, or 0 when
 * the frame has no clear period.
 */
function yinFrame(x: Float32Array, start: number, diff: Float64Array): number {
  diff[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= TAU_MAX; tau++) {
    let s = 0;
    for (let j = 0; j < WIN; j++) {
      const d = x[start + j] - x[start + j + tau];
      s += d * d;
    }
    running += s;
    diff[tau] = running > 0 ? (s * tau) / running : 1;
  }
  // first dip under the threshold, walked down to its local minimum
  let tau = -1;
  for (let t = TAU_MIN; t <= TAU_MAX; t++) {
    if (diff[t] < YIN_THRESHOLD) {
      while (t + 1 <= TAU_MAX && diff[t + 1] < diff[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // no confident dip: take the global minimum if it is at least plausible
    let best = TAU_MIN;
    for (let t = TAU_MIN + 1; t <= TAU_MAX; t++) if (diff[t] < diff[best]) best = t;
    if (diff[best] > YIN_UNVOICED) return 0;
    tau = best;
  }
  // parabolic interpolation for a sub-sample period
  let p = tau;
  if (tau > TAU_MIN && tau < TAU_MAX) {
    const a = diff[tau - 1];
    const b = diff[tau];
    const c = diff[tau + 1];
    const den = a - 2 * b + c;
    if (den > 0) p = tau + (a - c) / (2 * den);
  }
  return TRACK_RATE / p;
}

/** median of a small array (sorted in place) */
function median(v: number[]): number {
  v.sort((a, b) => a - b);
  return v[v.length >> 1];
}

/** One-pole-pair (biquad) low-pass, in place copy. */
function lowpass(x: Float32Array, rate: number, f0: number): Float32Array {
  const w = (2 * Math.PI * f0) / rate;
  const al = Math.sin(w) / (2 * 0.707);
  const c = Math.cos(w);
  const a0 = 1 + al;
  const b0 = (1 - c) / 2 / a0;
  const b1 = (1 - c) / a0;
  const a1 = (-2 * c) / a0;
  const a2 = (1 - al) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Log-energy rise per onset frame (O_HOP apart) in the band below ONSET_HZ. */
function onsetEnvelope(x: Float32Array): Float64Array {
  const y = lowpass(lowpass(x, TRACK_RATE, ONSET_HZ), TRACK_RATE, ONSET_HZ);
  const n = Math.max(0, Math.floor((y.length - O_WIN) / O_HOP));
  const e = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    const o = f * O_HOP;
    for (let j = 0; j < O_WIN; j++) s += y[o + j] * y[o + j];
    e[f] = Math.log(s / O_WIN + 1e-9);
  }
  const sorted = Float64Array.from(e).sort();
  // log-energy floor: well under the loud parts, so noise in silence can't rise
  const floor = (sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0) - 4;
  const rise = new Float64Array(n);
  // before the first frame is silence: a note right at the start still rises
  const at = (f: number) => (f < 0 ? Math.min(floor, e[0] ?? floor) : e[Math.min(f, n - 1)]);
  for (let f = 0; f < n; f++) {
    const after = Math.max(at(f), at(f + 1), at(f + 2));
    const before = Math.min(at(f - 4), at(f - 3), at(f - 2), at(f - 1));
    if (after > floor) rise[f] = Math.max(0, after - before);
  }
  return rise;
}

/**
 * Beat times, in onset frames: the tempo from the envelope's autocorrelation
 * (weighted toward ~120 BPM so it doesn't settle on half or double time),
 * then Ellis' dynamic-programming tracker, which follows a band that drifts.
 */
export function trackBeats(rise: Float64Array): number[] {
  const n = rise.length;
  const fps = TRACK_RATE / O_HOP;
  if (n < fps * 4) return [];
  let mean = 0;
  for (let f = 0; f < n; f++) mean += rise[f];
  mean /= n;
  const o = Float64Array.from(rise, (v) => v - mean);
  const lo = Math.round(fps * 0.3); // 200 BPM
  const hi = Math.round(fps * 1.0); // 60 BPM
  let period = Math.round(fps * 0.5);
  let bestScore = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    for (let f = lag; f < n; f++) s += o[f] * o[f - lag];
    const w = Math.exp(-0.5 * (Math.log2(lag / (fps * 0.5)) / 0.9) ** 2);
    if (s * w > bestScore) [bestScore, period] = [s * w, lag];
  }
  // refine to a fractional period around the integer best
  const ac = (lag: number) => {
    let s = 0;
    for (let f = lag; f < n; f++) s += o[f] * o[f - lag];
    return s;
  };
  const [a, b, c] = [ac(period - 1), ac(period), ac(period + 1)];
  const den = a - 2 * b + c;
  const P = den < 0 ? period + (a - c) / (2 * den) : period;

  // dynamic programming: each beat's score is its onset strength plus the
  // best predecessor, penalised by how far the gap strays from the period
  let sd = 0;
  for (let f = 0; f < n; f++) sd += o[f] * o[f];
  sd = Math.sqrt(sd / n) || 1;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let f = 0; f < n; f++) {
    const local = rise[f] / sd;
    let best = 0;
    let arg = -1;
    for (let p = Math.max(0, Math.round(f - 2 * P)); p <= f - Math.round(P / 2); p++) {
      const v = score[p] - BEAT_TIGHTNESS * Math.log((f - p) / P) ** 2;
      if (arg < 0 || v > best) [best, arg] = [v, p];
    }
    score[f] = local + (arg >= 0 ? best : 0);
    back[f] = arg;
  }
  let end = n - 1;
  for (let f = Math.max(0, n - Math.round(P)); f < n; f++) if (score[f] > score[end]) end = f;
  const beats: number[] = [];
  for (let f = end; f >= 0; f = back[f]) beats.push(f);
  beats.reverse();
  // extend the grid over any lead-in and tail the tracker left out
  while (beats.length && beats[0] - P >= 0) beats.unshift(beats[0] - P);
  while (beats.length && beats[beats.length - 1] < n) beats.push(beats[beats.length - 1] + P);
  return beats;
}

/** Onsets without a beat grid (clips too short to find a tempo in): every
 *  clear local peak of the rise, at most one per 80 ms. */
function freeOnsets(rise: Float64Array): number[] {
  const out: number[] = [];
  const near = 5;
  for (let f = 0; f < rise.length; f++) {
    const r = rise[f];
    if (r < ONSET_EIGHTH) continue;
    let peak = true;
    for (let k = Math.max(0, f - near); k <= Math.min(rise.length - 1, f + near) && peak; k++) {
      if (rise[k] > r || (rise[k] === r && k < f)) peak = false;
    }
    const t = (f * O_HOP + O_WIN / 2) / TRACK_RATE;
    if (peak && (!out.length || t - out[out.length - 1] >= 0.08)) out.push(t);
  }
  return out;
}

/**
 * Note onsets, in seconds, on a sixteenth-note grid: every slot of the beat
 * grid takes a note when a pluck-sized energy rise lands on it. Eighth slots
 * take any clear rise; the sixteenths in between need a strong one, which is
 * what keeps hi-hat and snare bleed between the notes out of the tab.
 */
export function detectOnsets(x: Float32Array): number[] {
  const rise = onsetEnvelope(x);
  const beats = trackBeats(rise);
  if (beats.length < 4) return freeOnsets(rise);
  const near = 3; // ±24 ms around a slot
  const slots: { f: number; r: number; eighth: boolean; on: boolean }[] = [];
  for (let k = 0; k + 1 < beats.length; k++) {
    for (let q = 0; q < 4; q++) {
      const f = beats[k] + ((beats[k + 1] - beats[k]) * q) / 4;
      const c = Math.round(f);
      let r = 0;
      for (let i = Math.max(0, c - near); i <= Math.min(rise.length - 1, c + near); i++) {
        r = Math.max(r, rise[i]);
      }
      const eighth = q % 2 === 0;
      slots.push({ f, r, eighth, on: r >= (eighth ? ONSET_EIGHTH : ONSET_SIXTEENTH) });
    }
  }
  // Inside a driving eighth-note line a pluck can barely rise over the last
  // one's sustain; when most eighths around a slot are plucked, a faint rise
  // there is taken as a note too. (No pitch, no note: the segment vote still
  // has to find one.)
  const eighths = slots.filter((s) => s.eighth);
  const dense = eighths.map((_, i) => {
    let n = 0;
    for (let k = i - 4; k <= i + 4; k++) if (k !== i && eighths[k]?.on) n++;
    return n >= 6;
  });
  eighths.forEach((s, i) => {
    if (!s.on && dense[i] && s.r >= ONSET_FAINT) s.on = true;
  });
  return slots.filter((s) => s.on).map((s) => (s.f * O_HOP + O_WIN / 2) / TRACK_RATE);
}

/**
 * A segment's pitch from its runs of pitched frames, or -1 when too few
 * frames are pitched. Votes go by pitch class first, so frames split between
 * a note and its octave still add up; the octave is then the lowest one with
 * a fair share of those votes, since YIN slips up onto the second harmonic
 * far more often than it slips down.
 */
function segmentPitch(runs: { m: number; from: number; to: number }[]): number {
  const byClass = new Map<number, Map<number, number>>();
  for (const r of runs) {
    const pc = r.m % 12;
    const oct = byClass.get(pc) ?? new Map<number, number>();
    oct.set(r.m, (oct.get(r.m) ?? 0) + r.to - r.from + 1);
    byClass.set(pc, oct);
  }
  let best: Map<number, number> | null = null;
  let bestN = 0;
  for (const oct of byClass.values()) {
    let total = 0;
    for (const c of oct.values()) total += c;
    if (total > bestN) [best, bestN] = [oct, total];
  }
  if (!best || bestN < MIN_VOICED) return -1;
  const sortedM = [...best.keys()].sort((a, b) => a - b);
  return sortedM.find((m) => best.get(m)! >= bestN * 0.25) ?? sortedM[0];
}

/**
 * Notes from mono samples at TRACK_RATE (already low-passed). Timing comes
 * from the onsets, pitch from a majority vote of the YIN frames between one
 * onset and the next, so repeated plucks of one pitch stay separate notes and
 * a frame or two of octave slip can't move a note. A pitch that changes and
 * holds inside a segment (slide, hammer-on) starts a note of its own. Yields
 * to the event loop every `yieldEvery` frames so a long track doesn't freeze
 * the page (0 runs straight through).
 */
export async function transcribeSamples(
  x: Float32Array,
  yieldEvery = 800,
): Promise<BassNote[]> {
  const frameLen = WIN + TAU_MAX;
  const nFrames = Math.max(0, Math.floor((x.length - frameLen) / HOP) + 1);
  if (!nFrames) return [];

  // loudness per frame, and a gate relative to the track's loud parts so a
  // quiet recording isn't treated as silence
  const rms = new Float64Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    let s = 0;
    const o = f * HOP;
    for (let j = 0; j < WIN; j++) s += x[o + j] * x[o + j];
    rms[f] = Math.sqrt(s / WIN);
  }
  const sorted = Float64Array.from(rms).sort();
  const gate = Math.max(1e-4, sorted[Math.floor(sorted.length * 0.9)] * 0.1);

  // pitch reads a narrower band than the onsets: guitars and keys leak into
  // the upper part of the rendered band and pull the tracker sharp
  const xp = lowpass(lowpass(x, TRACK_RATE, PITCH_HZ), TRACK_RATE, PITCH_HZ);

  // fractional MIDI pitch per frame, NaN where unpitched
  const pitch = new Float32Array(nFrames).fill(NaN);
  const diff = new Float64Array(TAU_MAX + 1);
  for (let f = 0; f < nFrames; f++) {
    if (yieldEvery && f % yieldEvery === yieldEvery - 1) await new Promise((r) => setTimeout(r, 0));
    if (rms[f] < gate) continue;
    const hz = yinFrame(xp, f * HOP, diff);
    if (hz) pitch[f] = 69 + 12 * Math.log2(hz / 440);
  }

  // Bands rarely sit on A440 exactly (and old tapes run fast or slow): find
  // how far the whole track leans off the semitone grid, as a circular mean
  // of every frame's distance from its nearest semitone, and round from there.
  let cs = 0;
  let sn = 0;
  for (let f = 0; f < nFrames; f++) {
    if (Number.isNaN(pitch[f])) continue;
    const a = 2 * Math.PI * (pitch[f] - Math.round(pitch[f]));
    cs += Math.cos(a);
    sn += Math.sin(a);
  }
  const tuning = cs || sn ? Math.atan2(sn, cs) / (2 * Math.PI) : 0;

  const midi = new Int16Array(nFrames).fill(-1);
  for (let f = 0; f < nFrames; f++) {
    if (Number.isNaN(pitch[f])) continue;
    let m = Math.round(pitch[f] - tuning);
    while (m < STRINGS[0]) m += 12; // below the low E (drop tunings): up an octave
    if (m <= STRINGS[3] + MAX_FRET) midi[f] = m;
  }

  // 3-frame median: kills single-frame blips before the votes
  const smooth = new Int16Array(nFrames).fill(-1);
  for (let f = 1; f < nFrames - 1; f++) smooth[f] = median([midi[f - 1], midi[f], midi[f + 1]]);

  /** frame whose window is centred on time t */
  const frameAt = (t: number) => Math.round((t * TRACK_RATE - WIN / 2) / HOP);
  const timeOf = (f: number) => (f * HOP + WIN / 2) / TRACK_RATE;

  const onsets = detectOnsets(x);
  const notes: BassNote[] = [];
  for (let i = 0; i < onsets.length; i++) {
    const t = onsets[i];
    const next = i + 1 < onsets.length ? onsets[i + 1] : timeOf(nFrames - 1);
    // skip the attack itself: the first frames of a pluck are noisy
    const f0 = Math.max(0, frameAt(t + ATTACK));
    const f1 = Math.min(nFrames - 1, frameAt(next) - 1);
    // runs of one pitch inside the segment
    const runs: { m: number; from: number; to: number }[] = [];
    for (let f = f0; f <= f1; f++) {
      const m = smooth[f];
      if (m < 0) continue;
      const last = runs[runs.length - 1];
      if (last && last.m === m && f - last.to <= 2) last.to = f;
      else runs.push({ m, from: f, to: f });
    }
    const voted = segmentPitch(runs);
    if (voted < 0) continue; // a drum hit, not a note
    // Frames scatter a third of a semitone around the note, so rounding each
    // one splits the votes between neighbours; the vote picks the octave and
    // rough pitch, the median of the fine pitches (folded onto that octave)
    // settles the semitone.
    const fine: number[] = [];
    for (let f = f0; f <= f1; f++) {
      if (Number.isNaN(pitch[f])) continue;
      let v = pitch[f] - tuning;
      v += 12 * Math.round((voted - v) / 12);
      fine.push(v);
    }
    const refined = Math.round(median(fine));
    const best = Math.abs(refined - voted) <= 1 && refined >= STRINGS[0] ? refined : voted;
    let end = timeOf(Math.max(...runs.filter((r) => r.m === voted).map((r) => r.to))) + HOP / TRACK_RATE;
    // a later stretch at another pitch (not just another octave of it) that
    // holds is a note of its own: a slide or a hammer-on
    const firstBest = runs.find((r) => r.m === voted)!;
    const change = runs.find(
      (r) =>
        r.from > firstBest.to &&
        Math.abs(r.m - voted) % 12 > 1 &&
        Math.abs(r.m - voted) % 12 < 11 &&
        r.to - r.from + 1 >= MIN_VOICED + 1,
    );
    if (change) {
      end = timeOf(change.from);
      notes.push({ t, end: Math.min(end, next), midi: best });
      notes.push({
        t: timeOf(change.from),
        end: Math.min(timeOf(change.to) + HOP / TRACK_RATE, next),
        midi: change.m,
      });
      continue;
    }
    notes.push({ t, end: Math.min(end, next), midi: best });
  }

  // a lone note an octave or a fifth below the same pitch on both sides is
  // the tracker locking onto a harmonic relation (octave slip, or a period
  // spanning two cycles of a strong third harmonic), not the bassist moving
  for (let i = 1; i + 1 < notes.length; i++) {
    const [p, c, n] = [notes[i - 1], notes[i], notes[i + 1]];
    const off = c.midi - p.midi;
    const harmonic = (d: number) => Math.abs(d) === 12 || d === -7 || d === -19;
    if (n.t - p.end > 0.6 || Math.abs(p.midi - n.midi) > 1) continue;
    if (harmonic(off)) c.midi = p.midi;
    else if (harmonic(c.midi - n.midi)) c.midi = n.midi;
  }
  return notes;
}

/**
 * Picks a string and fret for every note, the way a bassist would: near where
 * the hand already is, on the string it is already playing (riffs run along
 * one string far more than they cross), and low on the neck. Open strings are
 * cheap anywhere.
 */
export function toTab(notes: BassNote[], shift = 0): TabNote[] {
  const out: TabNote[] = [];
  let hand = 1;
  let prev = -1;
  for (const n of notes) {
    let m = n.midi + shift;
    while (m < STRINGS[0]) m += 12;
    while (m > STRINGS[3] + MAX_FRET) m -= 12;
    let best: { string: number; fret: number; cost: number } | null = null;
    for (let s = 0; s < STRINGS.length; s++) {
      const fret = m - STRINGS[s];
      if (fret < 0 || fret > MAX_FRET) continue;
      const move = fret === 0 ? 0.8 : Math.abs(fret - hand) * 0.5 + fret * 0.1;
      const cost = move + (prev >= 0 && s !== prev ? 0.6 : 0);
      if (!best || cost < best.cost) best = { string: s, fret, cost };
    }
    if (!best) continue;
    if (best.fret > 0) hand = best.fret;
    prev = best.string;
    out.push({ ...n, midi: m, string: best.string, fret: best.fret });
  }
  return out;
}

/**
 * Fetches and decodes a track's media, renders it low-passed and mono at
 * RENDER_RATE, decimates it to TRACK_RATE, and transcribes the bass. Null
 * when the media can't be decoded.
 */
export async function transcribeBassFromUrl(url: string): Promise<BassNote[] | null> {
  try {
    const data = await (await fetch(url)).arrayBuffer();
    const decoder = new OfflineAudioContext(1, 1, RENDER_RATE);
    const buf = await decoder.decodeAudioData(data);
    const ctx = new OfflineAudioContext(1, buf.length, RENDER_RATE);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // two cascaded biquads: a 24 dB/oct slope, and a clean decimation below
    let node: AudioNode = src;
    for (let i = 0; i < 2; i++) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = LOWPASS_HZ;
      lp.Q.value = 0.707;
      node.connect(lp);
      node = lp;
    }
    node.connect(ctx.destination);
    src.start();
    const rendered = (await ctx.startRendering()).getChannelData(0);
    const x = new Float32Array(Math.floor(rendered.length / 2));
    for (let i = 0; i < x.length; i++) x[i] = (rendered[2 * i] + rendered[2 * i + 1]) / 2;
    await new Promise((r) => setTimeout(r, 0));
    return await transcribeSamples(x);
  } catch {
    return null;
  }
}
