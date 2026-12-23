import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { toHealth } from "../src/health-render";
import { type DayRecord, History, dayKey, dayStart, lastWeek, recordOf } from "../src/history";
import { weekAverage, weekDetail, weekKeyBody, weekOf } from "../src/week-render";

const now = new Date(2026, 11, 22, 20, 10);
const at = (h: number, m = 0, day = 22) => new Date(2026, 11, day, h, m);
const reply = (synced: Date, minutes = 250) =>
	toHealth({
		activityDataSyncedAt: synced.toISOString(),
		activity: { minutesActive: minutes, minutesGoal: 200 },
		sleep: { minutesDaySleep: 211, minutesNightSleep: 513, minutesCalm: 0 },
		restingHeartRate: { status: "NORMAL", dayOffset: 0 },
		restingRespiratoryRate: { status: "NORMAL", dayOffset: -1 },
		stateTimeline: { segments: [[0, 43440, "SLEEP"], [43440, 15000, "ACTIVE"], [58440, 600, "OFF_PET"], [59040, 3600, "REST"]].map(([startOffsetSeconds, durationSeconds, state]) => ({ startOffsetSeconds, durationSeconds, state })) },
	});
const tmp = async () => path.join(await mkdtemp(path.join(os.tmpdir(), "week-")), "sub", "history.json");

describe("recordOf", () => {
	it("takes the day's totals, and awake time from the timeline without tracker-off time", () => {
		expect(recordOf(reply(at(17, 31)), now)).toMatchObject({ active: 250, goal: 200, night: 513, day: 211, awake: 310, until: 62640, heart: { status: "NORMAL" }, breathing: undefined });
	});
	it("doesn't take yesterday's sync for today", () => {
		expect(recordOf(reply(at(23, 50, 21)), at(0, 5))).toBeUndefined();
		expect(recordOf(toHealth({ activity: { minutesActive: 5, minutesGoal: 200 } }), now)).toBeUndefined();
	});
});

describe("History", () => {
	it("keeps the latest sync of each day, across restarts", async () => {
		const file = await tmp();
		const a = new History(file);
		await a.recordHealth("p", reply(at(17), 200), at(17, 5));
		await a.recordHealth("p", reply(at(20), 250), at(20, 5));
		await a.recordHealth("p", reply(at(17), 200), at(20, 6));
		await a.merge("p", { "2026-12-22": { distance: { app: 1, smoothed: 1, fixes: 3, final: false } } });
		const b = new History(file);
		await b.load();
		expect(b.days("p")["2026-12-22"]).toMatchObject({ active: 250, distance: { app: 1 } });
	});
	it("sets an unreadable file aside instead of writing over it", async () => {
		const file = await tmp();
		await new History(file).merge("p", { "2026-12-21": { active: 1 } });
		await writeFile(file, "{ broken");
		await new History(file).merge("p", { "2026-12-22": { active: 2 } });
		expect(JSON.parse(await readFile(file, "utf8")).pets.p).toEqual({ "2026-12-22": { active: 2 } });
		expect((await readdir(path.dirname(file))).some((f) => f.includes("unreadable"))).toBe(true);
	});
});

describe("the week", () => {
	it("is seven calendar days ending today, across a clock change", () => {
		expect(lastWeek(now).map((d) => d.key)).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
		expect(lastWeek(new Date(2026, 2, 31, 12)).map((d) => d.start.getHours())).toEqual([0, 0, 0, 0, 0, 0, 0]);
		expect(dayKey(dayStart(new Date(2026, 0, 1), 1))).toBe("2025-12-31");
	});
	const days: Record<string, DayRecord> = {
		"2026-12-19": { active: 100, goal: 200, until: 9 * 3600 },
		"2026-12-20": { active: 220, goal: 200, until: 80000 },
		"2026-12-21": { active: 180, goal: 200, until: 80000 },
		"2026-12-22": { active: 50, goal: 200, until: 30000 },
	};
	it("averages full days only", () => {
		const w = weekOf(days, "active", "app", now);
		expect(w.map((d) => d.partial && d.value !== undefined)).toEqual([false, false, false, true, false, false, false]);
		expect(w.map((d) => d.label).join("")).toBe("WTFSSMT");
		expect(weekAverage(w)).toBe(200);
		expect(weekDetail("active", w)).toBe("Average 200 min, today 50 min, goal met on 1 of 4 days");
	});
	it("treats a day without fixes as no data, not 0 km", () => {
		const w = weekOf({ "2026-12-20": { distance: { app: 0, smoothed: 0, fixes: 0, final: true } }, "2026-12-21": { distance: { app: 5000, smoothed: 4000, fixes: 9, final: true } } }, "distance", "smoothed", now);
		expect(w[4]!.value).toBeUndefined();
		expect(w[5]!.value).toBe(4000);
	});
	it("scales to the largest, and draws the goal only when it fits", () => {
		const svg = weekKeyBody("T", "active", weekOf(days, "active", "app", now));
		expect(svg).toContain("stroke-dasharray");
		expect(svg).toContain(" 48.0H"); // the largest bar reaches the top
		expect(weekKeyBody("T", "active", weekOf({ "2026-12-22": { active: 50, goal: 200 } }, "active", "app", now))).not.toContain("stroke-dasharray");
		expect(weekKeyBody("T", "active", weekOf({}, "active", "app", now))).toContain("Not enough data");
	});
});

describe("readDistances", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("fills in past days in one request, then only asks for today", async () => {
		const file = await tmp();
		vi.stubEnv("APPDATA", path.dirname(path.dirname(file)));
		vi.stubEnv("TRACTIVE_EMAIL", "someone@example.com");
		vi.stubEnv("TRACTIVE_PASSWORD", "test");
		const asked: URL[] = [];
		vi.stubGlobal("fetch", async (url: URL) => {
			if (url.pathname.endsWith("auth/token")) return Response.json({ user_id: "u", access_token: "t", expires_at: 9e9 });
			asked.push(url);
			const from = Number(url.searchParams.get("time_from"));
			const to = Number(url.searchParams.get("time_to"));
			// Every hour the pet is about 111 m further north.
			const seg = [];
			for (let s = from; s < to; s += 3600) seg.push({ time: s, latlong: [50 + s / 3600 / 1000 - 495, 4], pos_uncertainty: 5, sensor_used: "GPS" });
			return Response.json([seg]);
		});
		vi.resetModules();
		const pets = await import("../src/pets");
		pets.setGlobalLogin({});
		pets.setRequestSpacing(0);
		const pet = { petId: "p", name: "Rex", trackerId: "T" };
		await pets.readDistances(pet, true, false);
		expect(asked).toHaveLength(2);
		const days = pets.dayLog.days("p");
		const past = lastWeek(new Date()).slice(0, 5);
		for (const d of past) expect(days[d.key]!.distance).toMatchObject({ final: true });
		expect(days[past[1]!.key]!.distance!.app).toBeGreaterThan(2000);
		expect(days[past[1]!.key]!.distance!.app).toBeLessThan(3000);
		await pets.readDistances(pet, true, false);
		expect(asked).toHaveLength(2);
	});
});
