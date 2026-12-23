/**
 * Draws the Health, Battery and Find keys (144 × 144) as SVG, and a dial version (200 × 100) that
 * shows the key art on the left and words on the right. Pure, like render.ts.
 */
import { FONT, fitLines, formatClock, widthEm } from "./render";

export const S = 144;
const C = S / 2;

export type Metric = {
	/** Raw status from Tractive, e.g. "NORMAL", "ELEVATED", "NOT_ENOUGH_DATA_TODAY". */
	status?: string;
	/** A number, if Tractive sends one (bpm, breaths/min). */
	value?: number;
	/** True when the status is from yesterday (dayOffset −1). */
	yesterday?: boolean;
};

export type Health = {
	activity?: { minutes: number; goal: number };
	sleep?: { night: number; day: number; calm: number };
	/** Today's states from midnight: seconds from local midnight, length, and the state. */
	timeline?: { start: number; duration: number; state: string }[];
	/** When Tractive last synced the activity data (Unix seconds). */
	syncedAt?: number;
	heart: Metric;
	breathing: Metric;
	scratch: Metric;
	bark: Metric;
};

export const PAGES = ["overview", "activity", "sleep", "heart", "breathing", "scratch", "bark"] as const;
export type Page = (typeof PAGES)[number];

/** The pages a key cycles through: all, or all but the overview. */
export function pagesFor(s: { includeOverview?: boolean | string } | undefined): readonly Page[] {
	const withOverview = !(s?.includeOverview === false || s?.includeOverview === "false");
	return withOverview ? PAGES : PAGES.filter((p) => p !== "overview");
}

export type HealthState =
	| { kind: "loading"; name: string }
	| { kind: "error"; name: string; message: string }
	| { kind: "ok"; name: string; health: Health; updating?: boolean };

export type Grade = "good" | "watch" | "bad" | "none";

/** Colours for the states in Tractive's timeline. */
export const STATE_COLOUR: Record<string, string> = {
	SLEEP: "#6C7BFF",
	REST: "#4FC3C9",
	ACTIVE: "#FFB13B",
	VERY_ACTIVE: "#FF6A3D",
	OFF_PET: "#5A6068",
};

const GRADE_COLOUR: Record<Grade, string> = { good: "#3FBF6A", watch: "#F2B21B", bad: "#F2542D", none: "#5A6068" };

function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export const t = (x: number, y: number, size: number, weight: number, fill: string, s: string, anchor = "middle", extra = "") =>
	`<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${extra}>${esc(s)}</text>`;

const svg = (body: string, w = S, h = S) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

/** Arc from angle a0 to a1 (degrees, 0 = 12 o'clock, clockwise). */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
	const p = (a: number) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)] as const;
	const [x0, y0] = p(a0);
	const [x1, y1] = p(a1);
	return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** Red (0) → amber → green (1 and over), as an RGB hex (SVG Tiny has no hsl()). */
