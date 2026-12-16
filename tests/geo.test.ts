import { describe, expect, it } from "vitest";

import { AT_HOME, type Fix, type Property, distanceCovered, place } from "../src/geo";
import { fromGeoJson, fromGeofences, simplify } from "../src/geo-source";
import { fitLines, renderSvg } from "../src/render";
import { sniffImage } from "../src/tractive";

// A made-up 200 m × 200 m property round (54.0, -4.0), with a lawn, a forbidden coop and a gate.
const LAT = 54.0;
const LON = -4.0;
const dLat = (m: number) => m / 110_574;
const dLon = (m: number) => m / (111_320 * Math.cos((LAT * Math.PI) / 180));
const sq = (x0: number, y0: number, x1: number, y1: number) => [[[LON + dLon(x0), LAT + dLat(y0)], [LON + dLon(x1), LAT + dLat(y0)], [LON + dLon(x1), LAT + dLat(y1)], [LON + dLon(x0), LAT + dLat(y1)], [LON + dLon(x0), LAT + dLat(y0)]]];
const fc = {
	type: "FeatureCollection",
	features: [
		{ type: "Feature" as const, properties: { role: "boundary", name: "Home" }, geometry: { type: "Polygon", coordinates: sq(-100, -100, 100, 100) } },
		{ type: "Feature" as const, properties: { name: "Lawn", kind: "Lawn" }, geometry: { type: "Polygon", coordinates: sq(-90, -90, 0, 90) } },
		{ type: "Feature" as const, properties: { name: "Coop", kind: "Enclosure", forbidden: true }, geometry: { type: "Polygon", coordinates: sq(40, 40, 60, 60) } },
		{ type: "Feature" as const, properties: { role: "gate", name: "Front gate" }, geometry: { type: "Point", coordinates: [LON + dLon(100), LAT] } },
	],
};
const prop: Property = fromGeoJson(fc);
const at = (x: number, y: number, accuracy = 3, sensor = "GPS"): Fix => ({ lat: LAT + dLat(y), lon: LON + dLon(x), time: 0, accuracy, sensor });

describe("place, with a property file", () => {
	it("names the area a fix is in", () => expect(place(prop, at(-50, 0)).label).toBe("Lawn"));
	it("falls back to the boundary's name", () => expect(place(prop, at(20, -50)).label).toBe("Home"));
	it("reports Wi-Fi fixes as at home", () => expect(place(prop, at(0, 0, 30, "KNOWN_WIFI")).label).toBe(AT_HOME));
	it("flags a forbidden area", () => expect(place(prop, at(50, 50))).toMatchObject({ label: "Coop", level: "alert" }));
	it("warns next to a forbidden area", () => expect(place(prop, at(50, 63))).toMatchObject({ level: "warn", detail: "near Coop" }));
	it("warns at a gate", () => expect(place(prop, at(92, 0))).toMatchObject({ level: "warn", detail: "at the front gate" }));
	it("flags a fix well outside", () => expect(place(prop, at(150, -50))).toMatchObject({ label: "OUTSIDE", level: "alert", detail: "50 m out" }));
	it("treats a fix just outside, within its uncertainty, as at the boundary", () => expect(place(prop, at(-103, 0, 10)).level).toBe("warn"));
});

describe("place, with Tractive zones only", () => {
	const ll = (x: number, y: number): [number, number] => [LAT + dLat(y), LON + dLon(x)];
	const zones = fromGeofences(
		[
			{ name: "Home", fence_type: "SAFE", home_flag: true, shape: "POLYGON", coords: [ll(-100, -100), ll(100, -100), ll(100, 100), ll(-100, 100)] },
			{ name: "Road", fence_type: "DANGER", shape: "POLYGON", coords: [ll(100, -100), ll(200, -100), ll(200, 100), ll(100, 100)] },
			{ name: "Old", fence_type: "DANGER", shape: "POLYGON", coords: [ll(0, 0), ll(1, 0), ll(1, 1)], deleted_at: 123 },
		],
		ll(0, 0),
	)!;
	it("uses the home safe zone as the boundary", () => expect(place(zones, at(0, 0)).label).toBe("Home"));
	it("puts a danger zone first, even outside home", () => expect(place(zones, at(150, 0))).toMatchObject({ label: "Road", level: "alert" }));
	it("calls anywhere else outside", () => expect(place(zones, at(-160, 0)).label).toBe("OUTSIDE"));
	it("ignores deleted zones", () => expect(zones.areas.map((a) => a.name)).toEqual(["Road"]));
	it("needs a home point or a zone", () => expect(fromGeofences([], undefined)).toBeUndefined());
});

