import { describe, expect, it } from "vitest";

import { RequestQueue } from "../src/tractive";

describe("request queue", () => {
	it("spaces requests out, however many ask at once", async () => {
		let now = 0;
		const starts: number[] = [];
		const q = new RequestQueue(2000, () => now, async (ms) => {
			now += ms;
		});
		await Promise.all([1, 2, 3, 4].map(() => q.turn().then(() => starts.push(now))));
		expect(starts).toEqual([0, 2000, 4000, 6000]);
	});
	it("pauses everyone after a 429", async () => {
		let now = 0;
		const q = new RequestQueue(2000, () => now, async (ms) => {
			now += ms;
		});
		await q.turn();
		q.pause(10_000);
		await q.turn();
		expect(now).toBe(10_000);
	});
});

import { spacingFrom } from "../src/tractive";

describe("request gap setting", () => {
	it("defaults to 1000 ms; 0 means no delay", async () => {
		expect(spacingFrom(undefined)).toBe(1000);
		expect(spacingFrom("")).toBe(1000);
		expect(spacingFrom("abc")).toBe(1000);
		expect(spacingFrom("0")).toBe(0);
		expect(spacingFrom(500)).toBe(500);
		let now = 0;
		const q = new RequestQueue(2000, () => now, async (ms) => {
			now += ms;
		});
		q.setSpacing(0);
		await Promise.all([q.turn(), q.turn(), q.turn()]);
		expect(now).toBe(0);
	});
});