export function progressColour(f: number): string {
	const h = Math.max(0, Math.min(1, f)) * 125;
	const s = 0.85;
	const l = 0.52;
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const ch = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
	return `#${[ch(0), ch(8), ch(4)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function titleCase(s: string): string {
	const w = s.toLowerCase().replace(/_/g, " ");
	return w.charAt(0).toUpperCase() + w.slice(1);
}

function noData(status: string | undefined): boolean {
	// NOT_ENOUGH_DATA_TODAY, NOT_SYNCED_YET (just after midnight, before the day's first sync), ...
	return !status || status.startsWith("NOT_") || status.startsWith("NO_") || status === "CALCULATING_BASELINE" || status === "UNKNOWN";
}

/** How worried to be about a metric, and the word to show. */
export function grade(kind: "heart" | "breathing" | "scratch" | "bark", m: Metric): { grade: Grade; word: string } {
	const s = m.status?.toUpperCase();
	if (s === "CALCULATING_BASELINE") return { grade: "none", word: "Learning normal" };
	if (s === "NOT_SYNCED_YET") return { grade: "none", word: "Not synced yet" };
	if (s === "NOT_FOR_THIS_PET") return { grade: "none", word: "Dogs only" };
	if (noData(s)) return { grade: "none", word: "Not enough data yet" };
	if (s === "NORMAL") return { grade: "good", word: "Normal" };
	if (s === "ELEVATED" || s === "HIGH" || s === "FREQUENT" || s === "VERY_FREQUENT") {
		return { grade: "bad", word: kind === "heart" ? "ELEVATED" : kind === "breathing" ? "Fast" : kind === "bark" ? "A lot" : "Frequent" };
	}
	if (s === "INFREQUENT" || s === "LOW" || s === "LESS") return { grade: "good", word: titleCase(s!) };
	return { grade: "watch", word: titleCase(s!) };
}

function dots(i: number, n: number, fg = "#FFFFFF"): string {
	if (n <= 1) return "";
	const x0 = C - ((n - 1) * 10) / 2;
	return Array.from({ length: n }, (_, k) => `<circle cx="${x0 + k * 10}" cy="137" r="${k === i ? 3 : 2}" fill="${fg}" fill-opacity="${k === i ? 0.95 : 0.3}"/>`).join("");
}

export const header = (s: string) => {
	const size = Math.min(15, Number(((S - 16) / (widthEm(s.toUpperCase()) + s.length * 0.14)).toFixed(1)));
	return t(C, 19, size, 700, "#FFFFFF", s.toUpperCase(), "middle", 'letter-spacing="2" fill-opacity="0.8"');
};

function heartPath(x: number, y: number, k: number): string {
	return `M${x} ${y + k * 0.9}C${x - k * 1.6} ${y - k * 0.1} ${x - k * 0.9} ${y - k * 1.3} ${x} ${y - k * 0.45}C${x + k * 0.9} ${y - k * 1.3} ${x + k * 1.6} ${y - k * 0.1} ${x} ${y + k * 0.9}z`;
}

function yesterdayNote(m: Metric): string {
	return m.yesterday ? t(C, 33, 10, 600, "#FFFFFF", "yesterday", "middle", 'fill-opacity="0.55"') : "";
}

/** Why there's nothing to show, in a few words. */
function noDataWord(m?: Metric): string {
	const s = m?.status?.toUpperCase();
	return s === "CALCULATING_BASELINE" ? "Learning normal" : s === "NOT_SYNCED_YET" ? "Not synced yet" : s === "NOT_FOR_THIS_PET" ? "Dogs only" : "Not enough data";
}

/** Activity and sleep have no status of their own: borrow "not synced yet" from the others. */
function syncHint(h: Health): Metric | undefined {
	return [h.heart, h.breathing, h.scratch, h.bark].find((m) => m?.status?.toUpperCase() === "NOT_SYNCED_YET");
}

export function noDataPage(name: string, what: string, i: number, n: number, m?: Metric): string {
	const parts = [`<rect width="${S}" height="${S}" fill="#1A1C1F"/>`, header(name)];
	parts.push(`<circle cx="${C}" cy="58" r="20" fill="none" stroke="#6B7178" stroke-width="2.5" stroke-dasharray="4 3"/>`);
	parts.push(t(C, 64, 17, 700, "#8A9097", "?"));
	const wf = fitLines(what, S - 12, 16, 11, 1);
	parts.push(t(C, 102, wf.size, 700, "#D5DAE0", wf.lines[0] ?? ""));
	parts.push(t(C, 122, 13, 600, "#9AA1A8", noDataWord(m)));
	parts.push(dots(i, n, "#C9CED4"));
	return parts.join("");
}

// --- Pages ----------------------------------------------------------------------------------

function activityPage(name: string, h: Health, i: number, n: number): string {
	if (!h.activity) return noDataPage(name, "Activity", i, n, syncHint(h));
	const { minutes, goal } = h.activity;
	const f = goal > 0 ? minutes / goal : 0;
	const col = progressColour(f);
	const r = 49;
	const cy = 83;
	const parts = [`<rect width="${S}" height="${S}" fill="#101418"/>`, header(name)];
	parts.push(`<circle cx="${C}" cy="${cy}" r="${r}" fill="none" stroke="#FFFFFF" stroke-opacity="0.09" stroke-width="13"/>`);
	if (f > 0.005) {
		const lap1 = Math.min(f, 0.9999) * 360;
		parts.push(`<path d="${arc(C, cy, r, 0, lap1)}" fill="none" stroke="${col}" stroke-opacity="0.25" stroke-width="21" stroke-linecap="round"/>`);
		parts.push(`<path d="${arc(C, cy, r, 0, lap1)}" fill="none" stroke="${col}" stroke-width="13" stroke-linecap="round"/>`);
	}
	if (f > 1.005) {
		const lap2 = Math.min(f - 1, 0.9999) * 360;
		parts.push(`<path d="${arc(C, cy, r, 0, lap2)}" fill="none" stroke="#0B3D1A" stroke-width="15" stroke-linecap="round"/>`);
		parts.push(`<path d="${arc(C, cy, r, 0, lap2)}" fill="none" stroke="#7CFF9E" stroke-width="13" stroke-linecap="round"/>`);
	}
	parts.push(t(C, cy + 11, minutes >= 1000 ? 28 : 36, 700, "#FFFFFF", String(Math.round(minutes))));
	parts.push(t(C, cy + 28, 13, 600, "#C3CCD5", `of ${goal} min`));
	if (f >= 1 && f < 2) parts.push(`<path d="M${C - 7} ${cy - 20}l5 5l9 -10" fill="none" stroke="#7CFF9E" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
	if (f >= 2) parts.push(t(C, cy - 24, 10, 700, "#7CFF9E", `${Math.round(f * 100)}%`));
	parts.push(dots(i, n));
	return parts.join("");
}

