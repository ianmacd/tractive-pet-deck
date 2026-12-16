/**
 * Builds the map the plugin works with (a Property) from either:
 * - the pet's zones in the Tractive account (safe zones and danger zones), which works for anyone; or
 * - an optional property file (GeoJSON) with a boundary, named areas, forbidden areas and gates.
 * Pure: no I/O.
 */
import type { Area, Property, Pt } from "./geo";

const KY = 110_574;

export type LatLon = [number, number];

/** A Tractive geofence, as returned by geofence/{id}. Coordinates are [lat, lon]. */
export type Geofence = {
	_id?: string;
	name?: string;
	shape?: string;
	coords?: LatLon[] | LatLon;
	radius?: number;
	fence_type?: string;
	home_flag?: boolean;
	active?: boolean;
	deleted_at?: unknown;
};

function projection(lat0: number, lon0: number): Property["projection"] {
	return { lat0, lon0, kx: 111_320 * Math.cos((lat0 * Math.PI) / 180), ky: KY };
}

function project(p: Property["projection"], [lat, lon]: LatLon): Pt {
	return [(lon - p.lon0) * p.kx, (lat - p.lat0) * p.ky];
}

function closed(ring: Pt[]): Pt[] {
	if (ring.length < 3) return ring;
	const [a, b] = [ring[0]!, ring[ring.length - 1]!];
	return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}

function ringArea(r: Pt[]): number {
	let s = 0;
	for (let i = 1; i < r.length; i++) s += r[i - 1]![0] * r[i]![1] - r[i]![0] * r[i - 1]![1];
	return Math.abs(s / 2);
}

/** Douglas–Peucker, for drawing. */
export function simplify(ring: Pt[], tol: number): Pt[] {
	if (ring.length <= 4) return ring;
	const keep = new Array<boolean>(ring.length).fill(false);
	keep[0] = keep[ring.length - 1] = true;
	const stack: [number, number][] = [[0, ring.length - 1]];
	while (stack.length) {
		const [i, j] = stack.pop()!;
		const [ax, ay] = ring[i]!;
		const [bx, by] = ring[j]!;
		const dx = bx - ax;
		const dy = by - ay;
		const len = Math.hypot(dx, dy);
		let best = -1;
		let idx = -1;
		for (let k = i + 1; k < j; k++) {
			const [px, py] = ring[k]!;
			// A closed ring starts and ends on the same point: measure from that point instead.
			const d = len ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / len : Math.hypot(px - ax, py - ay);
			if (d > best) [best, idx] = [d, k];
		}
		if (best > tol && idx > 0) {
			keep[idx] = true;
			stack.push([i, idx], [idx, j]);
		}
	}
	const out = ring.filter((_, k) => keep[k]);
	return out.length >= 4 ? out : ring;
}

function circle(c: Pt, r: number): Pt[] {
	return closed(Array.from({ length: 36 }, (_, i) => [c[0] + r * Math.sin((i * Math.PI) / 18), c[1] + r * Math.cos((i * Math.PI) / 18)] as Pt));
}

function bounds(rings: Pt[][], pad: number): Property["bounds"] {
	let [minx, miny, maxx, maxy] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const r of rings)
		for (const [x, y] of r) {
			minx = Math.min(minx, x);
			miny = Math.min(miny, y);
			maxx = Math.max(maxx, x);
			maxy = Math.max(maxy, y);
		}
	return [minx - pad, miny - pad, maxx + pad, maxy + pad];
}

function fenceRing(p: Property["projection"], f: Geofence): Pt[] | undefined {
	const coords = f.coords;
	if (!coords) return undefined;
	if (f.shape === "CIRCLE" || !Array.isArray(coords[0])) {
		const centre = (Array.isArray(coords[0]) ? coords[0] : coords) as LatLon;
		return typeof f.radius === "number" ? circle(project(p, centre), f.radius) : undefined;
	}
	const ring = (coords as LatLon[]).map((c) => project(p, c));
	return ring.length >= 3 ? closed(ring) : undefined;
}

/**
 * From the Tractive account. The boundary is the home safe zone (or, failing that, a 50 m circle
 * round the Tractive home point). Danger zones become forbidden areas; other safe zones are plain
 * named areas.
 */