describe("distanceCovered", () => {
	const gps = (lat: number, lon: number, time = 0, accuracy = 3): Fix => ({ lat, lon, time, accuracy, sensor: "GPS" });
	it("smoothed: ignores jitter within the fixes' uncertainty; app: counts it, as Tractive does", () => {
		const fixes = Array.from({ length: 50 }, (_, i) => gps(54.008 + (i % 2) * 0.00003, -4.01, i * 60));
		expect(distanceCovered(fixes, "smoothed")).toBe(0);
		expect(distanceCovered(fixes, "app")).toBeGreaterThan(150);
	});
	it("app: adds every step, so dense fixes on a curve aren't cut short", () => {
		// A 100 m-radius half circle, a fix every 5 m: the smoothed sum cuts the corners.
		const fixes = Array.from({ length: 64 }, (_, i) => {
			const a = (Math.PI * i) / 63;
			return gps(54.008 + (100 * Math.sin(a)) / 110_574, -4.01 + (100 * (1 - Math.cos(a))) / (111_320 * Math.cos((54.008 * Math.PI) / 180)), i * 3, 3);
		});
		expect(distanceCovered(fixes, "app")).toBeGreaterThan(310);
		expect(distanceCovered(fixes, "smoothed")).toBeLessThan(distanceCovered(fixes, "app"));
	});
	it("adds up real movement", () => {
		const d = distanceCovered([gps(54.008, -4.01, 0), gps(54.009, -4.01, 120), gps(54.01, -4.01, 240)]);
		expect(d).toBeGreaterThan(220);
		expect(d).toBeLessThan(225);
	});
	it("drops an impossible jump there and straight back, in both modes", () => {
		const fixes = [gps(54.008, -4.01, 0), gps(54.02, -4.01, 10, 40), gps(54.0081, -4.01, 20)];
		expect(distanceCovered(fixes, "smoothed")).toBeLessThan(20);
		expect(distanceCovered(fixes, "app")).toBeLessThan(20);
	});
	it("app: keeps a fast but real move (it doesn't come back)", () => {
		expect(distanceCovered([gps(54.008, -4.01, 0), gps(54.01, -4.01, 10), gps(54.0101, -4.01, 20)], "app")).toBeGreaterThan(220);
	});
});

describe("render", () => {
	it("wraps long area names onto two lines", () => expect(fitLines("Back driveway (neighbour's side)", 124, 20, 13, 2).lines).toHaveLength(2));
	it("renders every view, with and without zones", () => {
		const placement = place(prop, at(-50, 0));
		const state = { kind: "ok" as const, name: "Rex", placement, todayM: 1234, fixTime: 0, ageMin: 1, heat: [{ xy: placement.xy, w: 600 }] };
		for (const view of ["text", "map"] as const)
			for (const t of ["key", "dial"] as const) {
				expect(renderSvg(state, view, t, prop)).toMatch(/^<svg/);
				expect(renderSvg(state, view, t, undefined)).toMatch(/^<svg/);
			}
	});
	it("draws a heatmap when there's heat", () => {
		const placement = place(prop, at(-50, 0));
		const svg = renderSvg({ kind: "ok", name: "T", placement, fixTime: 0, ageMin: 1, heat: [{ xy: placement.xy, w: 900 }] }, "map", "key", prop);
		expect(svg).toContain('width="3" height="3"');
	});
	it("simplifies outlines", () => {
		const ring: [number, number][] = [[0, 0], [1, 0.01], [2, 0], [2, 2], [0, 2], [0, 0]];
		expect(simplify(ring, 0.1).length).toBe(5);
	});
});

describe("sniffImage", () => {
	it("recognises JPEG and PNG and rejects other bytes", () => {
		expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
		expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
		expect(sniffImage(Buffer.from('{"error":1}'))).toBeUndefined();
	});
});
