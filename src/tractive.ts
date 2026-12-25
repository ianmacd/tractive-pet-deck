/**
 * Minimal client for Tractive's (unofficial) REST API, as used by aiotractive and the tractive-mcp
 * connector. Unofficial: Tractive can change it at any time.
 */
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Fix } from "./geo";

const API = "https://graph.tractive.com/4/";
/** Tractive's newer API, which serves the health overview. */
const APS_API = "https://aps-api.tractive.com/api/1/";
/** The web app's client id, as used by aiotractive. */
const CLIENT_ID = "625e533dc3c3b41c28a669f0";
/** Tractive's push channel: a long-lived POST that streams one JSON message per line. */
const CHANNEL = "https://channel.tractive.com/3/channel";
const TIMEOUT_MS = 15_000;
/** The push channel sends keep-alives; this long without a word means the connection is dead (as aiotractive, plus a margin). */
const CHANNEL_SILENCE_MS = 90_000;
/** Tractive answers 429 (too many requests) to bursts (aiotractive spaces requests 2 s apart; 1 s works in practice). */
export const SPACING_MS = 1_000;

/** A spacing setting in milliseconds: blank or invalid = the default, 0 = no delay. */
export function spacingFrom(v: unknown): number {
	const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.trim()) : NaN;
	return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 60_000) : SPACING_MS;
}
/** Waits after a 429 when Tractive doesn't say how long (doubling each time). */
const RETRY_429_MS = [10_000, 30_000, 60_000];

/**
 * One queue for every request the plugin makes: each starts at least the spacing (1 s unless set
 * otherwise; 0 = none) after the one before, however many keys ask at once (say, when the Stream Deck wakes up).
 */
export class RequestQueue {
	private next = 0;
	private chain: Promise<void> = Promise.resolve();

	constructor(
		private spacingMs = SPACING_MS,
		private readonly now = () => Date.now(),
		private readonly sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
	) {}

	/** Resolves when it's this caller's turn. */
	turn(): Promise<void> {
		const mine = this.chain.then(async () => {
			const wait = this.next - this.now();
			if (wait > 0) await this.sleep(wait);
			this.next = this.now() + this.spacingMs;
		});
		this.chain = mine.catch(() => undefined);
		return mine;
	}

	/** Milliseconds between requests; 0 = none. */
	setSpacing(ms: number): void {
		this.spacingMs = Math.max(0, ms);
	}

	/** Holds everyone back, e.g. after a 429. */
	pause(ms: number): void {
		this.next = Math.max(this.next, this.now() + ms);
	}

	/** Requests waiting, for the log. */
	waiting = 0;
}

export type Credentials = { email: string; password: string; source: string };

export class TractiveError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
	}
}

/**
 * Finds the Tractive login: the plugin's own settings first, then the TRACTIVE_EMAIL and
 * TRACTIVE_PASSWORD environment variables, then tractive-mcp's saved login
 * (%USERPROFILE%\.config\tractive-mcp\credentials.json).
 */
export async function findCredentials(fromSettings: { email?: string; password?: string }): Promise<Credentials | undefined> {
	if (fromSettings.email?.trim() && fromSettings.password) {
		return { email: fromSettings.email.trim(), password: fromSettings.password, source: "plugin settings" };
	}
	const { TRACTIVE_EMAIL: email, TRACTIVE_PASSWORD: password } = process.env;
	if (email && password) return { email, password, source: "environment" };
	const file = path.join(os.homedir(), ".config", "tractive-mcp", "credentials.json");
	try {
		const data = JSON.parse(await readFile(file, "utf8")) as { email?: string; password?: string };
		if (data.email && data.password) return { email: data.email, password: data.password, source: "tractive-mcp login" };
	} catch {
		// No file, or not readable: fall through.
	}
	return undefined;
}

export type Pet = {
	petId: string;
	name: string;
	trackerId: string;
	pictureId?: string;
	/** "dog", "cat", ... as Tractive says (details.pet_type). */
	kind?: string;
	/** The Tractive home point, [lat, lon]. */
	home?: [number, number];
};

type Token = { userId: string; accessToken: string; expiresAt: number };

export class TractiveClient {
	private token: Token | undefined;
	private tokenFor = "";
	private signingIn: Promise<Token> | undefined;
	/** Identical GET requests in flight share one answer. */
	private readonly inFlight = new Map<string, Promise<unknown>>();

	private log: (m: string) => void = () => undefined;
	/** Told whether Tractive accepted a sign-in. */
	private loginResult: (ok: boolean) => void = () => undefined;
	/** A login Tractive refused, and when: not tried again for a while, so as not to lock the account. */
	private refused: { key: string; at: number } | undefined;

