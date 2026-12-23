/**
 * Draws the key (144 × 144) and the dial touch strip (200 × 100) as SVG. Pure: no Stream Deck
 * APIs, so it can be previewed and tested.
 *
 * Stream Deck's SVG renderer is close to SVG Tiny, so this avoids clip paths, masks and filters:
 * the round photo is a square image with a background-coloured frame drawn over its corners.
 */
import { AT_HOME, type Level, type Placement, type Property, type Pt, formatMetres } from "./geo";

export const KEY = { w: 144, h: 144 } as const;
export const DIAL = { w: 200, h: 100 } as const;

export const FONT = "'Segoe UI', 'Segoe UI Variable', Arial, sans-serif";

export type View = "text" | "map";

export type PetState =
	| { kind: "loading"; name: string; photo?: string }
	| { kind: "error"; name: string; message: string; photo?: string; last?: Reading }
	| ({ kind: "ok" } & Reading);

export type Reading = {
	name: string;
	photo?: string;
	placement: Placement;
	/** Metres covered since local midnight; undefined until the first history fetch. */
	todayM?: number;
	/** Unix seconds of the latest fix. */
	fixTime: number;
	/** Minutes since the fix, worked out at draw time. */
	ageMin: number;
	/** Today's trail in grid metres, oldest first, for the map. */
	trail?: Pt[];
	/** Today's outdoor fixes, each weighted by the seconds until the next one, for the heatmap. */
	heat?: { xy: Pt; w: number }[];
	/** Unix seconds since when the tracker has been off the pet, if it is. */
	trackerOffSince?: number;
	/** Unix seconds of today's latest fix where the pet was neither amber nor red. */
	lastOk?: number;
	updating?: boolean;
};

/** A fix older than this (and not from the house Wi-Fi, which reports rarely) is shown as stale. */
export const STALE_MIN = 30;

const THEME: Record<Level | "stale" | "neutral" | "tracker", { bg: string; fg: string; sub: string; accent: string }> = {
	ok: { bg: "#16211B", fg: "#FFFFFF", sub: "#B9CBBF", accent: "#3FBF6A" },
	warn: { bg: "#E39A0B", fg: "#1A1200", sub: "#3D2A00", accent: "#1A1200" },
	alert: { bg: "#C8161D", fg: "#FFFFFF", sub: "#FFE2E2", accent: "#FFFFFF" },
	stale: { bg: "#2B2B2B", fg: "#D8D8D8", sub: "#A0A0A0", accent: "#8A8A8A" },
	neutral: { bg: "#1D1F22", fg: "#FFFFFF", sub: "#A9B0B7", accent: "#8A939B" },
	tracker: { bg: "#5A2D91", fg: "#FFFFFF", sub: "#E3D2FF", accent: "#D9C2FF" },
};

/** The tracker-off colour, also used for the pet's dot on the map. */
export const TRACKER_OFF = "#B98CFF";

/** The placement as shown: with the tracker off, the detail line says so. */
function shown(r: Reading): Placement {
	if (!r.trackerOffSince || r.placement.level === "alert") return r.placement;
	return { ...r.placement, detail: `Tracker off ${formatClock(r.trackerOffSince)}` };
}

/** Small "tracker off" badge: a tracker ring with a line through it, centred on (cx, cy). */
function trackerBadge(cx: number, cy: number, r: number, fg: string, bg: string): string {
	return (
		`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${bg}"/>` +
		`<ellipse cx="${cx}" cy="${cy}" rx="${r1(r * 0.62)}" ry="${r1(r * 0.42)}" fill="none" stroke="${fg}" stroke-width="${r1(r * 0.2)}"/>` +
		`<circle cx="${cx}" cy="${r1(cy + r * 0.42)}" r="${r1(r * 0.16)}" fill="${fg}"/>` +
		`<line x1="${r1(cx - r * 0.7)}" y1="${r1(cy + r * 0.7)}" x2="${r1(cx + r * 0.7)}" y2="${r1(cy - r * 0.7)}" stroke="${bg}" stroke-width="${r1(r * 0.42)}"/>` +
		`<line x1="${r1(cx - r * 0.7)}" y1="${r1(cy + r * 0.7)}" x2="${r1(cx + r * 0.7)}" y2="${r1(cy - r * 0.7)}" stroke="${fg}" stroke-width="${r1(r * 0.16)}" stroke-linecap="round"/>`
	);
}

