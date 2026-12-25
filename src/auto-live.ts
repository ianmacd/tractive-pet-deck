/**
 * Starts Live mode by itself when a pet is red, or amber too if set so. There's no wait on amber:
 * outside Live mode the next fix may be many minutes away, and Live mode is the quickest way to
 * find out whether the pet is lingering or just passing.
 *
 * Several Stream Decks may watch the same pets on one account, so:
 * - this only ever sends "on", which does no harm twice; it never sends "off". Tractive ends Live
 *   mode by itself.
 * - when someone stops Live mode (on any device: the push channel says so), it isn't started again
 *   until the pet has been clear for a while, or gets into worse trouble.
 */
import type { Level } from "./geo";
import { expect, liveState, surelyLive, watch } from "./live";
import { loginProblem } from "./login";
import { listPets, propertyFor, read, trackerCommand } from "./pets";
import type { Pet } from "./tractive";

export type AutoLiveMode = "off" | "red" | "amber";

/** With the feature on, every pet is checked this often, whichever keys are showing. */
const CHECK_EVERY_MS = 60_000;
/** Older fixes than these say too little about now. */
const FRESH_RED_S = 30 * 60;
const FRESH_AMBER_S = 10 * 60;
/** Trouble is over once a pet has been clear this long; less may be GPS wobble along the edge. */
const CLEAR_S = 5 * 60;
/** Wait before asking again, when Live mode didn't start or ran out. */
const AGAIN_RED_S = 60;
const AGAIN_AMBER_S = 3 * 60;
/** A pet asleep by the fence shouldn't flatten its battery: starts per spell of amber. */
const MAX_AMBER_STARTS = 3;

export function autoLiveMode(v: unknown): AutoLiveMode {
	return v === "red" || v === "amber" ? v : "off";
}

export type Observation = {
	level: Level;
	/** Unix seconds of the latest fix. */
	fixTime: number;
	/** Unix seconds of the latest fix where all was well. */
	lastOk?: number;
	trackerOffSince?: number;
};

/** Whether to start Live mode, and why or why not, for the log. */
export type Decision = { start: boolean; why: string };

const no = (why: string): Decision => ({ start: false, why });

/** One pet's spell of trouble, and what's been done about it. All times are Unix seconds. */
export class Watcher {
	private lastTrouble: number | undefined;
	private level: Level = "ok";
	/** The level at which someone stopped Live mode. */
	private stoppedAt: Level | undefined;
	private lastStart = -Infinity;
	private amberStarts = 0;

	/** Someone switched Live mode off. Only matters during a spell of trouble. */
	stopped(): void {
		if (this.lastTrouble !== undefined) this.stoppedAt = this.level;
	}

	/** Live mode was asked for. */
	started(now: number): void {
		this.lastStart = now;
		if (this.level === "warn") this.amberStarts++;
	}

	/** Takes in a reading and decides whether Live mode should start now. */
	observe(o: Observation, mode: AutoLiveMode, now: number): Decision {
		if (o.level === "ok") {
			if (this.lastTrouble !== undefined && o.fixTime - this.lastTrouble >= CLEAR_S) this.over();
			return no("all well");
		}
		// A new spell, if the pet was clear for long enough in between.
		if (this.lastTrouble !== undefined && o.lastOk !== undefined && o.lastOk - this.lastTrouble >= CLEAR_S) this.over();
		this.lastTrouble = o.fixTime;
		if (this.stoppedAt === "warn" && o.level === "alert") this.stoppedAt = undefined;
		this.level = o.level;

		if (mode === "off") return no("automatic start is off");
		if (this.stoppedAt) return no("someone stopped it");
		const age = now - o.fixTime;
		const sinceStart = now - this.lastStart;
		if (o.level === "alert") {
			if (age > FRESH_RED_S) return no("the fix is too old");
			return sinceStart < AGAIN_RED_S ? no("asked a moment ago") : { start: true, why: "red" };
		}
		// The key is purple, not amber, with the tracker off the pet.
		if (mode !== "amber") return no("set to red only");
		if (o.trackerOffSince) return no("the tracker is off the pet");
		if (age > FRESH_AMBER_S) return no("the fix is too old");
		if (sinceStart < AGAIN_AMBER_S) return no("asked a moment ago");
		if (this.amberStarts >= MAX_AMBER_STARTS) return no(`already started ${MAX_AMBER_STARTS} times`);
		return { start: true, why: "amber" };
	}

