/**
 * Where on the property a fix is, and how far a pet has moved. Pure: no I/O, so it can be tested.
 *
 * Positions are converted to a local flat grid in metres (x east, y north), using the same
 * projection as data/property.json, which is built by scripts/build_geo.py.
 */

export type Pt = [number, number];

export type Area = {
	id: string;
	name: string;
	kind: string | null;
	forbidden: boolean;
	area: number;
	/** Detailed rings (outer ring and holes) for in/near tests. */
	rings: Pt[][];
	/** Coarse rings for drawing. */
	draw: Pt[][];
};

export type Property = {
	projection: { lon0: number; lat0: number; kx: number; ky: number };
	boundary: Pt[];
	boundaryDraw: Pt[];
	bounds: [number, number, number, number];
	gates: { name: string; at: Pt }[];
	/** What to call the inside of the boundary when no named area applies, e.g. "Home". */
	boundaryName?: string;
	/** The Tractive home point, if known. */
	home?: Pt;
	/** Smallest first, so that the coop wins over the field it sits in. */
	areas: Area[];
};

/** A position fix, as the plugin uses it. */
export type Fix = {
	lat: number;
	lon: number;
	/** Unix seconds. */
	time: number;
	/** Uncertainty in metres. */
	accuracy: number;
	/** "GPS", "KNOWN_WIFI", "KNOWN_WIFI_ALL", "LBS" (cell) etc. */
	sensor: string;
};

/** How worried to be. */
export type Level = "ok" | "warn" | "alert";

export type Placement = {
	/** Main text: an area name, "Outside", or "At the house". */
	label: string;
	/** Optional second part, e.g. "near Chicken Coop" or "42 m out". */
	detail?: string;
	level: Level;
	inside: boolean;
	/** Metres to the property boundary (positive both inside and outside). */
	boundaryM: number;
	/** The area the fix is in, if any. */
	area?: Area;
	/** Areas within NEAR_M of the fix, nearest first. */
	near: Area[];
	xy: Pt;
};

/** Label for fixes from the home Wi-Fi, which only say "somewhere near the house". */
export const AT_HOME = "At home";
export const NO_ZONES = "No zones set";

/** "Near" distance, as in the project's areas.py. */
export const NEAR_M = 5;
/** Within this distance of a gate counts as at the gate. */
export const GATE_M = 12;
/** Outside the boundary by more than this (or the fix's uncertainty, if larger) is a real escape. */
export const ESCAPE_M = 5;

export function toXY(p: Property["projection"], lat: number, lon: number): Pt {
	return [(lon - p.lon0) * p.kx, (lat - p.lat0) * p.ky];
}

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
	const r = Math.PI / 180;
	const dLat = (lat2 - lat1) * r;
	const dLon = (lon2 - lon1) * r;
	const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
	return 6_371_000 * 2 * Math.asin(Math.sqrt(a));
}

/** Even-odd test over all rings, so holes (the tennis court in the forest) work. */
export function inRings(rings: Pt[][], [x, y]: Pt): boolean {
	let inside = false;
	for (const ring of rings) {
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
			const [xi, yi] = ring[i]!;
			const [xj, yj] = ring[j]!;
			if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
		}
	}
	return inside;
}

