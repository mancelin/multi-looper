"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  type BassTranscript,
  midiName,
  rhythm,
  STRING_NAMES,
  toTab,
  transcribeBassFromUrl,
} from "@/lib/bassTab";
import { clampPitch } from "@/lib/musicKey";
import { player } from "@/lib/player/controller";
import { activeLoop, type Track } from "@/lib/types";
import { useUi } from "@/store/ui";

/** horizontal scale of the tab, px per second of track */
const PX_PER_S = 240;
/** the page turns once the playhead is this far across the viewport */
const TURN_AT = 0.8;
/** room left of the bar a page starts on, seconds */
const PAGE_LEAD = 0.1;
/** height of one string row, px */
const ROW = 24;
/** strings area: four rows and a little padding */
const STAFF = ROW * 4 + 8;
/** room under the strings for stems and beams */
const RHYTHM = 24;
const STEM_TOP = STAFF + 2;
const BEAM_Y = STAFF + RHYTHM - 5;
/** gap between a beam and the second beam of sixteenths */
const BEAM_GAP = 4;
/** length of a flag on a lone eighth or sixteenth */
const FLAG = 7;

/** transcriptions by media URL, kept for the session (they are seconds of work) */
const cache = new Map<string, Promise<BassTranscript | null>>();

type Result = { url: string; notes: BassTranscript | null };

