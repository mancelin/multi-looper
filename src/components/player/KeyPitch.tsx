"use client";

import { useEffect, useState } from "react";
import { NoteIcon } from "@/components/icons";
import {
  clampPitch,
  detectKeyFromUrl,
  fmtPitch,
  keyName,
  PITCH_RANGE,
  transposeKey,
} from "@/lib/musicKey";
import { player } from "@/lib/player/controller";
import type { Track } from "@/lib/types";
import { useLibrary } from "@/store/library";

/** track ids whose key detection is running or already failed this session */
const attempted = new Set<string>();

/**
 * Detects a file track's key once, in the background, and stores it on the
 * track (so it syncs and is never decoded again). Returns true while running.
 */
function useKeyDetection(track: Track): boolean {
  const [busyId, setBusyId] = useState<string | null>(null);
  const { id, kind, url, songKey } = track;
  useEffect(() => {
    if (kind !== "file" || !url || songKey || attempted.has(id)) return;
    attempted.add(id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the async job started
    setBusyId(id);
    void detectKeyFromUrl(url).then((key) => {
      if (key) useLibrary.getState().patchTrack(id, { songKey: key });
      setBusyId((b) => (b === id ? null : b));
    });
  }, [id, kind, url, songKey]);
  return busyId === id && !songKey;
}

/**
 * Key readout and pitch shift: a semitone slider centered on the track's own
 * key (0 = as recorded), showing the key it lands in, plus a reset.
 */
export function KeyPitch({ track }: { track: Track }) {
  const detecting = useKeyDetection(track);
  const isFile = track.kind === "file";
  const pitch = isFile ? clampPitch(track.pitch ?? 0) : 0;
  const key = track.songKey;
  const label = !isFile
    ? "Not for YouTube"
    : key
      ? keyName(transposeKey(key, pitch))
      : detecting
        ? "Detecting…"
        : "Unknown key";

  return (
    <div
      className="flex min-w-0 max-w-[420px] flex-1 basis-[280px] items-center gap-[10px] rounded-[11px] border border-white/8 bg-panel-2 px-[14px] py-2"
      title={
        isFile
          ? key
            ? `Original key: ${keyName(key)}`
            : undefined
          : "YouTube doesn't expose its audio, so its pitch can't be shifted"
      }
    >
      <NoteIcon size={16} className="flex-none text-muted" />
      <span className="flex-none text-[9.5px] font-semibold tracking-[.1em] text-muted-3">KEY</span>
      <input
        type="range"
        min={-PITCH_RANGE}
        max={PITCH_RANGE}
        step={1}
        value={pitch}
        disabled={!isFile}
        list="pitch-center"
        onChange={(e) => player.applyPitch(parseInt(e.target.value, 10))}
        aria-label="Pitch shift (semitones)"
        data-testid="pitch-slider"
        className="h-1 min-w-0 flex-1 accent-accent disabled:opacity-40"
      />
      <datalist id="pitch-center">
        <option value={0} />
      </datalist>
      <div className="flex flex-none flex-col items-end leading-tight">
        <span data-testid="pitch-key" className="text-[12.5px] font-semibold text-ink">
          {label}
        </span>
        {isFile && (
          <span data-testid="pitch-value" className="tno text-[10.5px] text-muted">
            {fmtPitch(pitch)} st
          </span>
        )}
      </div>
      <button
        onClick={() => player.applyPitch(0)}
        disabled={!pitch}
        title={key ? `Back to ${keyName(key)}` : "Back to the original pitch"}
        className="flex-none cursor-pointer border-none bg-transparent text-[11px] font-semibold text-accent disabled:cursor-default disabled:opacity-35"
      >
        Reset
      </button>
    </div>
  );
}
