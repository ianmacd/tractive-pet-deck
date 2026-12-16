import { describe, expect, it } from "vitest";

import { PAGES, grade, healthKeyBody, progressColour, toHealth } from "../src/health-render";

describe("toHealth", () => {
	it("reads the overview Tractive sends", () => {
		const h = toHealth({
			activity: { minutesGoal: 140, minutesActive: 98 },
			sleep: { minutesDaySleep: 100, minutesNightSleep: 300, minutesCalm: 122 },
			restingHeartRate: { status: "ELEVATED", dayOffset: 0 },
			bark: { status: "NORMAL", dayOffset: -1 },
		});
		expect(h.activity).toEqual({ minutes: 98, goal: 140 });
		expect(h.sleep).toEqual({ night: 300, day: 100, calm: 122 });
		expect(h.heart).toMatchObject({ status: "ELEVATED", yesterday: false });
		expect(h.bark.yesterday).toBe(true);
		expect(h.scratch).toEqual({});
	});
	it("picks up a number if there is one", () => {
		expect(toHealth({ restingHeartRate: { status: "NORMAL", value: 68 } }).heart.value).toBe(68);
	});
});

describe("grade", () => {
	it("grades the statuses", () => {
		expect(grade("heart", { status: "NORMAL" }).grade).toBe("good");
		expect(grade("heart", { status: "ELEVATED" }).grade).toBe("bad");
		expect(grade("heart", { status: "NOT_ENOUGH_DATA_TODAY" }).grade).toBe("none");
		expect(grade("scratch", { status: "OCCASIONAL" })).toEqual({ grade: "watch", word: "Occasional" });
		expect(grade("scratch", { status: "INFREQUENT" }).grade).toBe("good");
		expect(grade("bark", {}).grade).toBe("none");
	});
});


describe("real replies", () => {
	it("treats a baseline still being learnt as no data yet", () => {
		expect(grade("heart", { status: "CALCULATING_BASELINE" })).toEqual({ grade: "none", word: "Learning normal" });
	});
	it("reads the state timeline and sync time", () => {
		const h = toHealth({ activityDataSyncedAt: "2026-12-15T18:17:36.576559997Z", stateTimeline: { segments: [{ startOffsetSeconds: 0, durationSeconds: 1200, state: "REST" }] } });
		expect(h.timeline).toEqual([{ start: 0, duration: 1200, state: "REST" }]);
		expect(Math.floor(h.syncedAt!)).toBe(Date.UTC(2026, 11, 15, 18, 17, 36) / 1000);
		expect(toHealth({ stateTimeline: null }).timeline).toBeUndefined();
	});
});

describe("pages", () => {
	it("draws a single page without page dots", () => {
		const svg = healthKeyBody({ kind: "ok", name: "T", health: toHealth({}) }, ["activity"], 0);
		expect(svg).not.toContain('cy="137"');
	});
	it("goes from red to green", () => {
		expect(progressColour(0)).toMatch(/^#e[0-9a-f]/);
		expect(progressColour(1)).toMatch(/^#[0-9a-f]{2}e/);
		expect(PAGES).toContain("bark");
	});
});

import { batteryLine, editionName, splitFirmware } from "../src/health-render";

describe("after midnight and tracker details", () => {
	it("treats NOT_SYNCED_YET as no data (grey), not a warning", () => {
		for (const k of ["heart", "breathing", "scratch", "bark"] as const) expect(grade(k, { status: "NOT_SYNCED_YET" })).toEqual({ grade: "none", word: "Not synced yet" });
		expect(grade("heart", { status: "NOT_SOMETHING_NEW" }).grade).toBe("none");
	});
	it("describes the battery", () => {
		expect(batteryLine({ percent: 100, charging: false, powerSaving: true, batteryState: "FULL" })).toBe("full · power saving");
		expect(batteryLine({ percent: 59, charging: false, powerSaving: true, batteryState: "REGULAR" })).toBe("power saving");
		expect(batteryLine({ percent: 72, charging: true, powerSaving: true })).toBe("charging");
		expect(batteryLine({ percent: 12, charging: false, powerSaving: false, batteryState: "LOW" })).toBe("low");
	});
	it("splits the firmware version", () => {
		expect(splitFirmware("012.222-TRV6-011-93df3c")).toEqual({ version: "012.222", build: "TRV6-011-93df3c" });
		expect(editionName("BROWN-LINES")).toBe("Brown lines");
	});
});
