"use client";

import { pitchRatio } from "@/lib/musicKey";

/**
 * Web Audio chain for the `<video>` backend's pitch shift:
 *   media element → pitch-shifter worklet → gain (volume) → speakers
 *
 * Built lazily, the first time a track actually asks for a shift, and then
 * kept: once an element is captured by createMediaElementSource its sound
 * only ever leaves through the graph. Volume moves to the gain node then, so
 * element.volume stays at 1 (browsers disagree on whether it applies to the
 * captured signal). The YouTube backend has no audio we can reach, so this
 * is file tracks only.
 */
class PitchGraph {
  private el: HTMLMediaElement | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private shifter: AudioWorkletNode | null = null;
  private gain: GainNode | null = null;
  private semitones = 0;
  private volume = 1;

  /** True once the element's audio runs through the graph. */
  get active(): boolean {
    return !!this.ctx && !!this.el;
  }

  /**
   * Applies a shift (in semitones) and volume to `el`. Builds the graph on
   * the first non-zero shift; must run from a user gesture (play press,
   * slider move) or the context starts suspended and the media goes silent.
   */
  apply(el: HTMLMediaElement, semitones: number, volume: number): void {
    this.semitones = semitones;
    this.volume = volume;
    if (this.el !== el) {
      if (!semitones) return; // nothing to shift yet - keep the native path
      this.build(el);
    }
    this.push();
    if (this.ctx?.state === "suspended") void this.ctx.resume().catch(() => {});
  }

  /** Volume only (no graph build): applies to the gain once captured. */
  setVolume(volume: number): void {
    this.volume = volume;
    this.push();
  }

  private push(): void {
    if (!this.ctx || !this.el) return;
    this.el.volume = 1;
    this.gain?.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    this.shifter?.parameters
      .get("ratio")
      ?.setValueAtTime(pitchRatio(this.semitones), this.ctx.currentTime);
  }

  private build(el: HTMLMediaElement): void {
    void this.ctx?.close().catch(() => {});
    this.shifter = null;
    this.el = el;
    const ctx = new AudioContext({ latencyHint: "playback" });
    this.ctx = ctx;
    this.source = ctx.createMediaElementSource(el);
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
    // unshifted until the worklet module has loaded, rather than silent
    this.source.connect(this.gain);
    void ctx.audioWorklet
      .addModule("/pitch-shifter.worklet.js")
      .then(() => {
        if (this.ctx !== ctx || !this.source || !this.gain) return;
        const shifter = new AudioWorkletNode(ctx, "pitch-shifter", {
          channelCount: 2,
          channelCountMode: "explicit",
          channelInterpretation: "speakers",
          outputChannelCount: [2],
        });
        this.source.disconnect();
        this.source.connect(shifter);
        shifter.connect(this.gain);
        this.shifter = shifter;
        this.push();
      })
      .catch((e) => console.error("[pitch] worklet failed to load", e));
  }
}

export const pitchGraph = new PitchGraph();
