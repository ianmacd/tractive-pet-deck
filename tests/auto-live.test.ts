import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** One Tractive account, as every Stream Deck sees it: commands in, channel messages out. */
const { command } = vi.hoisted(() => ({ command: vi.fn(async (_id: string, _on: boolean) => ({ pending: true })) }));
vi.mock("../src/pets", () => ({
	creds: vi.fn(async () => ({})),
	listPets: vi.fn(async () => []),
	propertyFor: vi.fn(),
	read: vi.fn(),
	tractiveClient: () => ({
		// A channel that opens and stays silent; the tests deliver messages themselves.
		async *channel(_c: unknown, signal: AbortSignal, onOpen: () => void) {
			onOpen();
			await new Promise<void>((r) => signal.addEventListener("abort", () => r()));
		},
	}),
	trackerCommand: (pet: { trackerId: string }, _c: string, on: boolean) => command(pet.trackerId, on),
}));

import { Watcher, autoLiveMode } from "../src/auto-live";
import { type Fix, type Level, lastOkTime } from "../src/geo";
import { fromGeoJson } from "../src/geo-source";

const T0 = 1_800_000_000;
const min = (n: number) => T0 + n * 60;

describe("settings", () => {
	it("are off unless set", () => {
		expect(autoLiveMode(undefined)).toBe("off");
		expect(autoLiveMode("amber")).toBe("amber");
		expect(autoLiveMode("x")).toBe("off");
	});
});

describe("lastOkTime", () => {
	const m = 1 / 110_574;
	const box = [[-0.01, 54 - 100 * m], [0.01, 54 - 100 * m], [0.01, 54 + 100 * m], [-0.01, 54 + 100 * m], [-0.01, 54 - 100 * m]];
	const prop = fromGeoJson({ features: [{ type: "Feature", properties: { role: "boundary" }, geometry: { type: "Polygon", coordinates: [box] } }] });
	const fix = (y: number, time: number): Fix => ({ lat: 54 + y * m, lon: 0, time, accuracy: 3, sensor: "GPS" });
	it("finds the latest fix clear of the boundary", () => {
		expect(lastOkTime(prop, [fix(98, 1), fix(0, 2), fix(97, 3), fix(110, 4)])).toBe(2);
		expect(lastOkTime(prop, [fix(98, 1)])).toBeUndefined();
	});
});

describe("Watcher", () => {
	const decide = (w: Watcher, level: Level, at: number, extra = {}, mode: "red" | "amber" = "amber") => w.observe({ level, fixTime: at, ...extra }, mode, at);
	/** Why Live mode starts, or undefined if it doesn't. */
	const see = (...a: Parameters<typeof decide>) => {
		const d = decide(...a);
		return d.start ? d.why : undefined;
	};

	it("starts at once on red and on amber", () => {
		expect(see(new Watcher(), "alert", min(0))).toBe("red");
		expect(see(new Watcher(), "warn", min(0))).toBe("amber");
	});
	it("leaves amber alone when set to red only, or with the tracker off", () => {
		expect(see(new Watcher(), "warn", min(9), {}, "red")).toBeUndefined();
		expect(see(new Watcher(), "warn", min(9), { trackerOffSince: 1 })).toBeUndefined();
	});
	it("ignores old fixes", () => {
		expect(new Watcher().observe({ level: "alert", fixTime: min(0) }, "amber", min(31))).toEqual({ start: false, why: "the fix is too old" });
		expect(new Watcher().observe({ level: "warn", fixTime: min(0) }, "amber", min(11))).toEqual({ start: false, why: "the fix is too old" });
	});
	it("stays stopped through GPS wobble, until red or 5 clear minutes", () => {
		const held = () => {
			const w = new Watcher();
			see(w, "warn", min(0));
			w.stopped();
			return w;
		};
		const a = held();
		expect(decide(a, "warn", min(5))).toEqual({ start: false, why: "someone stopped it" });
		see(a, "ok", min(6));
		see(a, "warn", min(7));
		expect(see(a, "warn", min(10))).toBeUndefined();
		expect(see(a, "alert", min(11))).toBe("red");

		const b = held();
		see(b, "ok", min(6));
		expect(see(b, "warn", min(11))).toBe("amber");

		// The clear spell can also turn up later, in the history.
		expect(see(held(), "warn", min(11), { lastOk: min(6) })).toBe("amber");
	});
	it("a stop while red holds while red", () => {
		const w = new Watcher();
		see(w, "alert", min(0));
		w.stopped();
		expect(see(w, "alert", min(5))).toBeUndefined();
	});
	it("a stop while all is well doesn't count against later trouble", () => {
		const w = new Watcher();
		see(w, "ok", min(0));
		w.stopped();
		expect(see(w, "alert", min(1))).toBe("red");
	});
	it("starts at most 3 times per spell of amber, but keeps going on red", () => {
		const w = new Watcher();
		see(w, "warn", min(0));
		let starts = 0;
		for (let i = 1; i < 60; i++) if (see(w, "warn", min(i))) (starts++, w.started(min(i)));
		expect(starts).toBe(3);
		expect(see(w, "alert", min(60))).toBe("red");
	});
});