function sleepPage(name: string, h: Health, i: number, n: number): string {
	if (!h.sleep) return noDataPage(name, "Sleep", i, n, syncHint(h));
	const { night, day, calm } = h.sleep;
	const active = h.activity?.minutes ?? 0;
	const cy = 83;
	const r = 49;
	const parts = [
		`<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0B1030"/><stop offset="1" stop-color="#1D2A5C"/></linearGradient></defs>`,
		`<rect width="${S}" height="${S}" fill="url(#sky)"/>`,
	];
	for (const [x, y, rr] of [[18, 30, 1.2], [126, 26, 1], [130, 108, 1.3], [12, 112, 1], [110, 44, 0.8]] as const)
		parts.push(`<circle cx="${x}" cy="${y}" r="${rr}" fill="#FFFFFF" fill-opacity="0.8"/>`);
	parts.push(header(name));
	parts.push(`<circle cx="${C}" cy="${cy}" r="${r}" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="12"/>`);
	if (h.timeline?.length) {
		// A 24-hour clock: midnight at the top, each state drawn when it happened.
		for (const seg of h.timeline) {
			const col = STATE_COLOUR[seg.state] ?? "#5A6068";
			const a0 = (seg.start / 86400) * 360;
			const a1 = ((seg.start + seg.duration) / 86400) * 360;
			if (a1 - a0 > 0.3) parts.push(`<path d="${arc(C, cy, r, a0, Math.min(a1, 359.99))}" fill="none" stroke="${col}" stroke-width="12"/>`);
		}
		for (const a of [0, 90, 180, 270]) {
			const sn = Math.sin((a * Math.PI) / 180);
			const cs = Math.cos((a * Math.PI) / 180);
			parts.push(`<path d="M${(C + (r - 8) * sn).toFixed(1)} ${(cy - (r - 8) * cs).toFixed(1)}L${(C + (r - 4) * sn).toFixed(1)} ${(cy - (r - 4) * cs).toFixed(1)}" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="1.5"/>`);
		}
	} else {
		let a = 0;
		for (const [m, col] of [[night, "#6C7BFF"], [day, "#B39DFF"], [calm, "#4FC3C9"], [active, "#FFB13B"]] as const) {
			const sweep = Math.min(360 - a, (m / 1440) * 360);
			if (sweep > 2) parts.push(`<path d="${arc(C, cy, r, a + 1, a + sweep - 1)}" fill="none" stroke="${col}" stroke-width="12"/>`);
			a += Math.max(0, sweep);
		}
	}
	parts.push(`<circle cx="${C - 3}" cy="${cy - 14}" r="10" fill="#FFE9A8"/><circle cx="${C + 3}" cy="${cy - 17}" r="9" fill="#141C44"/>`);
	const total = Math.round(night + day);
	parts.push(t(C, cy + 15, 26, 700, "#FFFFFF", `${Math.floor(total / 60)}h${String(total % 60).padStart(2, "0")}`));
	parts.push(t(C, cy + 30, 12, 600, "#C9D1FF", "asleep"));
	parts.push(dots(i, n));
	return parts.join("");
}

function heartPage(name: string, h: Health, i: number, n: number): string {
	const g = grade("heart", h.heart);
	if (g.grade === "none") return noDataPage(name, "Resting heart rate", i, n, h.heart);
	const hot = g.grade === "bad";
	const col = hot ? "#FF4D5E" : g.grade === "watch" ? "#F2B21B" : "#FF6B81";
	const parts = [`<rect width="${S}" height="${S}" fill="${hot ? "#3A0B10" : "#101418"}"/>`, header(name), yesterdayNote(h.heart)];
	const y0 = 100;
	const beat = (x: number) => `L${x} ${y0}L${x + 4} ${y0 - 4}L${x + 8} ${y0}L${x + 11} ${y0}L${x + 14} ${y0 + 6}L${x + 18} ${y0 - (hot ? 22 : 16)}L${x + 22} ${y0 + 8}L${x + 26} ${y0}L${x + 32} ${y0}L${x + 37} ${y0 - 5}L${x + 42} ${y0}`;
	const d = `M0 ${y0}${beat(8)}${beat(hot ? 52 : 60)}${hot ? beat(96) : ""}L${S} ${y0}`;
	parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-opacity="0.25" stroke-width="6" stroke-linejoin="round"/>`);
	parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>`);
	if (h.heart.value !== undefined) {
		parts.push(`<path d="${heartPath(36, 52, 16)}" fill="${col}"/>`);
		parts.push(t(64, 64, 34, 700, "#FFFFFF", String(Math.round(h.heart.value)), "start"));
		parts.push(t(66, 78, 10, 600, "#C9AEB2", "bpm resting", "start"));
	} else {
		parts.push(`<path d="${heartPath(C, 56, 22)}" fill="${col}"/>`);
	}
	const fit = fitLines(g.word, S - 12, 21, 12, 1);
	parts.push(t(C, 134, fit.size, 700, hot ? "#FFD0D5" : "#FFFFFF", fit.lines[0] ?? "", "middle", hot ? 'letter-spacing="1"' : ""));
	parts.push(dots(i, n));
	return parts.join("");
}