const AREA_FILL: Record<string, string> = {
	Lawn: "#3E7A3A",
	Grounds: "#4A6E43",
	Garden: "#5B8A3C",
	Woodland: "#24502C",
	Field: "#6E7F3A",
	Building: "#7B7B7B",
	Drive: "#8C7B62",
	Leisure: "#3F6F8A",
	Enclosure: "#9A3A2E",
	Danger: "#B3261E",
	Zone: "#3F6F8A",
};

function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Rough advance widths for Segoe UI Semibold in ems; errs on the wide side. */
export function widthEm(s: string): number {
	let w = 0;
	for (const ch of s) {
		if (ch === " ") w += 0.27;
		else if ("ilI.,:;'|!()".includes(ch)) w += 0.3;
		else if ("mwMW".includes(ch)) w += 0.86;
		else if (ch >= "A" && ch <= "Z") w += 0.66;
		else if (ch >= "0" && ch <= "9") w += 0.56;
		else w += 0.55;
	}
	return w;
}

/** Wraps text into at most maxLines lines at the largest size (≤ max, ≥ min) that fits. */
export function fitLines(s: string, width: number, max: number, min: number, maxLines: number): { lines: string[]; size: number } {
	const words = s.split(/\s+/).filter(Boolean);
	for (let size = max; size >= min; size -= 0.5) {
		const lines: string[] = [];
		let cur = "";
		let ok = true;
		for (const w of words) {
			const next = cur ? `${cur} ${w}` : w;
			if (widthEm(next) * size <= width) cur = next;
			else {
				if (cur) lines.push(cur);
				cur = w;
				if (widthEm(w) * size > width) ok = false;
			}
		}
		if (cur) lines.push(cur);
		if (ok && lines.length <= maxLines) return { lines, size };
	}
	// Last resort: smallest size, extra words cut with an ellipsis.
	const size = min;
	const lines: string[] = [];
	let cur = "";
	for (const w of words) {
		const next = cur ? `${cur} ${w}` : w;
		if (widthEm(next) * size <= width) cur = next;
		else {
			lines.push(cur || w);
			cur = cur ? w : "";
		}
	}
	if (cur) lines.push(cur);
	const out = lines.slice(0, maxLines);
	if (lines.length > maxLines) out[maxLines - 1] = `${out[maxLines - 1]}…`;
	return { lines: out, size };
}

function text(x: number, y: number, size: number, weight: number, fill: string, s: string, anchor = "start", extra = ""): string {
	return `<text x="${r1(x)}" y="${r1(y)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" ${extra}>${esc(s)}</text>`;
}

function r1(n: number): number {
	return Math.round(n * 10) / 10;
}

export function formatClock(unixSec: number, timeZone = "Europe/London"): string {
	return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(new Date(unixSec * 1000));
}

export function formatAge(min: number): string {
	if (min < 1) return "now";
	if (min < 60) return `${Math.floor(min)} min`;
	if (min < 48 * 60) return `${Math.floor(min / 60)} h`;
	return `${Math.floor(min / 1440)} d`;
}

function themeFor(r: Reading): (typeof THEME)["ok"] {
	const stale = r.ageMin > STALE_MIN && r.placement.label !== AT_HOME;
	if (r.placement.level === "alert") return THEME.alert;
	if (r.trackerOffSince) return THEME.tracker;
	if (stale) return THEME.stale;
	return THEME[r.placement.level];
}

/** Round photo: square image, then a frame in the background colour with a round hole. */
function avatar(cx: number, cy: number, r: number, photo: string, bg: string, ring: string): string {
	const x = cx - r;
	const y = cy - r;
	const d = r * 2;
	const pad = 1;
	const frame =
		`M${r1(x - pad)} ${r1(y - pad)}h${d + 2 * pad}v${d + 2 * pad}h${-(d + 2 * pad)}z` +
		`M${r1(cx - r)} ${r1(cy)}a${r} ${r} 0 1 0 ${d} 0a${r} ${r} 0 1 0 ${-d} 0z`;
	return (
		`<image x="${r1(x)}" y="${r1(y)}" width="${d}" height="${d}" preserveAspectRatio="xMidYMid slice" href="${photo}" xlink:href="${photo}"/>` +
		`<path d="${frame}" fill="${bg}" fill-rule="evenodd"/>` +
		`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r}" fill="none" stroke="${ring}" stroke-width="2"/>`
	);
}

function wrapSvg(w: number, h: number, body: string): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}

function updatingDot(w: number, colour: string): string {
	return `<circle cx="${w - 9}" cy="9" r="4" fill="${colour}" fill-opacity="0.6"/>`;
}

