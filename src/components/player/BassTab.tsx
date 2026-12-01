"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  type BassNote,
  midiName,
  STRING_NAMES,
  toTab,
  transcribeBassFromUrl,
} from "@/lib/bassTab";
import { clampPitch } from "@/lib/musicKey";
import { player } from "@/lib/player/controller";
import { activeLoop, type Track } from "@/lib/types";
import { useUi } from "@/store/ui";

/** horizontal scale of the tab, px per second of track */
const PX_PER_S = 120;
/** where the playhead sits across the tab viewport (0 = left edge) */
const LEAD = 0.25;
/** height of one string row, px */
const ROW = 20;

/** transcriptions by media URL, kept for the session (they are seconds of work) */
const cache = new Map<string, Promise<BassNote[] | null>>();

type Result = { url: string; notes: BassNote[] | null };

/** Transcribes the track's bass once `enabled`; undefined while running. */
function useBassNotes(track: Track, enabled: boolean): BassNote[] | null | undefined {
  const url = track.kind === "file" ? track.url : undefined;
  const [res, setRes] = useState<Result | null>(null);
  useEffect(() => {
    if (!enabled || !url) return;
    let job = cache.get(url);
    if (!job) {
      job = transcribeBassFromUrl(url);
      cache.set(url, job);
    }
    let live = true;
    void job.then((notes) => {
      if (live) setRes({ url, notes });
    });
    return () => {
      live = false;
    };
  }, [enabled, url]);
  return res && res.url === url ? res.notes : undefined;
}

/**
 * The foldable bass tab under the waveform: the track's bass line, transcribed
 * from its audio on first unfold, as 4-string tablature that scrolls past a
 * fixed playhead. Like the waveform, the scroll follows `player.onTime()`
 * imperatively so React never renders at frame rate. Clicking the tab seeks.
 */
export function BassTab({ track }: { track: Track }) {
  const open = useUi((s) => s.bassTabOpen);
  const toggle = useUi((s) => s.toggleBassTab);
  const isFile = track.kind === "file";
  const notes = useBassNotes(track, open && isFile);
  const pitch = isFile ? clampPitch(track.pitch ?? 0) : 0;
  const tab = useMemo(() => (notes ? toTab(notes, pitch) : []), [notes, pitch]);

  return (
    <div className="px-4 pt-3 sm:px-[26px]">
      <div className="rounded-[12px] border border-white/8 bg-panel-2">
        <div className="flex items-center gap-[11px] px-[14px] py-[7px]">
          <button
            onClick={toggle}
            data-testid="bass-tab-toggle"
            title={open ? "Hide the tab" : "Show the tab"}
            aria-expanded={open}
            className="flex flex-1 cursor-pointer items-center gap-[11px] border-none bg-transparent p-0 text-left"
          >
            <span
              className="flex h-[18px] w-[18px] items-center justify-center text-muted transition-transform"
              style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)" }}
            >
              <svg viewBox="0 0 16 16" width="12" height="12" fill="none">
                <path
                  d="M4 6l4 4 4-4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="text-[9.5px] font-semibold tracking-[.1em] text-muted-3">TAB</span>
          </button>
          {/* the instrument the tab is transcribed for; bass is the only one so far */}
          <select
            value="bass"
            onChange={() => {}}
            aria-label="Tab instrument"
            data-testid="tab-instrument"
            className="h-[27px] flex-none cursor-pointer rounded-[9px] border border-white/10 bg-field-2 px-[10px] text-[12px] font-semibold text-ink-2 outline-none hover:border-accent focus:border-accent"
          >
            <option value="bass">Bass</option>
          </select>
        </div>

        {open && (
          <div className="px-[14px] pb-[12px] pt-[2px]">
            {!isFile ? (
              <Note>YouTube doesn&apos;t expose its audio, so its bass can&apos;t be transcribed.</Note>
            ) : notes === undefined ? (
              <Note>Listening for the bass line…</Note>
            ) : notes === null ? (
              <Note>This track&apos;s audio couldn&apos;t be decoded.</Note>
            ) : !tab.length ? (
              <Note>No bass notes found.</Note>
            ) : (
              <TabView track={track} tab={tab} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="m-0 py-2 text-[12px] text-muted-3">{children}</p>;
}

function TabView({ track, tab }: { track: Track; tab: ReturnType<typeof toTab> }) {
  const viewRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(0);
  const lp = activeLoop(track);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const place = (t: number) => {
      if (layerRef.current) {
        layerRef.current.style.transform = `translateX(${widthRef.current * LEAD - t * PX_PER_S}px)`;
      }
    };
    const ro = new ResizeObserver(() => {
      widthRef.current = view.clientWidth;
      place(player.getT());
    });
    ro.observe(view);
    widthRef.current = view.clientWidth;
    place(player.getT());
    const off = player.onTime((t) => place(t));
    return () => {
      ro.disconnect();
      off();
    };
  }, [track.id]);

  const seek = (e: React.MouseEvent) => {
    const r = viewRef.current?.getBoundingClientRect();
    if (!r) return;
    const t = player.getT() + (e.clientX - r.left - r.width * LEAD) / PX_PER_S;
    player.setT(Math.max(0, Math.min(track.duration, t)));
  };

  const height = ROW * 4 + 8;
  const rowY = (string: number) => 4 + (3 - string) * ROW + ROW / 2;

  return (
    <div className="flex gap-2">
      {/* string names, G on top as tab is read */}
      <div className="relative w-3 flex-none" style={{ height }}>
        {[3, 2, 1, 0].map((s) => (
          <span
            key={s}
            className="tno absolute left-0 -translate-y-1/2 text-[10px] font-semibold text-muted-4"
            style={{ top: rowY(s) }}
          >
            {STRING_NAMES[s]}
          </span>
        ))}
      </div>
      <div
        ref={viewRef}
        data-testid="bass-tab"
        onClick={seek}
        title="Click to move the playhead"
        className="relative min-w-0 flex-1 cursor-pointer overflow-hidden rounded-[8px] bg-field"
        style={{ height }}
      >
        {[0, 1, 2, 3].map((s) => (
          <div key={s} className="absolute inset-x-0 h-px bg-white/12" style={{ top: rowY(s) }} />
        ))}
        <div ref={layerRef} className="absolute left-0 top-0 h-full will-change-transform">
          {/* active loop */}
          <div
            className="absolute bottom-0 top-0 border-x border-[rgba(94,234,212,.4)] bg-[rgba(94,234,212,.06)]"
            style={{ left: lp.a * PX_PER_S, width: (lp.b - lp.a) * PX_PER_S }}
          />
          {tab.map((n) => (
            <span
              key={`${n.t}`}
              data-testid="bass-note"
              data-midi={n.midi}
              data-string={n.string}
              title={`${midiName(n.midi)} at ${n.t.toFixed(2)}s`}
              className={`tno absolute -translate-x-1/2 -translate-y-1/2 rounded-[3px] bg-field px-[2px] text-[11px] font-semibold leading-none ${
                n.t >= lp.a && n.t < lp.b ? "text-accent" : "text-ink-3"
              }`}
              style={{ left: n.t * PX_PER_S, top: rowY(n.string) }}
            >
              {n.fret}
            </span>
          ))}
        </div>
        {/* fixed playhead */}
        <div
          className="pointer-events-none absolute bottom-0 top-0 w-[2px] bg-playhead shadow-[0_0_8px_rgba(255,180,84,.6)]"
          style={{ left: `${LEAD * 100}%` }}
        />
      </div>
    </div>
  );
}