function breathingPage(name: string, h: Health, i: number, n: number): string {
	const g = grade("breathing", h.breathing);
	if (g.grade === "none") return noDataPage(name, "Resting breathing", i, n, h.breathing);
	const hot = g.grade === "bad";
	const col = hot ? "#FF9F43" : g.grade === "watch" ? "#F2B21B" : "#45D0E8";
	const parts = [`<rect width="${S}" height="${S}" fill="${hot ? "#2E1A05" : "#0C1A20"}"/>`, header(name), yesterdayNote(h.breathing)];
	const cy = 66;
	const rings = hot ? [20, 26, 32, 38] : [22, 31, 40];
	rings.forEach((r, k) => parts.push(`<circle cx="${C}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-opacity="${(0.9 - k * (hot ? 0.2 : 0.3)).toFixed(2)}" stroke-width="${hot ? 2 : 3}"/>`));
	parts.push(`<circle cx="${C}" cy="${cy}" r="16" fill="${col}"/>`);
	if (h.breathing.value !== undefined) {
		parts.push(t(C, cy + 3, 15, 800, "#0C1A20", String(Math.round(h.breathing.value))));
		parts.push(t(C, cy + 11, 6, 700, "#0C1A20", "/MIN"));
	}
	const fit = fitLines(g.word, S - 12, 21, 12, 1);
	parts.push(t(C, 134, fit.size, 700, "#FFFFFF", fit.lines[0] ?? ""));
	parts.push(dots(i, n));
	return parts.join("");
}

function scratchPage(name: string, h: Health, i: number, n: number): string {
	const g = grade("scratch", h.scratch);
	if (g.grade === "none") return noDataPage(name, "Scratching", i, n, h.scratch);
	const level = g.grade === "good" ? 0 : g.grade === "watch" ? 1 : 2;
	const parts = [`<rect width="${S}" height="${S}" fill="#14110E"/>`, header(name), yesterdayNote(h.scratch)];
	for (let k = 0; k < 3; k++) {
		const x = 42 + k * 22;
		const lit = k <= level;
		parts.push(`<path d="M${x} 38Q${x + 14} 60 ${x + 10} 94" fill="none" stroke="${lit ? GRADE_COLOUR[g.grade] : "#FFFFFF"}" stroke-opacity="${lit ? 1 : 0.12}" stroke-width="${lit ? 7 : 6}" stroke-linecap="round"/>`);
	}
	const fit = fitLines(g.word, S - 12, 21, 12, 1);
	parts.push(t(C, 134, fit.size, 700, "#FFFFFF", fit.lines[0] ?? ""));
	parts.push(dots(i, n));
	return parts.join("");
}

function barkPage(name: string, h: Health, i: number, n: number): string {
	const g = grade("bark", h.bark);
	if (g.grade === "none") return noDataPage(name, "Barking", i, n, h.bark);
	const hot = g.grade === "bad";
	const col = hot ? "#FF7A2F" : g.grade === "watch" ? "#F2B21B" : "#B98CFF";
	const parts = [`<rect width="${S}" height="${S}" fill="${hot ? "#2A1206" : "#16101F"}"/>`, header(name), yesterdayNote(h.bark)];
	parts.push(`<path d="M30 34h84a10 10 0 0 1 10 10v40a10 10 0 0 1-10 10H62l-16 14v-14H30a10 10 0 0 1-10-10V44a10 10 0 0 1 10-10z" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="2"/>`);
	const bars = hot ? [10, 22, 34, 40, 30, 38, 24, 14] : g.grade === "watch" ? [8, 16, 24, 18, 12, 20, 10, 6] : [6, 12, 18, 10, 6, 4, 3, 2];
	bars.forEach((bh, k) => parts.push(`<rect x="${36 + k * 10}" y="${64 - bh / 2}" width="6" height="${bh}" rx="3" fill="${col}"/>`));
	const fit = fitLines(g.word, S - 12, 21, 12, 1);
	parts.push(t(C, 134, fit.size, 700, "#FFFFFF", fit.lines[0] ?? ""));
	parts.push(dots(i, n));
	return parts.join("");
}

/** Small icons for the overview lights, drawn as paths so no special font is needed. */
function miniIcon(kind: "heart" | "breathing" | "scratch" | "bark", x: number, y: number, fill: string): string {
	switch (kind) {
		case "heart":
			return `<path d="${heartPath(x, y, 6)}" fill="${fill}"/>`;
		case "breathing":
			return [-4, 0, 4].map((dy) => `<path d="M${x - 6} ${y + dy}q3 -3 6 0t6 0" fill="none" stroke="${fill}" stroke-width="1.8" stroke-linecap="round"/>`).join("");
		case "scratch":
			return [-4, 0, 4].map((dx) => `<path d="M${x + dx - 1} ${y - 6}q3 5 2 12" fill="none" stroke="${fill}" stroke-width="2" stroke-linecap="round"/>`).join("");
		case "bark":
			return `<path d="M${x - 7} ${y - 5}h14v8h-7l-4 4v-4h-3z" fill="${fill}"/>`;
	}
}