/** Name row: photo (if any) and the pet's name, fitted to the width. */
function nameRow(name: string, photo: string | undefined, t: (typeof THEME)["ok"], x0: number, w: number, y: number, size: number): string {
	const parts: string[] = [];
	let tx = x0;
	if (photo) {
		const r = size * 0.72;
		parts.push(avatar(x0 + r, y - size * 0.35, r, photo, t.bg, t.accent));
		tx = x0 + r * 2 + 6;
	}
	const avail = x0 + w - tx;
	const fs = Math.min(size, r1(avail / widthEm(name)));
	parts.push(text(tx, y, fs, 700, t.fg, name));
	return parts.join("");
}

// ---------------------------------------------------------------------------------------------
// Text view
// ---------------------------------------------------------------------------------------------

function textKey(state: PetState): string {
	const { w, h } = KEY;
	const m = 10;
	const inner = w - 2 * m;

	if (state.kind !== "ok") {
		const t = THEME.neutral;
		const msg = state.kind === "loading" ? "Locating…" : state.last ? "No update" : state.message;
		const body: string[] = [`<rect width="${w}" height="${h}" fill="${t.bg}"/>`, nameRow(state.name, state.photo, t, m, inner, 36, 24)];
		const fit = fitLines(msg, inner, 18, 12, 3);
		fit.lines.forEach((l, i) => body.push(text(w / 2, 72 + i * fit.size * 1.15, fit.size, 600, t.sub, l, "middle")));
		if (state.kind === "error") {
			body.push(text(w / 2, 132, 15, 700, "#FF6B6B", "ERR", "middle", 'letter-spacing="2"'));
			if (state.last) body.push(text(w - m, 132, 13, 600, t.sub, formatClock(state.last.fixTime), "end"));
		}
		return wrapSvg(w, h, body.join(""));
	}

	const t = themeFor(state);
	const p = shown(state);
	const off = !!state.trackerOffSince;
	const body: string[] = [`<rect width="${w}" height="${h}" fill="${t.bg}"/>`];
	body.push(nameRow(state.name, state.photo, t, m, off ? inner - 26 : inner, 34, 24));
	if (off) body.push(trackerBadge(w - m - 11, 26, 12, t.bg, t.fg));

	// Location: the label on up to two lines, then the detail (if any) on one.
	const top = 46;
	const bottom = 112;
	const detailSize = p.detail ? fitLines(p.detail, inner, 15, 11, 1).size : 0;
	const labelMax = p.level === "alert" && p.label === "OUTSIDE" ? 26 : 20;
	const label = fitLines(p.label, inner, labelMax, 13, 2);
	const lh = label.size * 1.12;
	const block = label.lines.length * lh + (p.detail ? detailSize * 1.25 : 0);
	let y = top + (bottom - top - block) / 2 + label.size * 0.85;
	for (const l of label.lines) {
		body.push(text(w / 2, y, label.size, 700, t.fg, l, "middle"));
		y += lh;
	}
	if (p.detail) body.push(text(w / 2, y - lh + detailSize * 1.35, detailSize, 600, t.sub, fitLines(p.detail, inner, 15, 11, 1).lines[0]!, "middle"));

	// Bottom row: today's distance, and the time of the fix (or its age when stale).
	const dist = state.todayM === undefined ? "– km" : formatMetres(state.todayM);
	body.push(text(m, 134, 21, 700, t.fg, dist));
	const stale = state.ageMin > STALE_MIN && p.label !== AT_HOME;
	body.push(text(w - m, 134, 14, 600, t.sub, stale ? formatAge(state.ageMin) : formatClock(state.fixTime), "end"));
	if (state.updating) body.push(updatingDot(w, t.sub));
	return wrapSvg(w, h, body.join(""));
}