/** Transcribes the track's bass once `enabled`; undefined while running. */
function useBassNotes(track: Track, enabled: boolean): BassTranscript | null | undefined {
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
  const tab = useMemo(() => (notes ? toTab(notes.notes, pitch) : []), [notes, pitch]);
  // rhythm reads the pitches as recorded: a shift moves every note alike
  const marks = useMemo(() => (notes ? rhythm(notes.notes, notes.beats) : null), [notes]);

  // YouTube's IFrame player exposes no audio, so there is nothing to transcribe
  if (!isFile) return null;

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
            {notes === undefined ? (
              <Note>Listening for the bass line…</Note>
            ) : notes === null ? (
              <Note>This track&apos;s audio couldn&apos;t be decoded.</Note>
            ) : !tab.length ? (
              <Note>No bass notes found.</Note>
            ) : (
              <TabView track={track} tab={tab} rhythm={marks!} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * SVG paths for the rhythm under the tab: a stem per note, the beams that
 * join eighths and sixteenths of one half-bar group (a flag when a note is
 * alone in its group), and the bar lines across the strings.
 */
function notationPaths(
  marks: ReturnType<typeof rhythm>["marks"],
  bars: number[],
  staffTop: number,
  staffBottom: number,
) {
  const x = (t: number) => Math.round(t * PX_PER_S) + 0.5;
  let stems = "";
  let beams = "";
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    stems += `M${x(m.t)} ${STEM_TOP}V${BEAM_Y + 1}`;
    if (!m.beams) continue;
    const prev = marks[i - 1];
    const next = marks[i + 1];
    const joinNext = next && next.beams && next.group === m.group;
    const joinPrev = prev && prev.beams && prev.group === m.group;
    if (joinNext) beams += `M${x(m.t) - 0.5} ${BEAM_Y}H${x(next.t) + 0.5}`;
    else if (!joinPrev) beams += `M${x(m.t) - 0.5} ${BEAM_Y}h${FLAG}`;
    if (m.beams === 2) {
      const y = BEAM_Y - BEAM_GAP;
      if (joinNext && next.beams === 2) beams += `M${x(m.t) - 0.5} ${y}H${x(next.t) + 0.5}`;
      else if (!(joinPrev && prev.beams === 2)) {
        // a lone sixteenth in a beamed group: a stub toward its neighbour
        beams += joinPrev && !joinNext ? `M${x(m.t) + 0.5} ${y}h${-FLAG}` : `M${x(m.t) - 0.5} ${y}h${FLAG}`;
      }
    }
  }
  const barPath = bars.map((t) => `M${x(t)} ${staffTop}V${staffBottom}`).join("");
  return { stems, beams, bars: barPath };
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="m-0 py-2 text-[12px] text-muted-3">{children}</p>;
}

function TabView({
  track,
  tab,
  rhythm: { marks, bars },
}: {
  track: Track;
  tab: ReturnType<typeof toTab>;
  rhythm: ReturnType<typeof rhythm>;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const widthRef = useRef(0);
  /** track time at the viewport's left edge */
  const pageRef = useRef<number | null>(null);
  const lp = activeLoop(track);

  // Paged like a printed tab, not scrolled: the notes hold still and the
  // playhead walks across them, and when it nears the right edge (or jumps
  // out of view: a seek, a loop wrapping) the page turns to start on the bar
  // the playhead is in. Moving text can't be read while playing along.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const pageStart = (t: number) => {
      let bar = -Infinity;
      for (const b of bars) {
        if (b > t) break;
        bar = b;
      }
      const span = widthRef.current / PX_PER_S;
      // no bar near (a clip without rhythm, or the lead-in): keep a margin
      return t - bar < span * 0.5 ? bar - PAGE_LEAD : t - span * 0.1;
    };
    const place = (t: number, force = false) => {
      const span = widthRef.current / PX_PER_S;
      let s0 = pageRef.current;
      if (force || s0 === null || t < s0 || t > s0 + span * TURN_AT) {
        s0 = pageStart(t);
        pageRef.current = s0;
        if (layerRef.current) layerRef.current.style.transform = `translateX(${-s0 * PX_PER_S}px)`;
      }
      if (headRef.current) headRef.current.style.transform = `translateX(${(t - s0) * PX_PER_S}px)`;
    };
    const ro = new ResizeObserver(() => {
      widthRef.current = view.clientWidth;
      place(player.getT(), true);
    });
    ro.observe(view);
    widthRef.current = view.clientWidth;
    place(player.getT(), true);
    const off = player.onTime((t) => place(t));
    return () => {
      ro.disconnect();
      off();
    };
  }, [track.id, bars]);

  const seek = (e: React.MouseEvent) => {
    const r = viewRef.current?.getBoundingClientRect();
    if (!r || pageRef.current === null) return;
    const t = pageRef.current + (e.clientX - r.left) / PX_PER_S;
    player.setT(Math.max(0, Math.min(track.duration, t)));
  };

  const height = STAFF + (marks.length ? RHYTHM : 0);
  const rowY = (string: number) => 4 + (3 - string) * ROW + ROW / 2;
  const notation = useMemo(() => notationPaths(marks, bars, rowY(3), rowY(0)), [marks, bars]);
  const width = Math.ceil(track.duration * PX_PER_S) + 40;

  return (
    <div className="flex gap-2">
      {/* string names, G on top as tab is read */}
      <div className="relative w-3 flex-none" style={{ height: STAFF }}>
        {[3, 2, 1, 0].map((s) => (
          <span
            key={s}
            className="tno absolute left-0 -translate-y-1/2 text-[11px] font-semibold text-muted-4"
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
        className="relative min-w-0 flex-1 cursor-pointer overflow-hidden rounded-[8px] bg-[#07080b]"
        style={{ height }}
      >
        {[0, 1, 2, 3].map((s) => (
          <div key={s} className="absolute inset-x-0 h-px bg-white/12" style={{ top: rowY(s) }} />
        ))}
        <div ref={layerRef} className="absolute left-0 top-0 h-full will-change-transform">
          {marks.length > 0 && (
            <svg
              data-testid="bass-rhythm"
              data-beams={marks.map((m) => m.beams).join("")}
              data-groups={new Set(marks.map((m) => m.group)).size}
              data-bars={bars.length}
              className="pointer-events-none absolute left-0 top-0"
              width={width}
              height={height}
              fill="none"
              strokeLinecap="butt"
            >
              <path d={notation.bars} stroke="rgba(255,255,255,.28)" strokeWidth={1} />
              <path d={notation.stems} stroke="rgba(184,191,202,.6)" strokeWidth={1} />
              <path d={notation.beams} stroke="rgba(184,191,202,.6)" strokeWidth={2} />
            </svg>
          )}
          {/* active loop */}
          <div
            className="absolute bottom-0 top-0 border-x border-[rgba(94,234,212,.4)]"
            style={{ left: lp.a * PX_PER_S, width: (lp.b - lp.a) * PX_PER_S }}
          />
          {tab.map((n) => (
            <span
              key={`${n.t}`}
              data-testid="bass-note"
              data-midi={n.midi}
              data-string={n.string}
              title={`${midiName(n.midi)} at ${n.t.toFixed(2)}s`}
              className={`tno absolute -translate-x-1/2 -translate-y-1/2 rounded-[3px] bg-[#07080b] px-[3px] text-[14px] font-bold leading-none ${
                n.t >= lp.a && n.t < lp.b ? "text-accent" : "text-ink-3"
              }`}
              style={{ left: n.t * PX_PER_S, top: rowY(n.string) }}
            >
              {n.fret}
            </span>
          ))}
        </div>
        {/* playhead, walking across the page */}
        <div
          ref={headRef}
          data-testid="bass-playhead"
          className="pointer-events-none absolute bottom-0 left-0 top-0 w-[2px] bg-playhead shadow-[0_0_8px_rgba(255,180,84,.6)] will-change-transform"
        />
      </div>
    </div>
  );
}
