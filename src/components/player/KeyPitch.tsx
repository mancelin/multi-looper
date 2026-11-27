"use client";

import { useEffect, useState } from "react";
import { NoteIcon } from "@/components/icons";
import {
  clampPitch,
  detectKeyFromUrl,
  fmtPitch,
  keyName,
  keyShort,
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
 * Key readout and pitch shift: -/+ step the track a semitone from its own key
 * (0 = as recorded), the readout shows the key it lands in, plus a reset.
 */
export function KeyPitch({ track }: { track: Track }) {
  const detecting = useKeyDetection(track);
  const isFile = track.kind === "file";
  const pitch = isFile ? clampPitch(track.pitch ?? 0) : 0;
  const key = track.songKey;
  const label = !isFile
    ? "Not for YouTube"
    : key
      ? keyShort(transposeKey(key, pitch))
      : detecting
        ? "Detecting…"
        : "Unknown key";

  return (
    <div
      className="flex flex-none items-center gap-2 rounded-[11px] border border-white/8 bg-panel-2 px-[14px] py-2"
      title={
        isFile
          ? key
            ? `Original key: ${keyName(key)}`
            : undefined
          : "YouTube doesn't expose its audio, so its pitch can't be shifted"
      }
    >
      <NoteIcon size={16} className="flex-none text-muted" />
      <StepButton
        label="Lower pitch a semitone"
        disabled={!isFile || pitch <= -PITCH_RANGE}
        onClick={() => player.applyPitch(pitch - 1)}
      >
        −
      </StepButton>
      <div className="flex min-w-[72px] items-baseline justify-center gap-[10px] whitespace-nowrap">
        <span data-testid="pitch-key" className="text-[13px] font-semibold text-ink">
          {label}
        </span>
        {isFile && pitch !== 0 && (
          <span data-testid="pitch-value" className="tno text-[11px] text-muted">
            {fmtPitch(pitch)} st
          </span>
        )}
      </div>
      <StepButton
        label="Raise pitch a semitone"
        disabled={!isFile || pitch >= PITCH_RANGE}
        onClick={() => player.applyPitch(pitch + 1)}
      >
        +
      </StepButton>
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

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-[7px] border border-white/9 bg-field-2 text-[16px] font-semibold leading-none text-ink hover:border-accent disabled:cursor-default disabled:opacity-35 disabled:hover:border-white/9"
    >
      {children}
    </button>
  );
}