function segDist([px, py]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
	const dx = bx - ax;
	const dy = by - ay;
	const len = dx * dx + dy * dy || 1;
	const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Distance from a point to the nearest edge of any ring. */
export function edgeDist(rings: Pt[][], p: Pt): number {
	let best = Infinity;
	for (const ring of rings) for (let i = 1; i < ring.length; i++) best = Math.min(best, segDist(p, ring[i - 1]!, ring[i]!));
	return best;
}

/** Distance to an area: 0 inside it. */
export function areaDist(a: Area, p: Pt): number {
	return inRings(a.rings, p) ? 0 : edgeDist(a.rings, p);
}

export function formatMetres(m: number): string {
	if (m < 1000) return `${Math.round(m)} m`;
	return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/** Wi-Fi fixes are pinned to the house's network, so they only say "somewhere near the house". */
export function isWifi(fix: Fix): boolean {
	return fix.sensor.startsWith("KNOWN_WIFI");
}

export function place(prop: Property, fix: Fix): Placement {
	const xy = toXY(prop.projection, fix.lat, fix.lon);
	const inside = inRings([prop.boundary], xy);
	const boundaryM = edgeDist([prop.boundary], xy);
	const area = prop.areas.find((a) => inRings(a.rings, xy));
	const near = prop.areas
		.filter((a) => a !== area)
		.map((a) => ({ a, d: edgeDist(a.rings, xy) }))
		.filter(({ d }) => d <= NEAR_M)
		.sort((p, q) => p.d - q.d)
		.map(({ a }) => a);
	const base = { inside, boundaryM, area, near, xy };

	if (isWifi(fix)) return { ...base, label: AT_HOME, detail: "Wi-Fi", level: "ok" };

	if (area?.forbidden) return { ...base, label: area.name, detail: "FORBIDDEN", level: "alert" };

	// No home zone to measure against: say where the pet is, without judging it.
	if (prop.boundary.length < 3) return { ...base, inside: false, boundaryM: Number.NaN, label: area?.name ?? prop.boundaryName ?? NO_ZONES, level: "ok" };

	if (!inside) {
		const margin = Math.max(ESCAPE_M, Math.min(fix.accuracy, 30));
		if (boundaryM > margin) return { ...base, label: "OUTSIDE", detail: `${formatMetres(boundaryM)} out`, level: "alert" };
		return { ...base, label: area?.name ?? prop.boundaryName ?? "Boundary", detail: "at the boundary", level: "warn" };
	}

	const forbiddenNear = near.find((a) => a.forbidden);
	const gate = prop.gates.find((g) => Math.hypot(g.at[0] - xy[0], g.at[1] - xy[1]) <= GATE_M);
	const label = area?.name ?? (near[0] ? `Near ${near[0].name}` : (prop.boundaryName ?? "In the grounds"));

	if (forbiddenNear) return { ...base, label, detail: `near ${forbiddenNear.name}`, level: "warn" };
	if (gate) return { ...base, label, detail: `at the ${gate.name.toLowerCase()}`, level: "warn" };
	if (boundaryM <= NEAR_M) return { ...base, label, detail: "at the boundary", level: "warn" };
	if (area && near[0]) return { ...base, label, detail: `near ${near[0].name}`, level: "ok" };
	return { ...base, label, level: "ok" };
}

/** The latest stretch of fixes that were all amber or red. Times are Unix seconds. */
export type RiskRun = {
	/** The first fix of the stretch, if the latest fix is amber or red. */
	since?: number;
	/** The latest fix before the stretch (or the latest of all) where all was well. */
	lastOk?: number;
};

/** Walks back from the newest fix to the last one where all was well. `sorted` is oldest first. */
export function riskRun(prop: Property, sorted: Fix[]): RiskRun {
	let since: number | undefined;
	for (let i = sorted.length - 1; i >= 0; i--) {
		const f = sorted[i]!;
		if (place(prop, f).level === "ok") return { since, lastOk: f.time };
		since = f.time;
	}
	return { since };
}

/**
 * How today's distance is worked out:
 * - "app": like the Tractive app, the straight lines between consecutive fixes added up, leaving
 *   out only lone fixes that jump away faster than a pet can run and straight back (glitches).
 * - "smoothed": GPS wobble filtered out as well: the trail only moves on once a fix is further from
 *   the last counted point than the two fixes' combined uncertainty (between MIN_STEP_M and
 *   MAX_STEP_UNCERTAINTY_M). Lower than the app, as it also cuts corners, most with dense fixes
 *   (Live mode); but a resting pet doesn't gather distance from drift.
 */
export type DistanceMode = "app" | "smoothed";

export function distanceMode(v: unknown): DistanceMode {
	return v === "smoothed" ? "smoothed" : "app";
}

export const MIN_STEP_M = 8;
export const MAX_STEP_UNCERTAINTY_M = 30;
export const MAX_SPEED_MS = 15;

export function distanceCovered(fixes: Fix[], mode: DistanceMode = "app"): number {
	const sorted = [...fixes].sort((a, b) => a.time - b.time);
	return mode === "smoothed" ? smoothed(sorted) : summed(withoutGlitches(sorted));
}

function speed(a: Fix, b: Fix): number {
	const dt = b.time - a.time;
	const d = haversineM(a.lat, a.lon, b.lat, b.lon);
	return dt > 0 ? d / dt : d > 0 ? Infinity : 0;
}

/** Drops lone fixes that leap away impossibly fast and come straight back. */
export function withoutGlitches(sorted: Fix[]): Fix[] {
	const out: Fix[] = [];
	for (let i = 0; i < sorted.length; i++) {
		const prev = out[out.length - 1];
		const cur = sorted[i]!;
		const next = sorted[i + 1];
		if (prev && next && speed(prev, cur) > MAX_SPEED_MS && speed(cur, next) > MAX_SPEED_MS) {
			const out1 = haversineM(prev.lat, prev.lon, cur.lat, cur.lon);
			const back = haversineM(cur.lat, cur.lon, next.lat, next.lon);
			const direct = haversineM(prev.lat, prev.lon, next.lat, next.lon);
			if (direct < 0.5 * (out1 + back)) continue; // there and straight back: a glitch
		}
		out.push(cur);
	}
	return out;
}

function summed(sorted: Fix[]): number {
	let total = 0;
	for (let i = 1; i < sorted.length; i++) total += haversineM(sorted[i - 1]!.lat, sorted[i - 1]!.lon, sorted[i]!.lat, sorted[i]!.lon);
	return total;
}

function smoothed(sorted: Fix[]): number {
	let anchor: Fix | undefined;
	let total = 0;
	for (const f of sorted) {
		if (!anchor) {
			anchor = f;
			continue;
		}
		const d = haversineM(anchor.lat, anchor.lon, f.lat, f.lon);
		const threshold = Math.min(MAX_STEP_UNCERTAINTY_M, Math.max(MIN_STEP_M, anchor.accuracy + f.accuracy));
		if (d < threshold) continue;
		const dt = f.time - anchor.time;
		if (dt > 0 && d / dt > MAX_SPEED_MS && f.accuracy > 10) continue; // a bad fix: keep the anchor
		total += d;
		anchor = f;
	}
	return total;
}