	private over(): void {
		this.lastTrouble = undefined;
		this.level = "ok";
		this.stoppedAt = undefined;
		this.amberStarts = 0;
	}
}

let mode: AutoLiveMode = "off";
let log: (m: string) => void = () => undefined;
let timer: NodeJS.Timeout | undefined;
let unwatch: (() => void) | undefined;
const watchers = new Map<string, Watcher>();
const stops = new Map<string, number>();
const sending = new Set<string>();
/** The last decision logged for each tracker: only changes are logged. */
const logged = new Map<string, string>();

function watcher(trackerId: string): Watcher {
	let w = watchers.get(trackerId);
	if (!w) watchers.set(trackerId, (w = new Watcher()));
	return w;
}

/** Applies the settings; while the feature is on, checks every pet and listens to the channel. */
export function setAutoLive(modeSetting: unknown, logger: (m: string) => void): void {
	log = logger;
	mode = autoLiveMode(modeSetting);
	if (mode !== "off" && !timer) {
		unwatch = watch((id, s) => {
			// The state is repeated in every message: act on each stop once.
			if (s.stoppedAt === undefined || stops.get(id) === s.stoppedAt) return;
			stops.set(id, s.stoppedAt);
			watcher(id).stopped();
		}, log);
		timer = setInterval(() => void checkAll(), CHECK_EVERY_MS);
		void checkAll();
	} else if (mode === "off" && timer) {
		clearInterval(timer);
		timer = undefined;
		unwatch?.();
		unwatch = undefined;
		watchers.clear();
		logged.clear();
	}
}

async function checkAll(): Promise<void> {
	if (loginProblem()) return;
	try {
		for (const pet of await listPets()) {
			try {
				consider(pet, await read(pet, false, await propertyFor(pet, log), log));
			} catch (e) {
				log(`Couldn't check ${pet.name}: ${(e as Error).message}`);
			}
		}
	} catch (e) {
		log(`Couldn't check the pets: ${(e as Error).message}`);
	}
}

const LEVEL_NAME: Record<Level, string> = { ok: "clear", warn: "amber", alert: "red" };

type Reading = Awaited<ReturnType<typeof read>>;

/** Starts Live mode if this reading calls for it. */
export function consider(pet: Pet, r: Pick<Reading, "placement" | "fixTime" | "lastOk" | "trackerOffSince">): void {
	if (mode === "off") return;
	const w = watcher(pet.trackerId);
	const now = Date.now() / 1000;
	const d = w.observe({ level: r.placement.level, fixTime: r.fixTime, lastOk: r.lastOk, trackerOffSince: r.trackerOffSince }, mode, now);
	const live = surelyLive(pet.trackerId) || sending.has(pet.trackerId);
	const { level, label, detail } = r.placement;
	const outcome = level === "ok" ? "all well" : live ? "Live mode is already on or starting" : d.start ? "starting Live mode" : `not starting Live mode: ${d.why}`;
	const key = `${level} ${outcome}`;
	if (logged.get(pet.trackerId) !== key) {
		logged.set(pet.trackerId, key);
		log(`${pet.name}: ${LEVEL_NAME[level]}, ${label}${detail ? ` (${detail})` : ""}, fix ${Math.max(0, Math.round(now - r.fixTime))} s old; ${outcome}`);
	}
	if (d.start && !live) void start(pet, w, d.why);
}

async function start(pet: Pet, w: Watcher, why: string): Promise<void> {
	sending.add(pet.trackerId);
	w.started(Date.now() / 1000);
	try {
		await trackerCommand(pet, "live_tracking", true);
		log(`${pet.name} is ${why}: Live mode on asked`);
		// Someone may have pressed Stop, or the channel confirmed it, while this was on its way.
		const s = liveState(pet.trackerId);
		const stopping = s.pending && !s.active;
		if (!surelyLive(pet.trackerId) && !stopping) expect(pet.trackerId, true, false);
	} catch (e) {
		log(`${pet.name} is ${why}, but Live mode couldn't be started: ${(e as Error).message}`);
	} finally {
		sending.delete(pet.trackerId);
	}
}
