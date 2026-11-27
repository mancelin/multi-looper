/* global sampleRate, registerProcessor, AudioWorkletProcessor */
/**
 * Pitch shifter AudioWorklet: a phase vocoder (after Stephan Bernsee's
 * smbPitchShift) that moves every partial by `ratio` while leaving the
 * tempo alone. Loaded by src/lib/player/pitchShift.ts; plain JS because
 * worklet modules are fetched as-is, outside the bundler.
 *
 * 2048-point frames, 4x overlap: ~45 ms of latency at 44.1 kHz, which the
 * playhead can't show. At ratio 1 the input is passed straight through.
 */

const FFT_SIZE = 2048;
const OSAMP = 4;
const STEP = FFT_SIZE / OSAMP;
const HALF = FFT_SIZE / 2;
const LATENCY = FFT_SIZE - STEP;
const TWO_PI = 2 * Math.PI;
const EXPECT = (TWO_PI * STEP) / FFT_SIZE;

const WINDOW = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) WINDOW[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / FFT_SIZE);

// bit-reversal permutation and twiddles, shared by every channel
const REV = new Uint32Array(FFT_SIZE);
for (let i = 0, j = 0; i < FFT_SIZE; i++) {
  REV[i] = j;
  let bit = FFT_SIZE >> 1;
  for (; j & bit; bit >>= 1) j ^= bit;
  j ^= bit;
}
const COS = new Float64Array(HALF);
const SIN = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) {
  COS[i] = Math.cos((TWO_PI * i) / FFT_SIZE);
  SIN[i] = Math.sin((TWO_PI * i) / FFT_SIZE);
}

/** In-place radix-2 FFT; sign -1 forward, +1 inverse (both unnormalized). */
function fft(re, im, sign) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = REV[i];
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= FFT_SIZE; len <<= 1) {
    const half = len >> 1;
    const stride = FFT_SIZE / len;
    for (let i = 0; i < FFT_SIZE; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * stride];
        const wi = sign * SIN[k * stride];
        const a = i + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

class Channel {
  constructor() {
    this.inFifo = new Float32Array(FFT_SIZE);
    this.outFifo = new Float32Array(FFT_SIZE);
    this.accum = new Float32Array(2 * FFT_SIZE);
    this.lastPhase = new Float64Array(HALF + 1);
    this.sumPhase = new Float64Array(HALF + 1);
    this.anaMagn = new Float64Array(HALF + 1);
    this.anaFreq = new Float64Array(HALF + 1);
    this.synMagn = new Float64Array(HALF + 1);
    this.synFreq = new Float64Array(HALF + 1);
    this.re = new Float64Array(FFT_SIZE);
    this.im = new Float64Array(FFT_SIZE);
    this.rover = LATENCY;
  }

  reset() {
    this.inFifo.fill(0);
    this.outFifo.fill(0);
    this.accum.fill(0);
    this.lastPhase.fill(0);
    this.sumPhase.fill(0);
    this.rover = LATENCY;
  }

  process(input, output, ratio) {
    for (let i = 0; i < output.length; i++) {
      this.inFifo[this.rover] = input ? input[i] : 0;
      output[i] = this.outFifo[this.rover - LATENCY];
      if (++this.rover >= FFT_SIZE) {
        this.rover = LATENCY;
        this.frame(ratio);
      }
    }
  }

  frame(ratio) {
    const { re, im, anaMagn, anaFreq, synMagn, synFreq, lastPhase, sumPhase } = this;
    const freqPerBin = sampleRate / FFT_SIZE;

    for (let k = 0; k < FFT_SIZE; k++) {
      re[k] = this.inFifo[k] * WINDOW[k];
      im[k] = 0;
    }
    fft(re, im, -1);

    // analysis: true frequency of each bin from its phase advance
    for (let k = 0; k <= HALF; k++) {
      const magn = 2 * Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const phase = Math.atan2(im[k], re[k]);
      let d = phase - lastPhase[k] - k * EXPECT;
      lastPhase[k] = phase;
      let qpd = Math.trunc(d / Math.PI);
      if (qpd >= 0) qpd += qpd & 1;
      else qpd -= qpd & 1;
      d -= Math.PI * qpd;
      anaMagn[k] = magn;
      anaFreq[k] = (k + (OSAMP * d) / TWO_PI) * freqPerBin;
    }

    // shift
    synMagn.fill(0);
    synFreq.fill(0);
    for (let k = 0; k <= HALF; k++) {
      const j = Math.floor(k * ratio);
      if (j > HALF) break;
      synMagn[j] += anaMagn[k];
      synFreq[j] = anaFreq[k] * ratio;
    }

    // synthesis: accumulate phase at the shifted frequencies
    for (let k = 0; k <= HALF; k++) {
      const d = ((synFreq[k] / freqPerBin - k) * TWO_PI) / OSAMP + k * EXPECT;
      // kept wrapped so it never loses precision over a long session
      sumPhase[k] = (sumPhase[k] + d) % TWO_PI;
      re[k] = synMagn[k] * Math.cos(sumPhase[k]);
      im[k] = synMagn[k] * Math.sin(sumPhase[k]);
    }
    for (let k = HALF + 1; k < FFT_SIZE; k++) {
      re[k] = 0;
      im[k] = 0;
    }
    fft(re, im, 1);

    const accum = this.accum;
    const scale = 2 / (HALF * OSAMP);
    for (let k = 0; k < FFT_SIZE; k++) accum[k] += scale * WINDOW[k] * re[k];
    this.outFifo.set(accum.subarray(0, STEP));
    accum.copyWithin(0, STEP);
    accum.fill(0, 2 * FFT_SIZE - STEP);
    this.inFifo.copyWithin(0, STEP, FFT_SIZE);
  }
}

class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "ratio", defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: "k-rate" }];
  }

  constructor() {
    super();
    this.channels = [];
    this.bypassed = true;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const ratio = parameters.ratio[0];
    const bypass = Math.abs(ratio - 1) < 1e-4;
    if (bypass) {
      for (let c = 0; c < output.length; c++) {
        const src = input[c] ?? input[0];
        if (src) output[c].set(src);
        else output[c].fill(0);
      }
      this.bypassed = true;
      return true;
    }
    if (this.bypassed) {
      // stale frames from the last shifted stretch would replay as a glitch
      for (const ch of this.channels) ch.reset();
      this.bypassed = false;
    }
    while (this.channels.length < output.length) this.channels.push(new Channel());
    for (let c = 0; c < output.length; c++) {
      this.channels[c].process(input[c] ?? input[0], output[c], ratio);
    }
    return true;
  }
}

registerProcessor("pitch-shifter", PitchShifter);
