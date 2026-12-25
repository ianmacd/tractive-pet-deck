/**
 * Live mode state. Tractive only reports it on its push channel, so while any Live key is on the
 * deck, or Live mode may start by itself (auto-live.ts), one channel connection is kept open and
 * each tracker's state is updated from it. The channel tells every device on the account, so this
 * is also how one Stream Deck learns what another did.
 */
import { creds, tractiveClient } from "./pets";
import type { ChannelMessage, Switch } from "./tractive";

export type LiveState = {
	/** Undefined until Tractive has told us. */
	active: boolean | undefined;
	/** Asked for, but the tracker hasn't confirmed yet. */
	pending?: boolean;
	/** Seconds left when last reported, and when that was (ms). */
	remaining?: number;
	at: number;
	/** The channel connection this came from. */
	connection?: number;
	/** When it came on without a press on this Stream Deck (ms). */
	cameOnAt?: number;
	/** When someone switched it off, here or elsewhere (ms); not set if it ran out. */
	stoppedAt?: number;
};

/** A command the tracker hasn't confirmed after this long may never arrive. */
const PENDING_MS = 60_000;
/** Going off with more than this many seconds left means someone switched it off. */
const STOPPED_EARLY_S = 20;
/** A press this soon after Live mode came on by itself, or elsewhere, was meant to start it. */
export const JUST_ON_MS = 5_000;

type Listener = (trackerId: string, s: LiveState) => void;

const states = new Map<string, LiveState>();
const listeners = new Set<Listener>();
let abort: AbortController | undefined;
/** Counts channel connections; `open` while the current one is up. */
let connection = 0;
let open = false;
let log: (m: string) => void = () => undefined;

export function liveState(trackerId: string): LiveState {
	return states.get(trackerId) ?? { active: undefined, at: 0 };
}

/**
 * Whether Live mode is known to be on (or starting) right now. False when we can't be sure: not
 * connected, nothing heard since reconnecting, or a command that was never confirmed.
 */
export function surelyLive(trackerId: string, now = Date.now()): boolean {
	const s = liveState(trackerId);
	if (!s.active) return false;
	if (s.pending) return now - s.at < PENDING_MS;
	return open && s.connection === connection;
}

/**
 * What a press on a Live key should ask for. Live mode may have come on a moment ago, started by
 * itself or by another Stream Deck, while the finger was on its way to start it: don't stop it.
 */
export function pressMeans(trackerId: string, now = Date.now()): "on" | "off" | "nothing" {
	const s = liveState(trackerId);
	if (!s.active) return "on";
	return s.cameOnAt !== undefined && now - s.cameOnAt < JUST_ON_MS ? "nothing" : "off";
}

/** Seconds of Live mode left now, if Tractive said. */
export function secondsLeft(s: LiveState, now = Date.now()): number | undefined {
	if (!s.active || s.remaining === undefined) return undefined;
	return Math.max(0, s.remaining - (now - s.at) / 1000);
}

/** Applies one channel message. Exported for tests. */
export function applyMessage(msg: ChannelMessage, now = Date.now()): string | undefined {
	const id = msg.tracker_id;
	const sw: Switch | undefined = msg.live_tracking;
	if (!id || !sw) return undefined;
	const prev = liveState(id);
	// A pending command still reports the old state, whoever sent it: wait until it's confirmed.
	if (sw.pending && prev.active !== undefined) return undefined;
	const active = !!sw.active;
	const cameOn = active && prev.active === false;
	const early = !active && !!prev.active && !prev.pending && (secondsLeft(prev, now) ?? 0) > STOPPED_EARLY_S;
	states.set(id, {
		active,
		pending: !!sw.pending,
		remaining: typeof sw.remaining === "number" ? sw.remaining : undefined,
		at: now,
		connection,
		cameOnAt: cameOn ? now : active ? prev.cameOnAt : undefined,
		stoppedAt: active ? undefined : early ? now : prev.active === false ? prev.stoppedAt : undefined,
	});
	return id;
}

/** Records a command we sent, until the channel confirms it. `pressed`: by someone at this deck. */
export function expect(trackerId: string, active: boolean, pressed = true): void {
	const now = Date.now();
	states.set(trackerId, { active, pending: true, at: now, connection, cameOnAt: active && !pressed ? now : undefined, stoppedAt: active ? undefined : now });
	notify(trackerId);
}

/** For tests: pretend the channel (re)connected or dropped. */
export function setChannel(up: boolean): void {
	if (up) connection++;
	open = up;
}

function notify(id: string): void {
	const s = liveState(id);
	for (const l of listeners) l(id, s);
}

/** Starts listening (once) and returns a function that stops this listener. */
export function watch(listener: Listener, logger: (m: string) => void): () => void {
	log = logger;
	listeners.add(listener);
	if (!abort) void run();
	return () => {
		listeners.delete(listener);
		if (!listeners.size && abort) {
			abort.abort();
			abort = undefined;
			open = false;
		}
	};
}

/** Takes in one channel message and tells the listeners. Exported for tests. */
export function deliver(msg: ChannelMessage): void {
	const id = applyMessage(msg);
	if (!id) return;
	const s = liveState(id);
	log(`Live mode for ${id}: ${s.active ? "on" : "off"}${s.pending ? " (pending)" : ""}${s.remaining !== undefined ? `, ${Math.round(s.remaining)} s left` : ""}`);
	notify(id);
}

/** First wait before reconnecting, doubling up to the last: Tractive refuses (429) a quick return. */
const RECONNECT_MS = 15_000;
const RECONNECT_MAX_MS = 5 * 60_000;
/** Up to this much is added at random, so several decks cut off together don't all return at once. */
const RECONNECT_SPREAD_MS = 5_000;

async function run(): Promise<void> {
	const me = new AbortController();
	abort = me;
	let delay = RECONNECT_MS;
	while (!me.signal.aborted) {
		try {
			log("Connecting to Tractive's push channel");
			for await (const msg of tractiveClient().channel(await creds(), me.signal, () => abort === me && setChannel(true))) {
				delay = RECONNECT_MS;
				deliver(msg);
			}
			if (!me.signal.aborted) log("Push channel closed; reconnecting");
		} catch (e) {
			if (me.signal.aborted) break;
			log(`Push channel failed: ${(e as Error).message}`);
		}
		if (abort === me) open = false;
		if (me.signal.aborted) break;
		await new Promise((r) => setTimeout(r, delay + Math.random() * RECONNECT_SPREAD_MS));
		delay = Math.min(delay * 2, RECONNECT_MAX_MS);
	}
}
