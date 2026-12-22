/**
 * What each day came to, kept on this PC: Tractive's API gives activity and sleep for today only, so
 * the weekly charts need the plugin to write each day down. One small JSON file, outside the
 * plugin's folder so that updating the plugin doesn't wipe it.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { Health } from "./health-render";

export type DayRecord = {
	/** Active minutes and the goal. */
	active?: number;
	goal?: number;
	/** Minutes asleep. */
	night?: number;
	day?: number;
	/** Minutes awake (rest and activity), from the timeline; time with the tracker off isn't counted. */
	awake?: number;
	/** How far into the day the data goes, in seconds from midnight. */
	until?: number;
	/** When Tractive last synced this day's data (Unix seconds). */
	syncedAt?: number;
	heart?: { status?: string; value?: number };
	breathing?: { status?: string; value?: number };
	/** Metres covered, worked out both ways (see geo.ts); no fixes = the tracker wasn't in use. */
	distance?: { app: number; smoothed: number; fixes: number; final: boolean };
};

type File = { version: 1; pets: Record<string, Record<string, DayRecord>> };

const KEEP_DAYS = 400;
export const WEEK = 7;

const pad = (n: number) => String(n).padStart(2, "0");

/** The local date, as YYYY-MM-DD. */
export function dayKey(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight `ago` days before `now`. Goes by the calendar, so clock changes don't matter. */
export function dayStart(now: Date, ago = 0): Date {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago);
}

/** The last seven days, oldest first, ending today. */
export function lastWeek(now: Date): { key: string; start: Date }[] {
	return Array.from({ length: WEEK }, (_, i) => dayStart(now, WEEK - 1 - i)).map((start) => ({ key: dayKey(start), start }));
}

export function defaultHistoryFile(): string {
	return path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "tractive-pet-deck", "history.json");
}

/** Today's record from a health reply, or undefined if the reply has nothing of today's in it yet. */
export function recordOf(h: Health, now: Date): DayRecord | undefined {
	// Around midnight the reply can still hold yesterday's data, or nothing: only trust a sync from today.
	if (h.syncedAt === undefined || dayKey(new Date(h.syncedAt * 1000)) !== dayKey(now)) return undefined;
	if (!h.activity && !h.sleep) return undefined;
	const awake = h.timeline?.filter((s) => s.state === "REST" || s.state === "ACTIVE" || s.state === "VERY_ACTIVE").reduce((a, s) => a + s.duration, 0);
	const until = h.timeline ? Math.max(...h.timeline.map((s) => s.start + s.duration)) : h.syncedAt - dayStart(now).getTime() / 1000;
	const metric = (m: Health["heart"]) => (m.status && !m.yesterday ? { status: m.status, value: m.value } : undefined);
	return {
		active: h.activity?.minutes,
		goal: h.activity?.goal,
		night: h.sleep?.night,
		day: h.sleep?.day,
		awake: awake === undefined ? undefined : Math.round(awake / 60),
		until,
		syncedAt: h.syncedAt,
		heart: metric(h.heart),
		breathing: metric(h.breathing),
	};
}

export class History {
	private data: File = { version: 1, pets: {} };
	private loading: Promise<void> | undefined;
	private writing: Promise<void> = Promise.resolve();
	private log: (m: string) => void = () => undefined;

	constructor(private readonly file = defaultHistoryFile()) {}

	setLog(log: (m: string) => void): void {
		this.log = log;
	}

	load(): Promise<void> {
		return (this.loading ??= this.read());
	}

	private async read(): Promise<void> {
		let text: string;
		try {
			text = await readFile(this.file, "utf8");
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
			// It's there but can't be read just now: try again later rather than write over it.
			this.loading = undefined;
			throw e;
		}
		try {
			const d = JSON.parse(text) as File;
			if (d?.version !== 1 || !d.pets || typeof d.pets !== "object") throw new Error("not a history file");
			this.data = d;
		} catch (e) {
			const aside = `${this.file}.unreadable-${Date.now()}`;
			this.log(`Can't use ${this.file} (${(e as Error).message}); keeping it as ${aside} and starting afresh`);
			await rename(this.file, aside);
		}
	}

	/** A pet's days, as far as loaded. */
	days(petId: string): Readonly<Record<string, DayRecord>> {
		return this.data.pets[petId] ?? {};
	}

	async recordHealth(petId: string, h: Health, now = new Date()): Promise<void> {
		const rec = recordOf(h, now);
		if (!rec) return;
		await this.load();
		const key = dayKey(now);
		const old = this.days(petId)[key];
		if (old?.syncedAt !== undefined && old.syncedAt >= rec.syncedAt!) return;
		await this.merge(petId, { [key]: rec });
	}

	/** Adds to the days given, leaving what else is known about them. */
	async merge(petId: string, days: Record<string, DayRecord>): Promise<void> {
		await this.load();
		const mine = (this.data.pets[petId] ??= {});
		for (const [k, r] of Object.entries(days)) mine[k] = { ...mine[k], ...r };
		for (const k of Object.keys(mine).sort().slice(0, -KEEP_DAYS)) delete mine[k];
		await this.save();
	}

	private save(): Promise<void> {
		// One at a time, and through a second file, so a crash can't leave half a history.
		const next = this.writing.then(async () => {
			await mkdir(path.dirname(this.file), { recursive: true });
			await writeFile(`${this.file}.tmp`, JSON.stringify(this.data, null, "\t"));
			await rename(`${this.file}.tmp`, this.file);
		});
		this.writing = next.catch((e: unknown) => this.log(`Couldn't save ${this.file}: ${(e as Error).message}`));
		return this.writing;
	}
}
