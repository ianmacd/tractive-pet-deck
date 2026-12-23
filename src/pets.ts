/**
 * Shared data layer: one Tractive client and per-pet caches, so that several keys showing the same
 * pet (or a key and a dial) don't multiply the requests.
 */
import { readFile, stat } from "node:fs/promises";

import { trackerOffSince, timelineOf } from "./tracker";
import { type DistanceMode, type Fix, type Property, type Pt, distanceCovered, isWifi, place, riskRun, toXY } from "./geo";
import { type Geofence, fromGeoJson, fromGeofences } from "./geo-source";
import type { Reading } from "./render";
import { toHealth } from "./health-render";
import { type DayRecord, History, lastWeek } from "./history";
import { loginProblem, setLoginProblem } from "./login";
import { type TrackerStatus, type Credentials, type HealthOverview, type Pet, TractiveClient, TractiveError, findCredentials } from "./tractive";

const PETS_TTL_MS = 60 * 60_000;
const HISTORY_TTL_MS = 5 * 60_000;
const LATEST_TTL_MS = 10_000;

const ZONES_TTL_MS = 60 * 60_000;

const client = new TractiveClient();
let globalLogin: { email?: string; password?: string } = {};
let propertyFile = "";
let fileProperty: { path: string; mtime: number; prop: Property } | undefined;
const zones = new Map<string, { at: number; prop: Property | undefined }>();
let pets: { at: number; list: Pet[] } | undefined;
const photos = new Map<string, Promise<string | undefined>>();
const latest = new Map<string, { at: number; fix: Fix | undefined }>();
const history = new Map<string, { at: number; day: number; fixes: Fix[] }>();

/** Optional property file (GeoJSON) that replaces the Tractive zones for every pet. */
export function setPropertyFile(p: string | undefined): void {
	const next = (p ?? "").trim().replace(/^"(.*)"$/, "$1");
	if (next !== propertyFile) {
		propertyFile = next;
		fileProperty = undefined;
	}
}

/**
 * The map for a pet: the property file if one is set, otherwise the pet's zones in Tractive.
 * Undefined when there's neither, in which case only Wi-Fi and distance are shown.
 */
export async function propertyFor(pet: Pet, log: (m: string) => void): Promise<Property | undefined> {
	if (propertyFile) {
		try {
			const mtime = (await stat(propertyFile)).mtimeMs;
			if (!fileProperty || fileProperty.path !== propertyFile || fileProperty.mtime !== mtime) {
				fileProperty = { path: propertyFile, mtime, prop: fromGeoJson(JSON.parse(await readFile(propertyFile, "utf8"))) };
				log(`Property file loaded: ${fileProperty.prop.areas.length} areas, ${fileProperty.prop.gates.length} gates`);
			}
			return fileProperty.prop;
		} catch (e) {
			throw new TractiveError(`Can't read the property file: ${(e as Error).message}`);
		}
	}
	const z = zones.get(pet.trackerId);
	if (z && Date.now() - z.at < ZONES_TTL_MS) return z.prop;
	const fences = await client.geofences(await creds(), pet.trackerId);
	const prop = fromGeofences(fences as Geofence[], pet.home);
	zones.set(pet.trackerId, { at: Date.now(), prop });
	return prop;
}

let settingsLoaded: () => void = () => undefined;
/** Keys can ask for data before Stream Deck has handed over the global settings: wait for them. */
const settingsReady = new Promise<void>((resolve) => (settingsLoaded = resolve));

client.onLoginResult((ok) => setLoginProblem(ok ? undefined : "refused"));

export function setGlobalLogin(s: { email?: string; password?: string }): void {
	if (s.email !== globalLogin.email || s.password !== globalLogin.password) {
		globalLogin = { email: s.email, password: s.password };
		pets = undefined;
		// A new login deserves a try.
		if (loginProblem() === "refused") setLoginProblem(undefined);
	}
	settingsLoaded();
}

