import { describe, expect, it, vi } from "vitest";

vi.mock("../src/pets", () => ({ creds: vi.fn(), tractiveClient: vi.fn() }));

import { trackerOffSince } from "../src/tracker";
import type { Fix } from "../src/geo";
import { applyMessage, expect as expectLive, liveState, secondsLeft } from "../src/live";
import { PET_COLOURS, renderPack } from "../src/render";

const day = 1_800_000_000;
const gps = (t: number): Fix => ({ lat: 54, lon: -4, time: day + t, accuracy: 3, sensor: "GPS" });
const wifi = (t: number): Fix => ({ lat: 54, lon: -4, time: day + t, accuracy: 30, sensor: "KNOWN_WIFI" });

describe("tracker off", () => {
	const segs = [
		{ startOffsetSeconds: 0, durationSeconds: 600, state: "SLEEP" },
		{ startOffsetSeconds: 600, durationSeconds: 300, state: "OFF_PET" },
		{ startOffsetSeconds: 900, durationSeconds: 300, state: "OFF_PET" },
	];
	it("is off from the start of the last OFF_PET stretch", () => {
		expect(trackerOffSince(segs, day, [])).toBe(day + 600);
	});
	it("is on when the timeline ends in another state", () => {
		expect(trackerOffSince([...segs, { startOffsetSeconds: 1200, durationSeconds: 60, state: "REST" }], day, [])).toBeUndefined();
		expect(trackerOffSince(undefined, day, [])).toBeUndefined();
	});
	it("a later outdoor GPS fix clears it; a Wi-Fi fix doesn't", () => {
		expect(trackerOffSince(segs, day, [gps(5000)])).toBeUndefined();
		expect(trackerOffSince(segs, day, [wifi(5000)])).toBe(day + 600);
		expect(trackerOffSince(segs, day, [gps(1250)])).toBe(day + 600);
	});
});

describe("live mode", () => {
	it("follows the channel, keeping a pending command until confirmed", () => {
		expect(liveState("T1").active).toBeUndefined();
		applyMessage({ message: "tracker_status", tracker_id: "T1", live_tracking: { active: true, remaining: 300 } }, 1000);
		expect(liveState("T1")).toMatchObject({ active: true, remaining: 300 });
		expect(secondsLeft(liveState("T1"), 61_000)).toBe(240);
		expectLive("T1", false);
		expect(applyMessage({ tracker_id: "T1", live_tracking: { active: true, pending: true } })).toBeUndefined();
		expect(liveState("T1").active).toBe(false);
		applyMessage({ tracker_id: "T1", live_tracking: { active: false } });
		expect(liveState("T1")).toMatchObject({ active: false, pending: false });
	});
	it("ignores messages without a tracker or switch", () => {
		expect(applyMessage({ message: "health_overview" })).toBeUndefined();
	});
});

describe("all pets map", () => {
	const reading = (x: number, level: "ok" | "alert", off?: number) => ({
		placement: { label: "Lawn", level, inside: true, boundaryM: 10, near: [], xy: [x, 0] as [number, number] },
		fixTime: day,
		trail: [[0, 0], [x, 0]] as [number, number][],
		trackerOffSince: off,
	});
	it("draws each pet in its colour, with its initial", () => {
		const svg = renderPack(
			[
				{ name: "Rex", colour: PET_COLOURS[0]!, reading: reading(10, "ok") },
				{ name: "Luna", colour: PET_COLOURS[1]!, reading: reading(-10, "alert", day) },
			],
			"key",
			undefined,
		);
		expect(svg).toContain(PET_COLOURS[0]);
		expect(svg).toContain(PET_COLOURS[1]);
		expect(svg).toContain(">R<");
		expect(svg).toContain(">L<");
		expect(svg).toContain("Luna !");
		expect(svg).toContain('stroke="#FF2D2D" stroke-width="3"');
	});
});
