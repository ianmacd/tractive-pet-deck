/**
 * Is the tracker off the pet? Tractive's health overview has a timeline of the day (sleep, rest,
 * active, OFF_PET), in seconds from local midnight. It only reaches Tractive every few hours, so a
 * later outdoor GPS fix (the tracker moving about outside) overrides it.
 */
import { type Fix, isWifi } from "./geo";

export type Segment = { startOffsetSeconds?: number; durationSeconds?: number; state?: string };

/** Seconds after the end of an OFF_PET stretch before a GPS fix counts as "back on". */
const GRACE_S = 120;

/**
 * Unix seconds since when the tracker has been off, or undefined if it's on (or we can't tell).
 * `dayStart` is local midnight (Unix seconds) of the day the timeline belongs to.
 */
export function trackerOffSince(segments: Segment[] | undefined, dayStart: number, fixes: Fix[]): number | undefined {
	const segs = (segments ?? []).filter((s) => typeof s.startOffsetSeconds === "number");
	if (!segs.length) return undefined;
	const last = segs.reduce((a, b) => (b.startOffsetSeconds! > a.startOffsetSeconds! ? b : a));
	if (last.state !== "OFF_PET") return undefined;
	// Walk back over touching OFF_PET segments to find when it came off.
	let start = last.startOffsetSeconds!;
	for (const s of [...segs].sort((a, b) => b.startOffsetSeconds! - a.startOffsetSeconds!)) {
		if (s.state === "OFF_PET" && s.startOffsetSeconds! + (s.durationSeconds ?? 0) >= start - 60) start = Math.min(start, s.startOffsetSeconds!);
	}
	const end = dayStart + last.startOffsetSeconds! + (last.durationSeconds ?? 0);
	if (fixes.some((f) => !isWifi(f) && f.accuracy <= 25 && f.time > end + GRACE_S)) return undefined;
	return dayStart + start;
}

/** The timeline from a raw health overview, if it has one. */
export function timelineOf(overview: Record<string, unknown> | undefined): Segment[] | undefined {
	const t = overview?.stateTimeline as { segments?: unknown } | undefined;
	return Array.isArray(t?.segments) ? (t.segments as Segment[]) : undefined;
}