export function fromGeofences(fences: Geofence[], home: LatLon | undefined): Property | undefined {
	const live = fences.filter((f) => f.active !== false && !f.deleted_at);
	const safe = live.filter((f) => f.fence_type !== "DANGER");
	const homeFence = safe.find((f) => f.home_flag && f.name?.toLowerCase() === "home") ?? safe.find((f) => f.home_flag) ?? safe[0];
	const anchor: LatLon | undefined = home ?? (homeFence?.coords && (Array.isArray(homeFence.coords[0]) ? (homeFence.coords as LatLon[])[0] : (homeFence.coords as LatLon)));
	if (!anchor) return undefined;
	const proj = projection(anchor[0], anchor[1]);
	const boundary = (homeFence && fenceRing(proj, homeFence)) ?? circle(project(proj, anchor), 50);
	const areas: Area[] = [];
	for (const f of live) {
		if (f === homeFence) continue;
		const ring = fenceRing(proj, f);
		if (!ring) continue;
		areas.push({ id: f._id ?? f.name ?? "zone", name: f.name ?? "Zone", kind: f.fence_type === "DANGER" ? "Danger" : "Zone", forbidden: f.fence_type === "DANGER", area: ringArea(ring), rings: [ring], draw: [ring] });
	}
	areas.sort((a, b) => a.area - b.area);
	return {
		projection: proj,
		boundary,
		boundaryDraw: boundary,
		boundaryName: homeFence?.name ?? "Home",
		bounds: bounds([boundary], 15),
		gates: [],
		areas,
		home: project(proj, anchor),
	};
}

type GeoJsonGeometry = { type: string; coordinates: unknown };
type GeoJsonFeature = { type: "Feature"; properties?: Record<string, unknown> | null; geometry: GeoJsonGeometry | null };

/**
 * From a property file: a GeoJSON FeatureCollection in WGS84. Features are read by their
 * properties:
 * - role "boundary" (Polygon): the property boundary. Required.
 * - role "gate" (Point) with a name: a gate.
 * - anything else with a name (Polygon or MultiPolygon): a named area; forbidden: true marks a
 *   forbidden area. An optional kind (Lawn, Woodland, Building…) picks the map colour.
 */
export function fromGeoJson(fc: { features?: GeoJsonFeature[] }): Property {
	const feats = fc.features ?? [];
	const bf = feats.find((f) => f.properties?.role === "boundary" && f.geometry?.type === "Polygon");
	if (!bf) throw new Error("The property file has no feature with role \"boundary\"");
	const outer = (bf.geometry!.coordinates as [number, number][][])[0]!;
	const lat0 = outer.reduce((s, c) => s + c[1], 0) / outer.length;
	const lon0 = outer.reduce((s, c) => s + c[0], 0) / outer.length;
	const proj = projection(lat0, lon0);
	const ll = (c: [number, number]): LatLon => [c[1], c[0]];
	const ringOf = (r: [number, number][]) => closed(r.map((c) => project(proj, ll(c))));
	const boundary = ringOf(outer);
	const areas: Area[] = [];
	const gates: Property["gates"] = [];
	for (const f of feats) {
		const p = f.properties ?? {};
		if (f === bf || !f.geometry) continue;
		if (p.role === "gate" && f.geometry.type === "Point") {
			gates.push({ name: String(p.name ?? "Gate"), at: project(proj, ll(f.geometry.coordinates as [number, number])) });
			continue;
		}
		if (typeof p.name !== "string") continue;
		const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates as [number, number][][]] : f.geometry.type === "MultiPolygon" ? (f.geometry.coordinates as [number, number][][][]) : [];
		const rings = polys.flatMap((poly) => poly.map(ringOf));
		if (!rings.length) continue;
		const area = polys.reduce((s, poly) => s + ringArea(ringOf(poly[0]!)) - poly.slice(1).reduce((h, r) => h + ringArea(ringOf(r)), 0), 0);
		areas.push({
			id: String(p.id ?? p.name),
			name: p.name,
			kind: typeof p.kind === "string" ? p.kind : null,
			forbidden: p.forbidden === true,
			area,
			rings,
			draw: rings.map((r) => simplify(r, 1)),
		});
	}
	areas.sort((a, b) => a.area - b.area);
	return { projection: proj, boundary, boundaryDraw: simplify(boundary, 1), boundaryName: typeof bf.properties?.name === "string" ? bf.properties.name : "Home", bounds: bounds([boundary], 4), gates, areas };
}