	static readonly REFUSED_RETRY_MS = 10 * 60_000;

	constructor(readonly queue = new RequestQueue()) {}

	setLog(log: (m: string) => void): void {
		this.log = log;
	}

	onLoginResult(f: (ok: boolean) => void): void {
		this.loginResult = f;
	}

	async request<T>(creds: Credentials, uri: string, params?: Record<string, string | number>, base = API): Promise<T> {
		const url = new URL(uri, base);
		for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, String(v));
		const key = url.toString();
		const shared = this.inFlight.get(key);
		if (shared) return shared as Promise<T>;
		const p = (async () => {
			const res = await this.fetch(url, { headers: await this.headers(creds) });
			if (res.status === 401) this.token = undefined; // sign in again next time
			if (!res.ok) throw new TractiveError(`${res.status} ${res.statusText} from ${url.pathname}`, res.status);
			return (await res.json()) as T;
		})();
		this.inFlight.set(key, p);
		try {
			return await p;
		} finally {
			this.inFlight.delete(key);
		}
	}

	async requestBytes(creds: Credentials, url: string): Promise<{ bytes: Buffer; type: string }> {
		const res = await this.fetch(new URL(url), { headers: await this.headers(creds) });
		if (!res.ok) throw new TractiveError(`${res.status} ${res.statusText} from ${url}`, res.status);
		return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "image/jpeg" };
	}

	private base(): Record<string, string> {
		return {
			"x-tractive-client": CLIENT_ID,
			"content-type": "application/json;charset=UTF-8",
			accept: "application/json, text/plain, */*",
		};
	}

	private async headers(creds: Credentials): Promise<Record<string, string>> {
		const t = await this.authenticate(creds);
		return { ...this.base(), "x-tractive-user": t.userId, authorization: `Bearer ${t.accessToken}` };
	}

	private async authenticate(creds: Credentials): Promise<Token> {
		const now = Date.now() / 1000;
		if (this.token && this.tokenFor === creds.email && this.token.expiresAt - now > 3600) return this.token;
		const key = `${creds.email}\0${creds.password}`;
		if (this.refused?.key === key && Date.now() - this.refused.at < TractiveClient.REFUSED_RETRY_MS) {
			throw new TractiveError(`Tractive refused the login (${creds.source})`, 401);
		}
		// Many keys at once: sign in only once.
		if (!this.signingIn) this.signingIn = this.signIn(creds).finally(() => (this.signingIn = undefined));
		return this.signingIn;
	}

	private async signIn(creds: Credentials): Promise<Token> {
		const res = await this.fetch(new URL("auth/token", API), {
			method: "POST",
			headers: this.base(),
			body: JSON.stringify({ platform_email: creds.email, platform_token: creds.password, grant_type: "tractive" }),
		});
		if (res.status === 401 || res.status === 403) {
			this.refused = { key: `${creds.email}\0${creds.password}`, at: Date.now() };
			this.loginResult(false);
			throw new TractiveError(`Tractive refused the login (${creds.source})`, res.status);
		}
		if (!res.ok) throw new TractiveError(`Sign-in failed: ${res.status} ${res.statusText}`, res.status);
		const body = (await res.json()) as { user_id: string; access_token: string; expires_at: number };
		this.token = { userId: body.user_id, accessToken: body.access_token, expiresAt: body.expires_at };
		this.tokenFor = creds.email;
		this.refused = undefined;
		this.loginResult(true);
		return this.token;
	}

	/** Every request goes through the queue, and a 429 is waited out and retried. */
	private async fetch(url: URL, init: RequestInit): Promise<Response> {
		for (let attempt = 0; ; attempt++) {
			this.queue.waiting++;
			try {
				await this.queue.turn();
			} finally {
				this.queue.waiting--;
			}
			let res: Response;
			try {
				res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
			} catch (e) {
				throw new TractiveError(`Network error for ${url.host}: ${(e as Error).message}`);
			}
			if (res.status !== 429 || attempt >= RETRY_429_MS.length) return res;
			const after = Number(res.headers.get("retry-after"));
			const wait = Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 120_000) : RETRY_429_MS[attempt]!;
			this.log(`429 from ${url.pathname}; waiting ${Math.round(wait / 1000)} s (${this.queue.waiting} more queued)`);
			this.queue.pause(wait);
		}
	}

	async pets(creds: Credentials): Promise<Pet[]> {
		const t = await this.authenticate(creds);
		const list = await this.request<{ _id: string }[]>(creds, `user/${t.userId}/trackable_objects`);
		const pets: Pet[] = [];
		for (const { _id } of list) {
			const o = await this.request<{ _id: string; device_id?: string; details?: { name?: string; profile_picture_id?: string; home_location?: [number, number]; pet_type?: string } }>(
				creds,
				`trackable_object/${_id}`,
			);
			if (!o.device_id || !o.details?.name) continue;
			const home = o.details.home_location;
			pets.push({ petId: o._id, name: o.details.name, kind: o.details.pet_type?.toLowerCase(), trackerId: o.device_id, pictureId: o.details.profile_picture_id ?? undefined, home: Array.isArray(home) && home.length === 2 ? home : undefined });
		}
		return pets;
	}

	/** Latest position report. */
	async latest(creds: Credentials, trackerId: string): Promise<Fix | undefined> {
		const r = await this.request<RawPos>(creds, `device_pos_report/${trackerId}`);
		return toFix(r);
	}

	/** All fixes between two times (Unix seconds). */
	async positions(creds: Credentials, trackerId: string, from: number, to: number): Promise<Fix[]> {
		// Rounded up to the minute, so keys asking at about the same time share one request.
		const until = Math.ceil(to / 60) * 60;
		const raw = await this.request<unknown>(creds, `tracker/${trackerId}/positions`, { time_from: Math.floor(from), time_to: until, format: "json_segments" });
		const out: Fix[] = [];
		for (const seg of Array.isArray(raw) ? raw : []) {
			for (const entry of Array.isArray(seg) ? seg : [seg]) {
				const f = toFix(entry as RawPos);
				if (f) out.push(f);
			}
		}
		return out;
	}

	/** Health overview: activity and sleep minutes, and statuses for heart, breathing, scratching and barking. */
	async healthOverview(creds: Credentials, petId: string): Promise<HealthOverview> {
		return this.request<HealthOverview>(creds, `pet/${petId}/health/overview`, undefined, APS_API);
	}

	/** The tracker's zones (safe zones and danger zones), with their shapes. */
	async geofences(creds: Credentials, trackerId: string): Promise<unknown[]> {
		const refs = await this.request<{ _id?: string }[]>(creds, `tracker/${trackerId}/geofences`);
		const out: unknown[] = [];
		for (const ref of Array.isArray(refs) ? refs : []) {
			if (!ref?._id) continue;
			try {
				out.push(await this.request(creds, `geofence/${ref._id}`));
			} catch {
				// Skip a zone we can't read.
			}
		}
		return out;
	}

	/** Battery level, charging and power-saving state, and the tracker's model and firmware. */
	async tracker(creds: Credentials, trackerId: string): Promise<TrackerStatus> {
		type Details = { state?: string; state_reason?: string; charging_state?: string; battery_state?: string; model_number?: string; hw_edition?: string; fw_version?: string; capabilities?: string[] };
		type Hw = { battery_level?: number; time?: number; power_saving_zone_id?: string | null; fw_version?: string; temperature_state?: string | null };
		const details = await this.request<Details>(creds, `tracker/${trackerId}`);
		const hw = await this.request<Hw>(creds, `device_hw_report/${trackerId}/`);
		return {
			battery: typeof hw.battery_level === "number" ? hw.battery_level : undefined,
			charging: details.charging_state === "CHARGING",
			batteryState: details.battery_state ?? undefined,
			powerSaving: details.state_reason === "POWER_SAVING" || !!hw.power_saving_zone_id,
			state: details.state,
			stateReason: details.state_reason ?? undefined,
			reportTime: hw.time,
			trackerId,
			model: details.model_number ?? undefined,
			edition: details.hw_edition ?? undefined,
			firmware: details.fw_version ?? hw.fw_version ?? undefined,
			capabilities: Array.isArray(details.capabilities) ? details.capabilities : [],
			temperature: hw.temperature_state ?? undefined,
		};
	}

	/** Switches the tracker's light or buzzer. Tractive queues it until the tracker next connects. */
	async command(creds: Credentials, trackerId: string, command: "led_control" | "buzzer_control" | "live_tracking", on: boolean): Promise<{ pending?: boolean }> {
		return this.request(creds, `tracker/${trackerId}/command/${command}/${on ? "on" : "off"}`);
	}

	/**
	 * Opens Tractive's push channel and yields each message (handshake and keep-alive excluded) until
	 * the server closes it or `signal` aborts. Switch states such as Live mode are only sent here.
	 */
	async *channel(creds: Credentials, signal: AbortSignal, onOpen: () => void = () => undefined): AsyncGenerator<ChannelMessage> {
		const headers = await this.headers(creds);
		await this.queue.turn();
		// After the PC sleeps, a dead connection can look open for ever: give up on a silent one.
		const silent = new AbortController();
		let timer: NodeJS.Timeout | undefined;
		const heard = () => {
			clearTimeout(timer);
			timer = setTimeout(() => silent.abort(new TractiveError("Nothing heard on the channel")), CHANNEL_SILENCE_MS);
		};
		heard();
		try {
			yield* this.listen(headers, AbortSignal.any([signal, silent.signal]), onOpen, heard);
		} finally {
			clearTimeout(timer);
		}
	}

	private async *listen(headers: Record<string, string>, signal: AbortSignal, onOpen: () => void, heard: () => void): AsyncGenerator<ChannelMessage> {
		let res: Response;
		try {
			res = await fetch(CHANNEL, { method: "POST", headers, signal });
		} catch (e) {
			throw new TractiveError(`Network error for channel: ${(e as Error).message}`);
		}
		if (res.status === 401) this.token = undefined;
		if (!res.ok || !res.body) throw new TractiveError(`${res.status} ${res.statusText} from channel`, res.status);
		onOpen();
		const decoder = new TextDecoder();
		let buf = "";
		for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
			heard();
			buf += decoder.decode(chunk, { stream: true });
			let nl: number;
			while ((nl = buf.indexOf("\n")) >= 0) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				if (!line) continue;
				let msg: ChannelMessage;
				try {
					msg = JSON.parse(line) as ChannelMessage;
				} catch {
					continue;
				}
				if (msg.message === "handshake" || msg.message === "keep-alive") continue;
				yield msg;
			}
		}
	}

	/** Profile photo, as a data URI. Tries the image sizes known to exist. */
	async picture(creds: Credentials, pictureId: string): Promise<string> {
		let last: unknown;
		for (const url of [`${API}media/resource/${pictureId}.256_256_1.jpg`, `${API}media/resource/${pictureId}.96_96_1.jpg`]) {
			try {
				const { bytes, type: served } = await this.requestBytes(creds, url);
				// Tractive serves photos as application/octet-stream, so go by the bytes.
				const type = sniffImage(bytes) ?? (served.startsWith("image/") ? served : undefined);
				if (!type) throw new TractiveError(`Not an image (${served}, ${bytes.length} bytes)`);
				return `data:${type};base64,${bytes.toString("base64")}`;
			} catch (e) {
				last = e;
			}
		}
		throw last;
	}
}