function textDial(state: PetState): string {
	const { w, h } = DIAL;
	const t = state.kind === "ok" ? themeFor(state) : THEME.neutral;
	const body: string[] = [`<rect width="${w}" height="${h}" fill="${t.bg}"/>`];
	const photo = state.photo;
	let x0 = 10;
	if (photo) {
		body.push(avatar(44, 50, 36, photo, t.bg, t.accent));
		x0 = 88;
	}
	const inner = w - x0 - 8;
	const name = state.name;
	body.push(text(x0, 26, Math.min(22, r1(inner / widthEm(name))), 700, t.fg, name));

	if (state.kind !== "ok") {
		const msg = state.kind === "loading" ? "Locating…" : state.last ? "No update" : state.message;
		const fit = fitLines(msg, inner, 15, 10, 2);
		fit.lines.forEach((l, i) => body.push(text(x0, 50 + i * fit.size * 1.15, fit.size, 600, t.sub, l)));
		if (state.kind === "error") body.push(text(x0, 92, 13, 700, "#FF6B6B", "ERR", "start", 'letter-spacing="2"'));
		return wrapSvg(w, h, body.join(""));
	}

	const p = shown(state);
	if (state.trackerOffSince) body.push(trackerBadge(w - 14, 16, 10, t.bg, t.fg));
	const label = fitLines(p.label, inner, p.detail ? 15 : 16, 10, 2);
	let y = label.lines.length > 1 && p.detail ? 44 : 47;
	for (const l of label.lines) {
		body.push(text(x0, y, label.size, 700, t.fg, l));
		y += label.size * 1.1;
	}
	if (p.detail) {
		const d = fitLines(p.detail, inner, 13, 10, 1);
		body.push(text(x0, y, d.size, 600, t.sub, d.lines[0]!));
	}
	const dist = state.todayM === undefined ? "– km" : formatMetres(state.todayM);
	body.push(text(x0, 92, 19, 700, t.fg, dist));
	const stale = state.ageMin > STALE_MIN && p.label !== AT_HOME;
	body.push(text(w - 8, 92, 12, 600, t.sub, stale ? formatAge(state.ageMin) : formatClock(state.fixTime), "end"));
	if (state.updating) body.push(updatingDot(w, t.sub));
	return wrapSvg(w, h, body.join(""));
}

// ---------------------------------------------------------------------------------------------
// Map view: the grounds, today's trail and a dot for the pet
// ---------------------------------------------------------------------------------------------

type Frame = { x: number; y: number; w: number; h: number };

function projector(prop: Property, f: Frame): (p: Pt) => [number, number] {
	const [minx, miny, maxx, maxy] = prop.bounds;
	const s = Math.min(f.w / (maxx - minx), f.h / (maxy - miny));
	const ox = f.x + (f.w - (maxx - minx) * s) / 2;
	const oy = f.y + (f.h - (maxy - miny) * s) / 2;
	return ([x, y]) => [ox + (x - minx) * s, oy + (maxy - y) * s];
}

/** The ground area the frame shows (wider than the bounds on one axis, as the map is centred). */
function viewBounds(prop: Property, f: Frame): [number, number, number, number] {
	const [minx, miny, maxx, maxy] = prop.bounds;
	const s = Math.min(f.w / (maxx - minx), f.h / (maxy - miny));
	const cx = (minx + maxx) / 2;
	const cy = (miny + maxy) / 2;
	return [cx - f.w / s / 2, cy - f.h / s / 2, cx + f.w / s / 2, cy + f.h / s / 2];
}

function pathOf(rings: Pt[][], pr: (p: Pt) => [number, number]): string {
	return rings
		.map((ring) =>
			ring
				.map((pt, i) => {
					const [x, y] = pr(pt);
					return `${i ? "L" : "M"}${r1(x)} ${r1(y)}`;
				})
				.join("") + "z",
		)
		.join("");
}

/** Clips a ring to a rectangle (Sutherland–Hodgman), since clip paths aren't available. */
export function clipRing(ring: Pt[], [minx, miny, maxx, maxy]: [number, number, number, number]): Pt[] {
	const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
		[(p) => p[0] >= minx, (a, b) => [minx, a[1] + ((b[1] - a[1]) * (minx - a[0])) / (b[0] - a[0])]],
		[(p) => p[0] <= maxx, (a, b) => [maxx, a[1] + ((b[1] - a[1]) * (maxx - a[0])) / (b[0] - a[0])]],
		[(p) => p[1] >= miny, (a, b) => [a[0] + ((b[0] - a[0]) * (miny - a[1])) / (b[1] - a[1]), miny]],
		[(p) => p[1] <= maxy, (a, b) => [a[0] + ((b[0] - a[0]) * (maxy - a[1])) / (b[1] - a[1]), maxy]],
	];
	let out = ring;
	for (const [inside, cut] of edges) {
		const input = out;
		out = [];
		for (let i = 0; i < input.length; i++) {
			const cur = input[i]!;
			const prev = input[(i + input.length - 1) % input.length]!;
			if (inside(cur)) {
				if (!inside(prev)) out.push(cut(prev, cur));
				out.push(cur);
			} else if (inside(prev)) out.push(cut(prev, cur));
		}
		if (!out.length) break;
	}
	return out;
}

/** An area's outline, cut to the map's bounds. */
function clipped(rings: Pt[][], bounds: [number, number, number, number]): Pt[][] {
	return rings.map((r) => clipRing(r, bounds)).filter((r) => r.length >= 3);
}

/** Heat colour ramp: blue → cyan → green → yellow → red. */
const RAMP: [number, [number, number, number]][] = [
	[0, [40, 90, 255]],
	[0.3, [0, 200, 230]],
	[0.5, [60, 220, 90]],
	[0.75, [255, 220, 40]],
	[1, [255, 50, 30]],
];

