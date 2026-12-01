/** Generates a mono 16-bit PCM WAV of the given duration (440 Hz sine). */
export function makeWav(seconds: number, sampleRate = 44100): Buffer {
  const n = Math.round(seconds * sampleRate);
  const dataSize = n * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < n; i++) {
    const v = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.6;
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

/**
 * Mono 16-bit PCM WAV of a I-IV-V-I triad progression in C major (each
 * chord 1.5s, four harmonics per note), for key detection.
 */
export function makeChordWav(sampleRate = 22050): Buffer {
  const chords = [
    [60, 64, 67],
    [65, 69, 72],
    [67, 71, 74],
    [60, 64, 67],
  ];
  const per = Math.round(1.5 * sampleRate);
  const n = per * chords.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = (i % per) / sampleRate;
    let v = 0;
    for (const m of chords[Math.floor(i / per)]) {
      const f = 440 * 2 ** ((m - 69) / 12);
      for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
    }
    buf.writeInt16LE(Math.round(v * 0.12 * 32767), 44 + i * 2);
  }
  return buf;
}

/**
 * Mono 16-bit PCM WAV of a plucked bass line: each MIDI note `noteSec` long
 * (decaying, five harmonics) followed by `gapSec` of silence, for bass
 * transcription.
 */
export function makeBassWav(
  notes: number[],
  noteSec = 0.6,
  gapSec = 0.1,
  sampleRate = 22050,
): Buffer {
  const note = Math.round(noteSec * sampleRate);
  const per = Math.round((noteSec + gapSec) * sampleRate);
  const n = per * notes.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const k = i % per;
    let v = 0;
    if (k < note) {
      const t = k / sampleRate;
      const f = 440 * 2 ** ((notes[Math.floor(i / per)] - 69) / 12);
      const env = Math.min(1, k / 80) * Math.exp(-t * 2.5);
      for (let h = 1; h <= 5; h++) v += (Math.sin(2 * Math.PI * f * h * t) / h) * env;
    }
    buf.writeInt16LE(Math.round(v * 0.35 * 32767), 44 + i * 2);
  }
  return buf;
}