/** A push-channel message. Tracker messages carry tracker_id and any of the switch states. */
export type ChannelMessage = {
	message?: string;
	tracker_id?: string;
	live_tracking?: Switch;
	led_control?: Switch;
	buzzer_control?: Switch;
	[key: string]: unknown;
};
export type Switch = { active?: boolean; pending?: boolean; remaining?: number; started_at?: number; timeout?: number };

/** One health metric: a status such as "NORMAL", "ELEVATED" or "NOT_ENOUGH_DATA_TODAY". */
export type HealthMetric = { status?: string; dayOffset?: number; [key: string]: unknown };

export type HealthOverview = {
	activity?: { minutesGoal?: number; minutesActive?: number; [key: string]: unknown };
	sleep?: { minutesDaySleep?: number; minutesNightSleep?: number; minutesCalm?: number; [key: string]: unknown };
	restingHeartRate?: HealthMetric;
	restingRespiratoryRate?: HealthMetric;
	scratch?: HealthMetric;
	bark?: HealthMetric;
	[key: string]: unknown;
};

export type TrackerStatus = {
	battery: number | undefined;
	charging: boolean;
	/** Tractive's own battery rating, e.g. "FULL", "REGULAR", "LOW". */
	batteryState?: string;
	powerSaving: boolean;
	state: string | undefined;
	stateReason?: string;
	/** Unix seconds of the last hardware report. */
	reportTime: number | undefined;
	trackerId?: string;
	model?: string;
	edition?: string;
	firmware?: string;
	capabilities?: string[];
	temperature?: string;
};

/** Image type from the file's first bytes. */
export function sniffImage(b: Buffer): string | undefined {
	if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
	if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
	if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
	if (b.length >= 6 && b.toString("ascii", 0, 4) === "GIF8") return "image/gif";
	return undefined;
}

type RawPos = { latlong?: [number, number]; time?: number; pos_uncertainty?: number; sensor_used?: string };

function toFix(r: RawPos | undefined): Fix | undefined {
	if (!r?.latlong || typeof r.time !== "number") return undefined;
	const [lat, lon] = r.latlong;
	if (typeof lat !== "number" || typeof lon !== "number") return undefined;
	return { lat, lon, time: r.time, accuracy: r.pos_uncertainty ?? 0, sensor: r.sensor_used ?? "GPS" };
}