function rampColour(v: number): string {
	for (let i = 1; i < RAMP.length; i++) {
		const [b, cb] = RAMP[i]!;
		if (v <= b) {
			const [a, ca] = RAMP[i - 1]!;
			const t = (v - a) / (b - a || 1);
			return `#${ca.map((c, k) => Math.round(c + (cb[k]! - c) * t).toString(16).padStart(2, "0")).join("")}`;
		}
	}
	return "#ff321e";
}

/** Cell size of the heatmap grid, in px of the 144-px key. */
export const HEAT_CELL = 3;

/**
 * Time-weighted heatmap: each fix spreads its weight over nearby cells (a small Gaussian), so long
 * stays glow brightest. Cells are scaled to the hottest one.
 */
export function heatmap(heat: { xy: Pt; w: number }[], pr: (p: Pt) => [number, number], f: Frame): string {
	const cols = Math.ceil(f.w / HEAT_CELL);
	const rows = Math.ceil(f.h / HEAT_CELL);
	const grid = new Float64Array(cols * rows);
	const sigma = 1.6; // cells
	const reach = 4;
	for (const { xy, w } of heat) {
		const [px, py] = pr(xy);
		const cx = (px - f.x) / HEAT_CELL;
		const cy = (py - f.y) / HEAT_CELL;
		for (let j = Math.floor(cy - reach); j <= Math.ceil(cy + reach); j++) {
			if (j < 0 || j >= rows) continue;
			for (let i = Math.floor(cx - reach); i <= Math.ceil(cx + reach); i++) {
				if (i < 0 || i >= cols) continue;
				const d2 = (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2;
				grid[j * cols + i]! += w * Math.exp(-d2 / (2 * sigma * sigma));
			}
		}
	}
	let max = 0;
	for (const v of grid) max = Math.max(max, v);
	if (max <= 0) return "";
	const out: string[] = [];
	for (let j = 0; j < rows; j++)
		for (let i = 0; i < cols; i++) {
			// Square root, so short visits still show.
			const v = Math.sqrt(grid[j * cols + i]! / max);
			if (v < 0.08) continue;
			out.push(`<rect x="${r1(f.x + i * HEAT_CELL)}" y="${r1(f.y + j * HEAT_CELL)}" width="${HEAT_CELL}" height="${HEAT_CELL}" fill="${rampColour(v)}" fill-opacity="${(0.35 + 0.6 * v).toFixed(2)}"/>`);
		}
	return out.join("");
}

function mapBody(prop: Property, f: Frame, r: Reading | undefined, level: Level | undefined): string {
	const pr = projector(prop, f);
	const parts: string[] = [];
	for (const a of [...prop.areas].reverse()) {
		const fill = a.forbidden ? "#B3261E" : (AREA_FILL[a.kind ?? ""] ?? "#4A6E43");
		const dim = r?.heat?.length ? 0.45 : 1;
		const rings = clipped(a.draw, viewBounds(prop, f));
		if (rings.length) parts.push(`<path d="${pathOf(rings, pr)}" fill="${fill}" fill-opacity="${((a.forbidden ? (a.kind === "Danger" ? 0.4 : 0.85) : 0.55) * dim).toFixed(2)}" fill-rule="evenodd"/>`);
	}
	if (prop.boundaryDraw.length) parts.push(`<path d="${pathOf([prop.boundaryDraw], pr)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.85" stroke-width="1.2"/>`);
	if (r?.placement.area && !r.placement.area.forbidden && r.placement.label !== AT_HOME) {
		parts.push(`<path d="${pathOf(r.placement.area.draw, pr)}" fill="none" stroke="#FFE066" stroke-width="1.4" fill-rule="evenodd"/>`);
	}
	if (r?.heat?.length) parts.push(heatmap(r.heat, pr, f));
	else if (r?.trail && r.trail.length > 1) {
		const d = r.trail.map((pt, i) => `${i ? "L" : "M"}${pr(pt).map(r1).join(" ")}`).join("");
		parts.push(`<path d="${d}" fill="none" stroke="#9AD0FF" stroke-opacity="0.55" stroke-width="1" stroke-linejoin="round"/>`);
	}
	if (r) {
		let [x, y] = pr(r.placement.xy);
		const off = x < f.x || x > f.x + f.w || y < f.y || y > f.y + f.h;
		x = Math.max(f.x + 4, Math.min(f.x + f.w - 4, x));
		y = Math.max(f.y + 4, Math.min(f.y + f.h - 4, y));
		const colour = level === "alert" ? "#FF2D2D" : r.trackerOffSince ? TRACKER_OFF : level === "warn" ? "#FFB000" : "#FFFFFF";
		if (r.placement.label === AT_HOME) {
			parts.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="7" fill="${colour}" fill-opacity="0.25" stroke="${colour}" stroke-width="1"/>`);
		}
		parts.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="${off ? 5 : 4}" fill="${colour}" stroke="#000000" stroke-width="1.5"/>`);
	}
	return parts.join("");
}

function mapKey(state: PetState, prop: Property): string {
	const { w, h } = KEY;
	const m = 8;
	const reading = state.kind === "ok" ? state : state.kind === "error" ? state.last : undefined;
	const level = state.kind === "ok" ? state.placement.level : undefined;
	const t = state.kind === "ok" ? themeFor(state) : THEME.neutral;
	const body: string[] = [`<rect width="${w}" height="${h}" fill="${t.bg}"/>`];

	// Header: name left, today's distance right.
	const dist = reading?.todayM === undefined ? "" : formatMetres(reading.todayM);
	const distW = widthEm(dist) * 17;
	const nameSize = Math.min(19, r1((w - 2 * m - distW - 6) / widthEm(state.name)));
	body.push(text(m, 22, nameSize, 700, t.fg, state.name));
	if (dist) body.push(text(w - m, 22, 17, 700, t.fg, dist, "end"));

	body.push(`<rect x="3" y="29" width="${w - 6}" height="${h - 58}" rx="6" fill="#0B0F0C"/>`);
	body.push(mapBody(prop, { x: 5, y: 31, w: w - 10, h: h - 62 }, reading, level));

	// Footer: where, as one line.
	const p = state.kind === "ok" ? state.placement : undefined;
	const off = state.kind === "ok" && state.trackerOffSince && p?.level !== "alert" ? state.trackerOffSince : undefined;
	const where = off ? `Tracker off ${formatClock(off)}` : p ? (p.label === "OUTSIDE" && p.detail ? `OUTSIDE · ${p.detail}` : p.label) : state.kind === "loading" ? "Locating…" : "No update";
	const fit = fitLines(where, w - 2 * m, 15, 11, 1);
	body.push(text(w / 2, 134, fit.size, 600, state.kind === "ok" ? t.fg : t.sub, fit.lines[0] ?? "", "middle"));
	if (reading?.updating) body.push(updatingDot(w, t.sub));
	return wrapSvg(w, h, body.join(""));
}

function mapDial(state: PetState, prop: Property): string {
	const { w, h } = DIAL;
	const reading = state.kind === "ok" ? state : state.kind === "error" ? state.last : undefined;
	const level = state.kind === "ok" ? state.placement.level : undefined;
	const t = state.kind === "ok" ? themeFor(state) : THEME.neutral;
	const body: string[] = [`<rect width="${w}" height="${h}" fill="${t.bg}"/>`];
	body.push(`<rect x="2" y="2" width="132" height="96" rx="6" fill="#0B0F0C"/>`);
	body.push(mapBody(prop, { x: 4, y: 4, w: 128, h: 92 }, reading, level));
	const x0 = 140;
	const inner = w - x0 - 4;
	body.push(text(x0, 22, Math.min(17, r1(inner / widthEm(state.name))), 700, t.fg, state.name));
	const where = state.kind === "ok" ? (state.trackerOffSince && state.placement.level !== "alert" ? `Tracker off ${formatClock(state.trackerOffSince)} · ${state.placement.label}` : state.placement.label) : state.kind === "loading" ? "Locating…" : "No update";
	const fit = fitLines(where, inner, 13, 9, 3);
	fit.lines.forEach((l, i) => body.push(text(x0, 42 + i * fit.size * 1.1, fit.size, 600, t.sub, l)));
	if (reading?.todayM !== undefined) body.push(text(x0, 92, 15, 700, t.fg, formatMetres(reading.todayM)));
	return wrapSvg(w, h, body.join(""));
}

export function renderSvg(state: PetState, view: View, target: "key" | "dial", property: Property | undefined): string {
	const prop = property ?? fallbackProperty(state);
	if (view === "map") return target === "key" ? mapKey(state, prop) : mapDial(state, prop);
	return target === "key" ? textKey(state) : textDial(state);
}

/** No zones: frame the map on today's fixes and the pet. */
function fallbackProperty(state: PetState): Property {
	const r = state.kind === "ok" ? state : state.kind === "error" ? state.last : undefined;
	const pts = [...(r?.heat?.map((h) => h.xy) ?? []), ...(r ? [r.placement.xy] : [])];
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	const b: [number, number, number, number] = pts.length ? [Math.min(...xs) - 30, Math.min(...ys) - 30, Math.max(...xs) + 30, Math.max(...ys) + 30] : [-100, -100, 100, 100];
	return { projection: { lat0: 0, lon0: 0, kx: 1, ky: 1 }, boundary: [], boundaryDraw: [], bounds: b, gates: [], areas: [] };
}

/** SVG as a data URI, URL-encoded as the SDK expects. */
export function toDataUri(svg: string): string {
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

// ---------------------------------------------------------------------------------------------
// All pets on one map
// ---------------------------------------------------------------------------------------------

/** One colour per pet, in the order of the account's pets. */
/** Trail points per pet on the all-pets map (about the last half hour outdoors). */
export const PACK_TRAIL = 25;

export const PET_COLOURS = ["#FFC83D", "#4FC3F7", "#FF6FB5", "#8BE36B", "#FF8A3D", "#E0E0E0"];

export type PackPet = { name: string; colour: string; reading?: Omit<Reading, "ageMin" | "name">; error?: string };

const LEVEL_RANK: Record<Level, number> = { ok: 0, warn: 1, alert: 2 };
const LEVEL_FRAME: Record<Level, string> = { ok: "#2C3A31", warn: "#FFB000", alert: "#FF2D2D" };

function worst(pets: PackPet[]): Level {
	let l: Level = "ok";
	for (const d of pets) {
		const dl = d.reading?.placement.level;
		if (dl && LEVEL_RANK[dl] > LEVEL_RANK[l]) l = dl;
	}
	return l;
}

/** Without zones, frame the map on everyone's fixes. */
function packFrame(prop: Property | undefined, pets: PackPet[]): Property {
	if (prop && prop.boundary.length >= 3) return prop;
	const pts = pets.flatMap((d) => [...(d.reading?.trail ?? []), ...(d.reading ? [d.reading.placement.xy] : [])]);
	const xs = pts.map((p) => p[0]);
	const ys = pts.map((p) => p[1]);
	const b: [number, number, number, number] = pts.length ? [Math.min(...xs) - 30, Math.min(...ys) - 30, Math.max(...xs) + 30, Math.max(...ys) + 30] : [-100, -100, 100, 100];
	return { projection: prop?.projection ?? { lat0: 0, lon0: 0, kx: 1, ky: 1 }, boundary: [], boundaryDraw: [], bounds: b, gates: [], areas: prop?.areas ?? [] };
}

function packMap(prop: Property, f: Frame, pets: PackPet[]): string {
	const pr = projector(prop, f);
	const parts: string[] = [];
	for (const a of [...prop.areas].reverse()) {
		const fill = a.forbidden ? "#B3261E" : (AREA_FILL[a.kind ?? ""] ?? "#4A6E43");
		const rings = clipped(a.draw, viewBounds(prop, f));
		if (rings.length) parts.push(`<path d="${pathOf(rings, pr)}" fill="${fill}" fill-opacity="${((a.forbidden ? (a.kind === "Danger" ? 0.4 : 0.85) : 0.55) * 0.5).toFixed(2)}" fill-rule="evenodd"/>`);
	}
	if (prop.boundaryDraw.length) parts.push(`<path d="${pathOf([prop.boundaryDraw], pr)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="1"/>`);
	for (const d of pets) {
		// Only the most recent stretch: a whole day of several pets is a tangle.
		const trail = d.reading?.trail?.slice(-PACK_TRAIL);
		if (trail && trail.length > 1) {
			const path = trail.map((pt, i) => `${i ? "L" : "M"}${pr(pt).map(r1).join(" ")}`).join("");
			parts.push(`<path d="${path}" fill="none" stroke="${d.colour}" stroke-opacity="0.7" stroke-width="1.3" stroke-linejoin="round"/>`);
		}
	}
	// Dots last, so no trail covers a pet. Each carries the pet's initial.
	for (const d of pets) {
		const r = d.reading;
		if (!r) continue;
		let [x, y] = pr(r.placement.xy);
		x = Math.max(f.x + 7, Math.min(f.x + f.w - 7, x));
		y = Math.max(f.y + 7, Math.min(f.y + f.h - 7, y));
		const ring = r.placement.level === "alert" ? "#FF2D2D" : r.placement.level === "warn" ? "#FFB000" : "#000000";
		if (r.placement.label === AT_HOME) parts.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="11" fill="${d.colour}" fill-opacity="0.2"/>`);
		if (r.trackerOffSince) parts.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="7" fill="#0B0F0C" stroke="${d.colour}" stroke-width="2.5"/>`);
		else parts.push(`<circle cx="${r1(x)}" cy="${r1(y)}" r="7.5" fill="${d.colour}" stroke="${ring}" stroke-width="${ring === "#000000" ? 1.2 : 2.5}"/>`);
		parts.push(text(x, y + 3.4, 10, 800, r.trackerOffSince ? d.colour : "#000000", d.name.slice(0, 1).toUpperCase(), "middle"));
	}
	return parts.join("");
}

/** Legend: each pet's name in its colour, with a mark when something's wrong. */
function packLegend(pets: PackPet[], x0: number, width: number, y: number, max: number): string {
	const items = pets.map((d) => {
		const p = d.reading?.placement;
		const mark = d.error ? " ?" : p?.level === "alert" ? " !" : "";
		return { d, label: `${d.name}${mark}`, off: !!d.reading?.trackerOffSince };
	});
	const gap = 8;
	const dot = 9;
	let size = max;
	const total = (s: number) => items.reduce((a, it) => a + dot + 3 + widthEm(it.label) * s, 0) + gap * (items.length - 1);
	while (size > 8 && total(size) > width) size -= 0.5;
	let x = x0 + Math.max(0, (width - total(size)) / 2);
	const out: string[] = [];
	for (const { d, label, off } of items) {
		// Hollow when the tracker is off, as on the map.
		out.push(off ? `<circle cx="${r1(x + dot / 2)}" cy="${r1(y - size * 0.35)}" r="${dot / 2 - 1}" fill="none" stroke="${d.colour}" stroke-width="2"/>` : `<circle cx="${r1(x + dot / 2)}" cy="${r1(y - size * 0.35)}" r="${dot / 2}" fill="${d.colour}"/>`);
		out.push(text(x + dot + 3, y, size, 700, d.colour, label));
		x += dot + 3 + widthEm(label) * size + gap;
	}
	return out.join("");
}

export function renderPack(pets: PackPet[], target: "key" | "dial", property: Property | undefined, loading = false): string {
	const prop = packFrame(property, pets);
	const level = worst(pets);
	const updating = pets.some((d) => d.reading?.updating);
	if (target === "key") {
		const { w, h } = KEY;
		const body: string[] = [`<rect width="${w}" height="${h}" fill="#101511"/>`];
		body.push(`<rect x="2" y="2" width="${w - 4}" height="${h - 34}" rx="7" fill="#0B0F0C" stroke="${LEVEL_FRAME[level]}" stroke-width="${level === "ok" ? 1 : 3}"/>`);
		body.push(packMap(prop, { x: 5, y: 5, w: w - 10, h: h - 40 }, pets));
		if (!pets.length) body.push(text(w / 2, 64, 14, 600, "#A9B0B7", loading ? "Locating…" : "No pets", "middle"));
		// Up to three pets on one row; more go on two.
		if (pets.length <= 3) body.push(packLegend(pets, 4, w - 8, 132, 15));
		else {
			const half = Math.ceil(pets.length / 2);
			body.push(packLegend(pets.slice(0, half), 4, w - 8, 124, 12));
			body.push(packLegend(pets.slice(half), 4, w - 8, 139, 12));
		}
		if (updating) body.push(updatingDot(w, "#A9B0B7"));
		return wrapSvg(w, h, body.join(""));
	}
	const { w, h } = DIAL;
	const body: string[] = [`<rect width="${w}" height="${h}" fill="#101511"/>`];
	body.push(`<rect x="2" y="2" width="120" height="96" rx="6" fill="#0B0F0C" stroke="${LEVEL_FRAME[level]}" stroke-width="${level === "ok" ? 1 : 3}"/>`);
	body.push(packMap(prop, { x: 5, y: 5, w: 114, h: 90 }, pets));
	const x0 = 128;
	const rowH = Math.min(30, 96 / Math.max(1, pets.length));
	pets.forEach((d, i) => {
		const y = 4 + i * rowH;
		const p = d.reading?.placement;
		body.push(text(x0, y + rowH * 0.45, Math.min(14, rowH * 0.45), 700, d.colour, d.name));
		const where = d.error ? "No update" : d.reading?.trackerOffSince && p?.level !== "alert" ? "Tracker off" : (p?.label ?? "…");
		const fit = fitLines(where, w - x0 - 4, Math.min(11, rowH * 0.36), 8, 1);
		body.push(text(x0, y + rowH * 0.86, fit.size, 600, p?.level === "alert" ? "#FF6B6B" : "#B9C3BC", fit.lines[0] ?? ""));
	});
	return wrapSvg(w, h, body.join(""));
}