function overviewPage(name: string, h: Health, i: number, n: number): string {
	const parts = [`<rect width="${S}" height="${S}" fill="#101418"/>`, header(name)];
	const cy = 62;
	parts.push(`<circle cx="${C}" cy="${cy}" r="30" fill="none" stroke="#FFFFFF" stroke-opacity="0.09" stroke-width="9"/>`);
	if (h.activity) {
		const f = h.activity.goal > 0 ? h.activity.minutes / h.activity.goal : 0;
		if (f > 0.005) parts.push(`<path d="${arc(C, cy, 30, 0, Math.min(f, 0.9999) * 360)}" fill="none" stroke="${progressColour(f)}" stroke-width="9" stroke-linecap="round"/>`);
		parts.push(t(C, cy + 7, 19, 700, "#FFFFFF", String(Math.round(h.activity.minutes))));
	} else parts.push(t(C, cy + 6, 16, 700, "#8A9097", "–"));
	(["heart", "breathing", "scratch", "bark"] as const).forEach((k, idx) => {
		const g = grade(k, h[k]);
		const x = 30 + idx * 28;
		parts.push(`<circle cx="${x}" cy="112" r="11" fill="${GRADE_COLOUR[g.grade]}"/>`);
		parts.push(miniIcon(k, x, 112, "#101418"));
	});
	parts.push(dots(i, n));
	return parts.join("");
}

const PAGE_FN: Record<Page, (name: string, h: Health, i: number, n: number) => string> = {
	overview: overviewPage,
	activity: activityPage,
	sleep: sleepPage,
	heart: heartPage,
	breathing: breathingPage,
	scratch: scratchPage,
	bark: barkPage,
};

const PAGE_TITLE: Record<Page, string> = {
	overview: "Health",
	activity: "Activity",
	sleep: "Sleep",
	heart: "Heart",
	breathing: "Breathing",
	scratch: "Scratching",
	bark: "Barking",
};

function statusKey(name: string, line1: string, line2: string, colour = "#C9CED4"): string {
	const parts = [`<rect width="${S}" height="${S}" fill="#1D1F22"/>`, header(name)];
	const fit = fitLines(line1, S - 20, 16, 10, 3);
	fit.lines.forEach((l, k) => parts.push(t(C, 62 + k * fit.size * 1.2, fit.size, 700, colour, l)));
	if (line2) parts.push(t(C, 126, 14, 700, "#FF6B6B", line2, "middle", 'letter-spacing="2"'));
	return parts.join("");
}

/** The dot in the corner while a key is refreshing. */
export const UPDATING = `<circle cx="${S - 9}" cy="9" r="4" fill="#FFFFFF" fill-opacity="0.5"/>`;

/** Health key: one page. */
export function healthKeyBody(state: HealthState, pages: readonly Page[], index: number): string {
	if (state.kind === "loading") return statusKey(state.name, "Checking health…", "");
	if (state.kind === "error") return statusKey(state.name, state.message, "ERR", "#A9B0B7");
	const i = ((index % pages.length) + pages.length) % pages.length;
	let body = PAGE_FN[pages[i]!](state.name, state.health, i, pages.length);
	if (state.updating) body += UPDATING;
	return body;
}

export function healthPageTitle(pages: readonly Page[], index: number): string {
	return PAGE_TITLE[pages[((index % pages.length) + pages.length) % pages.length]!];
}

// --- Battery --------------------------------------------------------------------------------

export type BatteryState =
	| { kind: "loading"; name: string }
	| { kind: "error"; name: string; message: string }
	| { kind: "ok"; name: string; percent: number | undefined; charging: boolean; powerSaving: boolean; batteryState?: string; updating?: boolean };

/** Tractive's battery rating in a word, leaving out the unremarkable "REGULAR". */
export function batteryWord(s: string | undefined): string | undefined {
	const u = s?.toUpperCase();
	if (!u || u === "REGULAR" || u === "NORMAL") return undefined;
	return u.toLowerCase().replace(/_/g, " ");
}

/** The line under the percentage: charging, Tractive's rating, power saving. */
export function batteryLine(st: { percent?: number; charging: boolean; powerSaving: boolean; batteryState?: string }): string {
	const low = st.percent !== undefined && st.percent <= BATTERY_LOW;
	const word = batteryWord(st.batteryState);
	const bits = [st.charging ? "charging" : undefined, word ?? (low && !st.charging ? "charge soon" : undefined), !st.charging && st.powerSaving ? "power saving" : undefined];
	return bits.filter(Boolean).join(" · ");
}

/** At or below this the key turns red. */
export const BATTERY_LOW = 20;

