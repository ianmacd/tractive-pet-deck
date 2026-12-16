/**
 * Live mode state. Tractive only reports it on its push channel, so while any Live key is on the
 * deck one channel connection is kept open and each tracker's state is updated from it.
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
};

type Listener = (trackerId: string, s: LiveState) => void;

const states = new Map<string, LiveState>();
const listeners = new Set<Listener>();
let abort: AbortController | undefined;
let log: (m: string) => void = () => undefined;

export function liveState(trackerId: string): LiveState {
	return states.get(trackerId) ?? { active: undefined, at: 0 };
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
	// A pending command still reports the old state: keep what we asked for until it's confirmed.
	if (sw.pending && prev.active !== undefined && prev.pending) return undefined;
	states.set(id, { active: !!sw.active, pending: !!sw.pending, remaining: typeof sw.remaining === "number" ? sw.remaining : undefined, at: now });
	return id;
}

/** Records a command we sent, until the channel confirms it. */
export function expect(trackerId: string, active: boolean): void {
	states.set(trackerId, { active, pending: true, at: Date.now() });
	notify(trackerId);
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
		}
	};
}

async function run(): Promise<void> {
	const me = new AbortController();
	abort = me;
	let delay = 5_000;
	while (!me.signal.aborted) {
		try {
			log("Connecting to Tractive's push channel");
			for await (const msg of tractiveClient().channel(await creds(), me.signal)) {
				delay = 5_000;
				const id = applyMessage(msg);
				if (id) {
					const s = liveState(id);
					log(`Live mode for ${id}: ${s.active ? "on" : "off"}${s.pending ? " (pending)" : ""}${s.remaining !== undefined ? `, ${Math.round(s.remaining)} s left` : ""}`);
					notify(id);
				}
			}
			if (!me.signal.aborted) log("Push channel closed; reconnecting");
		} catch (e) {
			if (me.signal.aborted) break;
			log(`Push channel failed: ${(e as Error).message}`);
		}
		if (me.signal.aborted) break;
		await new Promise((r) => setTimeout(r, delay));
		delay = Math.min(delay * 2, 5 * 60_000);
	}
}