/** Looks for a login without asking Tractive, so keys that don't fetch anything can say so too. */
export async function checkLogin(): Promise<void> {
	await creds().catch(() => undefined);
}

let distanceModeSetting: DistanceMode = "app";

/** How today's distance is worked out (see geo.ts). */
export function setDistanceMode(m: DistanceMode): void {
	distanceModeSetting = m;
}

/** Milliseconds between requests to Tractive (0 = no delay). */
export function setRequestSpacing(ms: number): void {
	client.queue.setSpacing(ms);
}

export function setRequestLog(log: (m: string) => void): void {
	client.setLog(log);
}

/** The shared client, for the push channel. */
export function tractiveClient(): TractiveClient {
	return client;
}

export async function creds(): Promise<Credentials> {
	await Promise.race([settingsReady, new Promise((r) => setTimeout(r, 5_000))]);
	const c = await findCredentials(globalLogin);
	if (!c) {
		setLoginProblem("missing");
		throw new TractiveError("No Tractive login. Add it in a Location key's settings.");
	}
	if (loginProblem() === "missing") setLoginProblem(undefined);
	return c;
}

/** All the pets (and cats) on the account, cached for an hour. */
export async function listPets(): Promise<Pet[]> {
	const c = await creds();
	if (!pets || Date.now() - pets.at > PETS_TTL_MS) pets = { at: Date.now(), list: await client.pets(c) };
	return pets.list;
}

/** The first pet on the account, if the list has been fetched; "" otherwise. */
export function firstPetName(): string {
	return pets?.list[0]?.name ?? "";
}

/** A pet by name; "" means the first pet on the account. */
export async function findPet(name: string): Promise<Pet> {
	const list = await listPets();
	if (!name && list[0]) return list[0];
	const pet = list.find((p) => p.name.toLowerCase() === name.toLowerCase());
	if (!pet) throw new TractiveError(`No pet called ${name}. Found: ${list.map((p) => p.name).join(", ") || "none"}`);
	return pet;
}

/** The profile photo as a data URI, or undefined if there is none or it can't be fetched. */
export function photo(pet: Pet, log: (m: string) => void): Promise<string | undefined> {
	if (!pet.pictureId) return Promise.resolve(undefined);
	let p = photos.get(pet.pictureId);
	if (!p) {
		p = creds()
			.then((c) => client.picture(c, pet.pictureId!))
			.catch((e: unknown) => {
				log(`Photo for ${pet.name} not available: ${(e as Error).message}`);
				photos.delete(pet.pictureId!); // try again later
				return undefined;
			});
		photos.set(pet.pictureId, p);
	}
	return p;
}

function startOfToday(now = new Date()): number {
	const d = new Date(now);
	d.setHours(0, 0, 0, 0);
	return d.getTime() / 1000;
}

/** Longest a single fix counts for in the heatmap. */
const HEAT_MAX_S = 15 * 60;

/** Today's fixes, cached for a few minutes; undefined if Tractive can't give them. */
async function todaysHistory(c: Credentials, pet: Pet, force: boolean): Promise<{ at: number; day: number; fixes: Fix[] } | undefined> {
	const now = Date.now();
	const day = startOfToday();
	let h = history.get(pet.trackerId);
	if (force || !h || h.day !== day || now - h.at > HISTORY_TTL_MS) {
		try {
			h = { at: now, day, fixes: await client.positions(c, pet.trackerId, day, now / 1000) };
			history.set(pet.trackerId, h);
		} catch (e) {
			// Keep the last history for today, if any; the location still updates.
			if (!h || h.day !== day) h = undefined;
			if (!(e instanceof TractiveError)) throw e;
		}
	}
	return h;
}