export function batteryKeyBody(state: BatteryState): string {
	const title = `${state.name}'s tracker`;
	if (state.kind === "loading") return statusKey(title, "Checking battery…", "");
	if (state.kind === "error") return statusKey(title, state.message, "ERR", "#A9B0B7");
	const pct = state.percent;
	const low = pct !== undefined && pct <= BATTERY_LOW;
	const col = state.charging ? "#45D0E8" : pct === undefined ? "#5A6068" : low ? "#FF4D5E" : pct <= 40 ? "#F2B21B" : "#3FBF6A";
	const parts = [`<rect width="${S}" height="${S}" fill="${low && !state.charging ? "#3A0B10" : "#101418"}"/>`, header(title)];
	parts.push(`<rect x="28" y="40" width="80" height="44" rx="8" fill="none" stroke="#FFFFFF" stroke-opacity="0.85" stroke-width="3"/>`);
	parts.push(`<rect x="110" y="54" width="7" height="16" rx="2" fill="#FFFFFF" fill-opacity="0.85"/>`);
	if (pct !== undefined && pct > 0) parts.push(`<rect x="33" y="45" width="${((70 * Math.min(100, pct)) / 100).toFixed(1)}" height="34" rx="4" fill="${col}"/>`);
	if (state.charging) parts.push(`<path d="M72 44l-14 22h10l-4 16 16-24H70z" fill="#FFFFFF" stroke="#101418" stroke-width="1.5"/>`);
	parts.push(t(C, 112, 22, 700, "#FFFFFF", pct === undefined ? "–" : `${Math.round(pct)}%`));
	const line = fitLines(batteryLine(state), S - 12, 11, 8, 1);
	parts.push(t(C, 131, line.size, 600, "#AEB8C2", line.lines[0] ?? ""));
	if (state.updating) parts.push(`<circle cx="${S - 9}" cy="9" r="4" fill="#FFFFFF" fill-opacity="0.5"/>`);
	return parts.join("");
}

// --- Find -----------------------------------------------------------------------------------

export type FindState = { name: string; light: boolean; beep: boolean; busy?: boolean; error?: string };

export function findKeyBody(s: FindState): string {
	const on = s.light || s.beep;
	const parts = [`<rect width="${S}" height="${S}" fill="${s.beep ? "#2B1600" : on ? "#2B2600" : "#101418"}"/>`];
	const title = `Find ${s.name}`;
	const size = Math.min(12, (S - 16) / (widthEm(title.toUpperCase()) + title.length * 0.17));
	parts.push(t(C, 17, Number(size.toFixed(1)), 700, "#FFFFFF", title.toUpperCase(), "middle", 'letter-spacing="2" fill-opacity="0.75"'));
	const cy = 64;
	const glow = s.beep ? "#FFA43B" : "#FFE14D";
	if (on) for (const [r, o] of [[44, 0.15], [34, 0.3], [25, 0.5]] as const) parts.push(`<circle cx="${C}" cy="${cy}" r="${r}" fill="${glow}" fill-opacity="${o}"/>`);
	parts.push(`<circle cx="${C}" cy="${cy}" r="16" fill="${on ? glow : "#3A3F45"}" stroke="#FFFFFF" stroke-opacity="0.6" stroke-width="2"/>`);
	if (s.beep) {
		// Sound waves either side.
		for (const [a0, a1] of [[55, 125], [235, 305]] as const) for (const r of [24, 32]) parts.push(`<path d="${arc(C, cy, r, a0, a1)}" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round"/>`);
	}
	const line = s.error ? s.error : s.beep ? "Beeping · press: stop" : s.light ? "Light on · press: off" : "Press: light";
	const fit = fitLines(line, S - 16, 13, 9, 2);
	fit.lines.forEach((l, k) => parts.push(t(C, (fit.lines.length > 1 ? 116 : 122) + k * fit.size * 1.15, fit.size, 700, s.error ? "#FF9C9C" : "#FFFFFF", l)));
	if (!s.light && !s.beep && !s.error) parts.push(t(C, 136, 9, 600, "#8A9097", "hold: beep"));
	if (s.busy) parts.push(`<circle cx="${S - 9}" cy="9" r="4" fill="#FFFFFF" fill-opacity="0.5"/>`);
	return parts.join("");
}

// --- No login ------------------------------------------------------------------------------

/** A key glyph: ring and bit, centred on (cx, cy). */
function keyGlyph(cx: number, cy: number, colour: string): string {
	return [
		`<circle cx="${cx - 14}" cy="${cy}" r="11" fill="none" stroke="${colour}" stroke-width="6"/>`,
		`<path d="M${cx - 3} ${cy}H${cx + 24}M${cx + 14} ${cy}v9M${cx + 22} ${cy}v7" fill="none" stroke="${colour}" stroke-width="6" stroke-linecap="round"/>`,
	].join("");
}