describe("two Stream Decks on one account", () => {
	type Deck = { auto: typeof import("../src/auto-live"); live: typeof import("../src/live") };
	const pet = { petId: "p", name: "Rex", trackerId: "T" };
	let decks: Deck[] = [];
	const flush = () => vi.advanceTimersByTimeAsync(0);
	const tell = (m: object) => {
		for (const d of decks) d.live.deliver({ tracker_id: "T", ...m });
	};
	const seen = (d: Deck, level: Level) => {
		const t = Date.now() / 1000;
		d.auto.consider(pet, { fixTime: t, placement: { level, label: "Lawn", detail: "at the boundary" } } as never);
	};

	beforeEach(async () => {
		vi.useFakeTimers({ now: T0 * 1000 });
		command.mockClear();
		decks = [];
		for (let i = 0; i < 2; i++) {
			vi.resetModules(); // each deck runs its own copy of the plugin
			const d = { auto: await import("../src/auto-live"), live: await import("../src/live") };
			d.auto.setAutoLive("amber", () => undefined);
			decks.push(d);
		}
		await flush();
		tell({ live_tracking: { active: false } });
	});
	afterEach(() => {
		for (const d of decks) d.auto.setAutoLive("off", () => undefined);
		vi.useRealTimers();
	});

	it("both seeing trouble at once only ever ask for on", async () => {
		for (const d of decks) seen(d, "alert");
		await flush();
		expect(command.mock.calls).toEqual([["T", true], ["T", true]]);
		tell({ live_tracking: { active: true, remaining: 300 } });
		await vi.advanceTimersByTimeAsync(90_000);
		for (const d of decks) seen(d, "alert");
		await flush();
		expect(command).toHaveBeenCalledTimes(2);
	});

	it("the second deck leaves it alone once the first has started it, also when the dog is clear", async () => {
		seen(decks[0]!, "alert");
		await flush();
		tell({ live_tracking: { active: false, pending: true } });
		tell({ live_tracking: { active: true, remaining: 300 } });
		seen(decks[1]!, "alert");
		seen(decks[1]!, "ok");
		await flush();
		expect(command.mock.calls).toEqual([["T", true]]);
	});

	it("a press on the second deck just as the first starts it doesn't stop it", async () => {
		seen(decks[0]!, "alert");
		await flush();
		tell({ live_tracking: { active: true, remaining: 300 } });
		await vi.advanceTimersByTimeAsync(1_000);
		expect(decks.map((d) => d.live.pressMeans("T"))).toEqual(["nothing", "nothing"]);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(decks.map((d) => d.live.pressMeans("T"))).toEqual(["off", "off"]);
	});

	it("a stop on one deck isn't undone by the other", async () => {
		for (const d of decks) seen(d, "warn");
		await flush();
		tell({ live_tracking: { active: true, remaining: 300 } });
		await vi.advanceTimersByTimeAsync(60_000);
		decks[0]!.live.expect("T", false);
		tell({ live_tracking: { active: false } });
		command.mockClear();
		await vi.advanceTimersByTimeAsync(240_000);
		for (const d of decks) seen(d, "warn");
		await flush();
		expect(command).not.toHaveBeenCalled();
		for (const d of decks) seen(d, "alert");
		await flush();
		expect(command.mock.calls).toEqual([["T", true], ["T", true]]);
	});

	it("logs each decision once, until it changes", async () => {
		const log = vi.fn();
		const d = decks[0]!;
		d.auto.setAutoLive("amber", log);
		const said = () => log.mock.calls.map(([m]) => m as string).filter((m) => m.includes("fix "));
		seen(d, "ok");
		seen(d, "ok");
		seen(d, "warn");
		await flush();
		tell({ live_tracking: { active: true, remaining: 300 } });
		seen(d, "warn");
		tell({ live_tracking: { active: false } });
		seen(d, "warn");
		seen(d, "warn");
		expect(said()).toEqual([
			"Rex: clear, Lawn (at the boundary), fix 0 s old; all well",
			"Rex: amber, Lawn (at the boundary), fix 0 s old; starting Live mode",
			"Rex: amber, Lawn (at the boundary), fix 0 s old; Live mode is already on or starting",
			"Rex: amber, Lawn (at the boundary), fix 0 s old; not starting Live mode: someone stopped it",
		]);
	});

	it("starts again when it ran out and the pet is still out", async () => {
		seen(decks[0]!, "alert");
		await flush();
		tell({ live_tracking: { active: true, remaining: 300 } });
		await vi.advanceTimersByTimeAsync(300_000);
		tell({ live_tracking: { active: false } });
		seen(decks[1]!, "alert");
		await flush();
		expect(command).toHaveBeenCalledTimes(2);
	});

	it("doesn't trust an old 'on' after the channel reconnects", async () => {
		tell({ live_tracking: { active: true, remaining: 300 } });
		const d = decks[1]!;
		expect(d.live.surelyLive("T")).toBe(true);
		d.live.setChannel(false);
		expect(d.live.surelyLive("T")).toBe(false);
		d.live.setChannel(true);
		seen(d, "alert");
		await flush();
		expect(command.mock.calls).toEqual([["T", true]]);
	});
});
