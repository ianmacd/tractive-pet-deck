/**
 * Writes preview PNGs of the Location and Map keys to previews/.
 *
 * With no arguments it uses a made-up property. To preview your own, set any of:
 *   PROPERTY_FILE  a property file (GeoJSON)
 *   ZONES_FILE     a JSON array of Tractive geofences
 *   FIXES_FILE     a JSON array of [lat, lon, unixTime, accuracy, sensor] for today
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { type Fix, type Property, distanceCovered, isWifi, place, toXY } from "../src/geo";
import { type Geofence, fromGeoJson, fromGeofences } from "../src/geo-source";
import { DIAL, PET_COLOURS, type PetState, KEY, type PackPet, renderPack, renderSvg, type View } from "../src/render";
import { svgToPng } from "./svg-to-png";

const env = process.env;
const fixesRaw = env.FIXES_FILE ? (JSON.parse(readFileSync(env.FIXES_FILE, "utf8")) as [number, number, number, number, string][]) : [];
const fixes: Fix[] = fixesRaw.map(([lat, lon, time, accuracy, sensor]) => ({ lat, lon, time, accuracy, sensor }));
const first = fixes.find((f) => !isWifi(f)) ?? { lat: 54, lon: -4 };

const sources: [string, Property | undefined][] = [];
if (env.PROPERTY_FILE) sources.push(["file", fromGeoJson(JSON.parse(readFileSync(env.PROPERTY_FILE, "utf8")))]);
if (env.ZONES_FILE) sources.push(["zones", fromGeofences(JSON.parse(readFileSync(env.ZONES_FILE, "utf8")) as Geofence[], [first.lat, first.lon])]);
sources.push(["none", undefined]);

const fake = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#7A5A2A"/><circle cx="48" cy="52" r="34" fill="#E2B56A"/><circle cx="36" cy="44" r="4"/><circle cx="60" cy="44" r="4"/><ellipse cx="48" cy="62" rx="8" ry="6"/></svg>`;
const photo = `data:image/png;base64,${svgToPng(fake, 96).toString("base64")}`;

const outDir = path.resolve("previews");
mkdirSync(outDir, { recursive: true });
const tiles: { svg: string; w: number; label: string }[] = [];
for (const [srcName, prop] of sources) {
	const proj = prop?.projection ?? { lat0: first.lat, lon0: first.lon, kx: 111_320 * Math.cos((first.lat * Math.PI) / 180), ky: 110_574 };
	const sorted = [...fixes].sort((a, b) => a.time - b.time);
	const outdoor = sorted.filter((f) => !isWifi(f) && f.accuracy <= 25);
	const heat = outdoor.map((f) => {
		const next = sorted.find((g) => g.time > f.time);
		return { xy: toXY(proj, f.lat, f.lon), w: Math.max(5, Math.min(900, (next?.time ?? f.time + 60) - f.time)) };
	});
	// Show a few interesting moments: the last outdoor fix, and the last fix overall.
	const moments = [outdoor[outdoor.length - 1], sorted[sorted.length - 1]].filter((f): f is Fix => !!f);
	for (const fix of moments) {
		const placement = prop ? place(prop, fix) : place({ projection: proj, boundary: [], boundaryDraw: [], bounds: [-100, -100, 100, 100], gates: [], areas: [] }, fix);
		const state: PetState = { kind: "ok", name: "Rex", photo, placement, todayM: distanceCovered(fixes), fixTime: fix.time, ageMin: 3, heat };
		for (const view of ["text", "map"] as View[])
			for (const target of ["key", "dial"] as const) {
				const svg = renderSvg(state, view, target, prop);
				tiles.push({ svg, w: target === "key" ? KEY.w : DIAL.w, label: `${srcName} ${view} ${placement.label}` });
			}
	}
}

// Tracker off (from 18:04 today), with the last fix, on the first source.
{
	const prop = sources[0]![1];
	const proj = prop?.projection ?? { lat0: first.lat, lon0: first.lon, kx: 111_320 * Math.cos((first.lat * Math.PI) / 180), ky: 110_574 };
	const fix = [...fixes].sort((a, b) => b.time - a.time)[0];
	if (fix) {
		const d = new Date(fix.time * 1000);
		d.setUTCHours(18, 4, 0, 0);
		const placement = prop ? place(prop, fix) : place({ projection: proj, boundary: [], boundaryDraw: [], bounds: [-100, -100, 100, 100], gates: [], areas: [] }, fix);
		const state: PetState = { kind: "ok", name: "Rex", photo, placement, todayM: distanceCovered(fixes), fixTime: fix.time, ageMin: 3, trackerOffSince: d.getTime() / 1000 };
		for (const view of ["text", "map"] as View[])
			for (const target of ["key", "dial"] as const) tiles.push({ svg: renderSvg(state, view, target, prop), w: target === "key" ? KEY.w : DIAL.w, label: `tracker off ${view}` });
	}
}

// All pets: Rex's real day, and a made-up second pet (Rex's afternoon, 20 m further east).
for (const [srcName, prop] of sources) {
	const proj = prop?.projection ?? { lat0: first.lat, lon0: first.lon, kx: 111_320 * Math.cos((first.lat * Math.PI) / 180), ky: 110_574 };
	const P = prop ?? { projection: proj, boundary: [], boundaryDraw: [], bounds: [-100, -100, 100, 100] as [number, number, number, number], gates: [], areas: [] };
	const petOf = (name: string, fs: Fix[], i: number, off?: number): PackPet => {
		const outdoor = fs.filter((f) => !isWifi(f) && f.accuracy <= 25).sort((a, b) => a.time - b.time);
		const last = outdoor[outdoor.length - 1]!;
		return { name, colour: PET_COLOURS[i]!, reading: { placement: place(P, last), fixTime: last.time, trail: outdoor.map((f) => toXY(proj, f.lat, f.lon)), trackerOffSince: off } };
	};
	const second = fixes.filter((f, i) => !isWifi(f) && i % 2 === 0 && f.time > fixes[0]!.time + 13 * 3600).map((f) => ({ ...f, lon: f.lon + 0.0003 }));
	if (!fixes.length) break;
	const pets = [petOf("Rex", fixes, 0), petOf("Luna", second, 1, srcName === "zones" ? fixes[0]!.time : undefined)];
	for (const target of ["key", "dial"] as const) tiles.push({ svg: renderPack(pets, target, prop), w: target === "key" ? KEY.w : DIAL.w, label: `all pets ${srcName}` });
}

const gap = 14;
let x = gap;
let y = gap;
let inner = "";
const W = 4 * (KEY.w + DIAL.w + 2 * gap) + gap;
for (const t of tiles) {
	if (x + t.w > W) {
		x = gap;
		y += KEY.h + 28;
	}
	inner += `<g transform="translate(${x} ${y})">${t.svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</g>`;
	if (t.w === KEY.w) inner += `<text x="${x}" y="${y + KEY.h + 16}" font-family="Segoe UI" font-size="11" fill="#ccc">${t.label.replace(/&/g, "&amp;")}</text>`;
	x += t.w + gap;
}
const H = y + KEY.h + 30;
writeFileSync(path.join(outDir, "location-sheet.png"), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#111"/>${inner}</svg>`, W * 1.5));
console.log(`Wrote ${tiles.length} tiles to previews/location-sheet.png`);