/** Shown on every key while there's no Tractive login, or Tractive refuses it. */
export function loginKeyBody(problem: "missing" | "refused"): string {
	const refused = problem === "refused";
	const colour = refused ? "#FF6B6B" : "#F5B942";
	const parts = [`<rect width="${S}" height="${S}" fill="#1D1F22"/>`, keyGlyph(C, 34, colour)];
	const lines = refused ? ["Tractive", "login refused"] : ["Add Tractive", "login"];
	lines.forEach((l, i) => parts.push(t(C, 78 + i * 20, 18, 700, "#FFFFFF", l)));
	const hint = refused ? ["Check email and", "password"] : ["in a Location", "key's settings"];
	hint.forEach((l, i) => parts.push(t(C, 118 + i * 14, 12, 600, "#AEB8C2", l)));
	return parts.join("");
}

export function loginDialDetail(problem: "missing" | "refused"): string {
	return problem === "refused" ? "Refused. Check the email and password" : "Add it in a Location key's settings";
}

// --- Wrapping -------------------------------------------------------------------------------

export function keySvg(body: string): string {
	return svg(body);
}

/** Dial strip: the key art scaled into the left 100 × 100, a title and a line of text on the right. */
export function dialSvg(body: string, title: string, detail: string): string {
	const k = 100 / S;
	const parts = [`<rect width="200" height="100" fill="#101418"/>`, `<g transform="scale(${k.toFixed(4)})">${body}</g>`];
	const tf = fitLines(title, 92, 16, 10, 1);
	parts.push(t(104, 30, tf.size, 700, "#FFFFFF", tf.lines[0] ?? "", "start"));
	const df = fitLines(detail, 92, 12, 9, 3);
	df.lines.forEach((l, i) => parts.push(t(104, 52 + i * df.size * 1.2, df.size, 600, "#AEB8C2", l, "start")));
	return svg(parts.join(""), 200, 100);
}

// --- From Tractive's reply ------------------------------------------------------------------

const VALUE_KEYS = ["value", "bpm", "average", "avg", "median", "rate", "beatsPerMinute", "breathsPerMinute"];

function metric(raw: unknown): Metric {
	if (!raw || typeof raw !== "object") return {};
	const o = raw as Record<string, unknown>;
	const status = typeof o.status === "string" ? o.status : undefined;
	let value: number | undefined;
	for (const k of VALUE_KEYS) if (typeof o[k] === "number" && Number.isFinite(o[k])) { value = o[k] as number; break; }
	return { status, value, yesterday: typeof o.dayOffset === "number" && o.dayOffset < 0 };
}

/** Converts Tractive's health overview into what the keys draw. Missing parts stay undefined. */
export function toHealth(data: Record<string, unknown>): Health {
	const a = (data.activity ?? {}) as Record<string, unknown>;
	const sl = (data.sleep ?? {}) as Record<string, unknown>;
	const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	const minutes = num(a.minutesActive);
	const goal = num(a.minutesGoal);
	const night = num(sl.minutesNightSleep);
	const day = num(sl.minutesDaySleep);
	const calm = num(sl.minutesCalm);
	const tl = (data.stateTimeline as { segments?: unknown } | null | undefined)?.segments;
	const timeline = Array.isArray(tl)
		? tl
				.map((x) => x as Record<string, unknown>)
				.filter((x) => typeof x.startOffsetSeconds === "number" && typeof x.durationSeconds === "number" && typeof x.state === "string")
				.map((x) => ({ start: x.startOffsetSeconds as number, duration: x.durationSeconds as number, state: x.state as string }))
		: undefined;
	const synced = typeof data.activityDataSyncedAt === "string" ? Date.parse(data.activityDataSyncedAt) / 1000 : NaN;
	return {
		timeline: timeline?.length ? timeline : undefined,
		syncedAt: Number.isFinite(synced) ? synced : undefined,
		activity: minutes !== undefined && goal !== undefined ? { minutes, goal } : undefined,
		sleep: night !== undefined || day !== undefined ? { night: night ?? 0, day: day ?? 0, calm: calm ?? 0 } : undefined,
		heart: metric(data.restingHeartRate),
		breathing: metric(data.restingRespiratoryRate),
		scratch: metric(data.scratch),
		bark: metric(data.bark),
	};
}

// --- Live mode ------------------------------------------------------------------------------

export type LiveKeyState = { name: string; active: boolean | undefined; pending?: boolean; secondsLeft?: number; busy?: boolean; error?: string };

