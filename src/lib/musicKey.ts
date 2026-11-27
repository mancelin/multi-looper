/**
 * Musical key of a track: detection from the decoded audio, naming, and the
 * transposition the pitch slider applies on top of it.
 *
 * Detection is the classic Krumhansl-Schmuckler approach: a chromagram (how
 * much energy falls on each of the 12 pitch classes, summed over the whole
 * track) correlated against the Krumhansl-Kessler major/minor key profiles
 * rotated to all 12 tonics; the best of the 24 correlations wins.
 */

export interface SongKey {
  /** pitch class of the tonic, 0 = C … 11 = B */
  tonic: number;
  minor: boolean;
}

/** Semitone range of the pitch slider, each way. */
export const PITCH_RANGE = 12;

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export function keyName(k: SongKey): string {
  return `${NAMES[((k.tonic % 12) + 12) % 12]} ${k.minor ? "minor" : "major"}`;
}

/** Short chord-chart form: "C", "F#", "Am". */
export function keyShort(k: SongKey): string {
  return NAMES[((k.tonic % 12) + 12) % 12] + (k.minor ? "m" : "");
}

/** The key the track sounds in once shifted by `semitones`. */
export function transposeKey(k: SongKey, semitones: number): SongKey {
  return { tonic: (((k.tonic + semitones) % 12) + 12) % 12, minor: k.minor };
}

/** Clamped whole-semitone shift; anything unusable reads as 0. */
export function clampPitch(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  return Math.max(-PITCH_RANGE, Math.min(PITCH_RANGE, Math.round(semitones)));
}

/** "+2", "-3", "0" */
export function fmtPitch(semitones: number): string {
  return semitones > 0 ? `+${semitones}` : String(semitones);
}

/** Playback-rate ratio of a semitone shift. */
export function pitchRatio(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

export function isSongKey(v: unknown): v is SongKey {
  if (!v || typeof v !== "object") return false;
  const k = v as SongKey;
  return Number.isInteger(k.tonic) && k.tonic >= 0 && k.tonic < 12 && typeof k.minor === "boolean";
}

// ---------- detection ----------

// Krumhansl-Kessler probe-tone profiles, tonic first
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Sample rate the audio is decoded at for analysis: plenty for 65 Hz-2 kHz. */
export const ANALYSIS_RATE = 11025;
const FFT_SIZE = 8192; // ~1.35 Hz bins at 11025 Hz: resolves semitones down to C2
const HOP = 4096;
const F_MIN = 65; // C2
const F_MAX = 2100; // ~C7

/** In-place iterative radix-2 FFT (forward, unnormalized). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** 12-bin chromagram of mono samples, each frame normalized to its peak. */
export function chromagram(samples: Float32Array, sampleRate: number): number[] {
  const chroma = new Array<number>(12).fill(0);
  const win = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  // pitch class of every analysed bin, precomputed
  const lo = Math.max(1, Math.ceil((F_MIN * FFT_SIZE) / sampleRate));
  const hi = Math.min(FFT_SIZE / 2 - 1, Math.floor((F_MAX * FFT_SIZE) / sampleRate));
  const pc = new Int8Array(hi + 1);
  for (let k = lo; k <= hi; k++) {
    const midi = 69 + 12 * Math.log2((k * sampleRate) / FFT_SIZE / 440);
    pc[k] = ((Math.round(midi) % 12) + 12) % 12;
  }
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const frame = new Array<number>(12);
  for (let start = 0; start + FFT_SIZE <= samples.length; start += HOP) {
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const v = samples[start + i];
      energy += v * v;
      re[i] = v * win[i];
      im[i] = 0;
    }
    if (energy / FFT_SIZE < 1e-7) continue; // silence says nothing about the key
    fft(re, im);
    frame.fill(0);
    for (let k = lo; k <= hi; k++) frame[pc[k]] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    const peak = Math.max(...frame);
    if (peak > 0) for (let i = 0; i < 12; i++) chroma[i] += frame[i] / peak;
  }
  return chroma;
}

function correlation(x: number[], y: number[]): number {
  const mx = x.reduce((s, v) => s + v, 0) / x.length;
  const my = y.reduce((s, v) => s + v, 0) / y.length;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < x.length; i++) {
    num += (x[i] - mx) * (y[i] - my);
    dx += (x[i] - mx) ** 2;
    dy += (y[i] - my) ** 2;
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : 0;
}

/** Best-matching key for a chromagram; null when it carries no tonal content. */
export function keyFromChroma(chroma: number[]): SongKey | null {
  if (!chroma.some((v) => v > 0)) return null;
  let best: SongKey | null = null;
  let bestR = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    // chroma rotated so the candidate tonic comes first
    const rotated = chroma.map((_, i) => chroma[(i + tonic) % 12]);
    for (const minor of [false, true]) {
      const r = correlation(rotated, minor ? MINOR : MAJOR);
      if (r > bestR) {
        bestR = r;
        best = { tonic, minor };
      }
    }
  }
  return best;
}

export function detectKeyFromSamples(samples: Float32Array, sampleRate: number): SongKey | null {
  return keyFromChroma(chromagram(samples, sampleRate));
}

/**
 * Fetches and decodes a track's media (object URL or PocketBase file URL),
 * downsampled to ANALYSIS_RATE by the decoder itself, and detects its key.
 * Null when the media can't be decoded or holds no tonal content.
 */
export async function detectKeyFromUrl(url: string): Promise<SongKey | null> {
  try {
    const data = await (await fetch(url)).arrayBuffer();
    // an offline context decodes straight to its own sample rate
    const ctx = new OfflineAudioContext(1, 1, ANALYSIS_RATE);
    const buf = await ctx.decodeAudioData(data);
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
    }
    // let the UI breathe before the (synchronous) analysis
    await new Promise((r) => setTimeout(r, 0));
    return detectKeyFromSamples(mono, buf.sampleRate);
  } catch {
    return null;
  }
}