/** Fetches what's needed for a reading. `force` skips the caches (a key press). */
export async function read(pet: Pet, force: boolean, property: Property | undefined, log: (m: string) => void = () => undefined): Promise<Omit<Reading, "name" | "photo" | "ageMin" | "updating">> {
	const c = await creds();
	const now = Date.now();

	let l = latest.get(pet.trackerId);
	if (force || !l || now - l.at > LATEST_TTL_MS) {
		l = { at: now, fix: await client.latest(c, pet.trackerId) };
		latest.set(pet.trackerId, l);
	}

	const day = startOfToday();
	const h = await todaysHistory(c, pet, force);

	const fixes = h?.fixes ?? [];
	const newestHistory = fixes.reduce<Fix | undefined>((a, f) => (!a || f.time > a.time ? f : a), undefined);
	const fix = [l.fix, newestHistory].filter((f): f is Fix => !!f).sort((a, b) => b.time - a.time)[0];
	if (!fix) throw new TractiveError(`No position for ${pet.name} yet`);

	const withLatest = l.fix && l.fix.time >= day && !fixes.some((f) => f.time === l.fix!.time) ? [...fixes, l.fix] : fixes;
	const sorted = [...withLatest].sort((a, b) => a.time - b.time);
	const proj = property?.projection ?? { lat0: fix.lat, lon0: fix.lon, kx: 111_320 * Math.cos((fix.lat * Math.PI) / 180), ky: 110_574 };
	const outdoor = sorted.filter((f) => !isWifi(f) && f.accuracy <= 25);
	const trail: Pt[] = outdoor.map((f) => toXY(proj, f.lat, f.lon));
	// Each outdoor fix counts for the time until the next fix of any kind (capped).
	const heat = outdoor.map((f) => {
		const next = sorted.find((g) => g.time > f.time);
		const until = next ? next.time : now / 1000;
		return { xy: toXY(proj, f.lat, f.lon), w: Math.max(5, Math.min(HEAT_MAX_S, until - f.time)) };
	});

	// Tracker off? From the health timeline (cached; never forced, as it changes only every few hours).
	let offSince: number | undefined;
	try {
		offSince = trackerOffSince(timelineOf(await readHealth(pet, false, log)), day, sorted);
	} catch (e) {
		log(`No health data for ${pet.name}, so no tracker-off check: ${(e as Error).message}`);
	}

	return {
		placement: property ? place(property, fix) : place(emptyProperty(proj, fix), fix),
		trackerOffSince: offSince,
		risk: property ? riskRun(property, sorted.length ? sorted : [fix]) : undefined,
		heat,
		todayM: h ? distanceCovered(withLatest, distanceModeSetting) : undefined,
		fixTime: fix.time,
		trail,
	};
}

const health = new Map<string, { at: number; data: HealthOverview }>();
const trackers = new Map<string, { at: number; data: TrackerStatus }>();
const HEALTH_TTL_MS = 5 * 60_000;
const TRACKER_TTL_MS = 2 * 60_000;
let loggedHealth = new Set<string>();

/** Health overview, cached for 5 minutes. The raw reply is logged once per pet per session. */
export async function readHealth(pet: Pet, force: boolean, log: (m: string) => void): Promise<HealthOverview> {
	const h = health.get(pet.petId);
	if (!force && h && Date.now() - h.at < HEALTH_TTL_MS) return h.data;
	const data = await client.healthOverview(await creds(), pet.petId);
	health.set(pet.petId, { at: Date.now(), data });
	await dayLog.recordHealth(pet.petId, toHealth(data as Record<string, unknown>)).catch((e: unknown) => log(`Couldn't record ${pet.name}'s day: ${(e as Error).message}`));
	if (!loggedHealth.has(pet.petId)) {
		loggedHealth.add(pet.petId);
		log(`Health overview for ${pet.name}: ${JSON.stringify(data)}`);
	}
	return data;
}

/** What each day came to, for the weekly charts. */
export const dayLog = new History();

/** The way of working out distance that's set for all keys. */
export function currentDistanceMode(): DistanceMode {
	return distanceModeSetting;
}

/** Fixes can reach Tractive late, so a day's distance is only settled some hours after it ends. */
const SETTLED_MS = 6 * 3600_000;