/** Broadcast symbol: a dot with arcs either side; bright and red when live. */
export function liveKeyBody(s: LiveKeyState): string {
	const on = s.active === true && !s.pending;
	const parts = [`<rect width="${S}" height="${S}" fill="${on ? "#7A0E14" : s.pending ? "#33240C" : "#101418"}"/>`];
	const title = `${s.name} live`;
	const size = Math.min(12, (S - 16) / (widthEm(title.toUpperCase()) + title.length * 0.17));
	parts.push(t(C, 17, Number(size.toFixed(1)), 700, "#FFFFFF", title.toUpperCase(), "middle", 'letter-spacing="2" fill-opacity="0.75"'));
	const cy = 60;
	const col = on ? "#FF4D4D" : s.pending ? "#FFB13B" : s.active === undefined ? "#6A7178" : "#8A939B";
	if (on) parts.push(`<circle cx="${C}" cy="${cy}" r="30" fill="#FF4D4D" fill-opacity="0.18"/>`);
	parts.push(`<circle cx="${C}" cy="${cy}" r="9" fill="${on ? "#FFFFFF" : col}"/>`);
	for (const [a0, a1] of [[50, 130], [230, 310]] as const)
		for (const [r, o] of [[19, 1], [30, 0.7], [41, 0.4]] as const) parts.push(`<path d="${arc(C, cy, r, a0, a1)}" fill="none" stroke="${on ? "#FFFFFF" : col}" stroke-opacity="${on ? o : o * 0.8}" stroke-width="4" stroke-linecap="round"/>`);
	let big: string;
	let small: string;
	if (s.error) [big, small] = ["Error", s.error];
	else if (s.pending) [big, small] = [s.active ? "Starting…" : "Stopping…", "waiting for the tracker"];
	else if (on) [big, small] = ["LIVE", s.secondsLeft !== undefined ? `${Math.floor(s.secondsLeft / 60)}:${String(Math.floor(s.secondsLeft % 60)).padStart(2, "0")} left · press: stop` : "press: stop"];
	else if (s.active === false) [big, small] = ["Live off", "press: start"];
	else [big, small] = ["Live ?", "press: start"];
	const bf = fitLines(big, S - 16, 26, 14, 1);
	parts.push(t(C, 118, bf.size, 800, s.error ? "#FF9C9C" : "#FFFFFF", bf.lines[0] ?? "", "middle", on ? 'letter-spacing="3"' : ""));
	const sf = fitLines(small, S - 12, 11, 8, 1);
	parts.push(t(C, 135, sf.size, 600, on ? "#FFD6D6" : "#8A9097", sf.lines[0] ?? ""));
	if (s.busy) parts.push(`<circle cx="${S - 9}" cy="9" r="4" fill="#FFFFFF" fill-opacity="0.5"/>`);
	return parts.join("");
}

// --- Tracker info ----------------------------------------------------------------------------

export type InfoState =
	| { kind: "loading"; name: string }
	| { kind: "error"; name: string; message: string }
	| { kind: "ok"; name: string; model?: string; edition?: string; firmware?: string; reportTime?: number; updating?: boolean };

/** "012.222-TRV6-011-93df3c" → version "012.222", build "TRV6-011-93df3c". */
export function splitFirmware(fw: string | undefined): { version: string; build: string } {
	if (!fw) return { version: "–", build: "" };
	const i = fw.indexOf("-");
	return i < 0 ? { version: fw, build: "" } : { version: fw.slice(0, i), build: fw.slice(i + 1) };
}

/** "BROWN-LINES" → "Brown lines". */
export function editionName(e: string | undefined): string | undefined {
	if (!e) return undefined;
	const w = e.toLowerCase().replace(/[-_]/g, " ");
	return w.charAt(0).toUpperCase() + w.slice(1);
}

export function infoKeyBody(state: InfoState): string {
	const title = `${state.name}'s tracker`;
	if (state.kind === "loading") return statusKey(title, "Checking tracker…", "");
	if (state.kind === "error") return statusKey(title, state.message, "ERR", "#A9B0B7");
	const parts = [`<rect width="${S}" height="${S}" fill="#101418"/>`, header(title)];
	// Chip outline as a motif behind the firmware version.
	parts.push(`<rect x="34" y="30" width="76" height="52" rx="6" fill="#1B2530" stroke="#45D0E8" stroke-opacity="0.6" stroke-width="2"/>`);
	for (const x of [44, 56, 68, 80, 92]) parts.push(`<path d="M${x + 4} 26v4M${x + 4} 82v4" stroke="#45D0E8" stroke-opacity="0.6" stroke-width="2"/>`);
	const fw = splitFirmware(state.firmware);
	const vf = fitLines(fw.version, 70, 22, 12, 1);
	parts.push(t(C, 60, vf.size, 800, "#FFFFFF", vf.lines[0] ?? ""));
	parts.push(t(C, 75, 9, 600, "#8FDDEB", "FIRMWARE", "middle", 'letter-spacing="1.5"'));
	if (fw.build) {
		const bf = fitLines(fw.build, S - 16, 10, 7, 1);
		parts.push(t(C, 98, bf.size, 600, "#8A9097", bf.lines[0] ?? ""));
	}
	const model = [state.model, editionName(state.edition)].filter(Boolean).join(" · ") || "Unknown model";
	const mf = fitLines(model, S - 12, 13, 8, 1);
	parts.push(t(C, 117, mf.size, 700, "#D5DAE0", mf.lines[0] ?? ""));
	if (state.reportTime) parts.push(t(C, 134, 10, 600, "#8A9097", `last report ${formatClock(state.reportTime)}`));
	if (state.updating) parts.push(`<circle cx="${S - 9}" cy="9" r="4" fill="#FFFFFF" fill-opacity="0.5"/>`);
	return parts.join("");
}