/**
 * Works out the distance for today and, for the week, any earlier day not settled yet, and records
 * them. Tractive keeps old fixes, so unlike activity and sleep this can fill in past days.
 */
export async function readDistances(pet: Pet, week: boolean, force: boolean): Promise<void> {
	const c = await creds();
	await dayLog.load();
	const now = new Date();
	const days = lastWeek(now);
	const today = days.pop()!;
	const found: Record<string, DayRecord> = {};
	const sum = (fixes: Fix[], final: boolean): DayRecord => ({
		distance: { app: distanceCovered(fixes, "app"), smoothed: distanceCovered(fixes, "smoothed"), fixes: fixes.length, final },
	});

	if (week) {
		const known = dayLog.days(pet.petId);
		const wanted = days
			.map((d, i) => ({ ...d, end: (days[i + 1] ?? today).start }))
			.map((d) => ({ ...d, settled: now.getTime() - d.end.getTime() >= SETTLED_MS }))
			.filter((d) => !known[d.key]?.distance || (!known[d.key]!.distance!.final && (d.settled || force)));
		if (wanted.length) {
			const fixes = await client.positions(c, pet.trackerId, wanted[0]!.start.getTime() / 1000, wanted.at(-1)!.end.getTime() / 1000);
			for (const d of wanted) {
				const mine = fixes.filter((f) => f.time >= d.start.getTime() / 1000 && f.time < d.end.getTime() / 1000);
				found[d.key] = sum(mine, d.settled);
			}
		}
	}
	const h = await todaysHistory(c, pet, force);
	if (h) found[today.key] = sum(h.fixes, false);
	else if (!week) throw new TractiveError(`No distance for ${pet.name} just now`);
	await dayLog.merge(pet.petId, found);
}

const RECORD_EVERY_MS = 10 * 60_000;

/**
 * Tractive only ever gives today's activity and sleep, so read them regularly for every pet,
 * whichever keys are showing: a day that isn't recorded can't be charted later.
 */
export function startRecording(log: (m: string) => void): void {
	dayLog.setLog(log);
	const record = async () => {
		if (loginProblem()) return;
		for (const pet of await listPets()) await readHealth(pet, false, log).catch((e: unknown) => log(`Couldn't read ${pet.name}'s day: ${(e as Error).message}`));
	};
	const run = () => void record().catch((e: unknown) => log(`Couldn't record the day: ${(e as Error).message}`));
	run();
	setInterval(run, RECORD_EVERY_MS);
}

/** Battery and power state, cached for 2 minutes. */
export async function readTracker(pet: Pet, force: boolean): Promise<TrackerStatus> {
	const c = trackers.get(pet.trackerId);
	if (!force && c && Date.now() - c.at < TRACKER_TTL_MS) return c.data;
	const data = await client.tracker(await creds(), pet.trackerId);
	trackers.set(pet.trackerId, { at: Date.now(), data });
	return data;
}

export async function trackerCommand(pet: Pet, command: "led_control" | "buzzer_control" | "live_tracking", on: boolean): Promise<{ pending?: boolean }> {
	return client.command(await creds(), pet.trackerId, command, on);
}

/** For tests. */
export function resetHealthLog(): void {
	loggedHealth = new Set();
}

/** A property with no zones, centred on a point: keeps several pets on one projection. */
export function blankProperty(lat: number, lon: number): Property {
	const projection = { lat0: lat, lon0: lon, kx: 111_320 * Math.cos((lat * Math.PI) / 180), ky: 110_574 };
	return emptyProperty(projection, { lat, lon, time: 0, accuracy: 0, sensor: "GPS" });
}

/** No zones at all: everything is "away" unless it's the home Wi-Fi. */
function emptyProperty(projection: Property["projection"], fix: Fix): Property {
	const c = toXY(projection, fix.lat, fix.lon);
	return { projection, boundary: [], boundaryDraw: [], bounds: [c[0] - 100, c[1] - 100, c[0] + 100, c[1] + 100], gates: [], areas: [] };
}
