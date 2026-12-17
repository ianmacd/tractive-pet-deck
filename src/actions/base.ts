/**
 * Shared plumbing for the Health, Battery and Find actions: per-key instances, refresh timers,
 * short and long presses, and the settings panel's list of pets.
 */
import streamDeck, {
	type DialAction,
	type DidReceiveSettingsEvent,
	type KeyAction,
	type KeyDownEvent,
	type KeyUpEvent,
	type SendToPluginEvent,
	SingletonAction,
	type WillAppearEvent,
	type WillDisappearEvent,
} from "@elgato/streamdeck";

import { dialSvg, keySvg, loginDialDetail, loginKeyBody } from "../health-render";
import { loginProblem } from "../login";
import { firstPetName, listPets } from "../pets";

import type { JsonObject, JsonValue } from "@elgato/utils";

export type BaseSettings = { dogName?: string; intervalMinutes?: number | string };

export const LONG_PRESS_MS = 600;

export type BaseInstance<S extends BaseSettings & JsonObject> = {
	action: KeyAction<S> | DialAction<S>;
	target: "key" | "dial";
	settings: S;
	timer: NodeJS.Timeout | undefined;
	intervalMinutes: number;
	keyDownAt: number;
	inFlight: boolean;
};

/**
 * The pet a key is set to (the setting is still called dogName, so keys placed before cats were
 * thought of keep theirs). Unset: the first pet on the account, once known.
 */
export function dogName(s: BaseSettings | undefined): string {
	return typeof s?.dogName === "string" && s.dogName.trim() ? s.dogName.trim() : firstPetName();
}

export function interval(s: BaseSettings | undefined, fallback: number): number {
	const v = s?.intervalMinutes;
	const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
	// 0 means "only when pressed".
	return Number.isFinite(n) ? (n <= 0 ? 0 : Math.max(1, n)) : fallback;
}

/** Answers the settings panel's request for the pets on the account (sdpi-components data source). */
export async function answerGetPets(payload: unknown, current: string, log: (m: string) => void): Promise<void> {
	if ((payload as { event?: string } | null)?.event !== "getPets") return;
	let items: { label: string; value: string }[];
	try {
		const list = await listPets();
		items = list.map((p) => ({ label: p.name, value: p.name }));
		if (current && !list.some((p) => p.name.toLowerCase() === current.toLowerCase())) items.push({ label: `${current} (not found)`, value: current });
	} catch (e) {
		log(`Couldn't list pets: ${(e as Error).message}`);
		items = [{ label: `${current} (can't reach Tractive)`, value: current }];
	}
	await streamDeck.ui.sendToPropertyInspector({ event: "getPets", items });
}

export abstract class BasePetAction<S extends BaseSettings & JsonObject, I extends BaseInstance<S>> extends SingletonAction<S> {
	protected readonly instances = new Map<string, I>();
	protected abstract readonly defaultInterval: number;
	protected abstract readonly logger: { info(m: string): void; warn(m: string): void; error(m: string): void };

	protected abstract create(base: BaseInstance<S>): I;
	protected abstract draw(inst: I): Promise<void>;
	protected abstract refresh(id: string, force: boolean): Promise<void>;
	protected abstract onShortPress(inst: I): Promise<void>;
	protected abstract onLongPress(inst: I): Promise<void>;
	/** Called when the pet changes. */
	protected abstract reset(inst: I): void;

	override async onWillAppear(ev: WillAppearEvent<S>): Promise<void> {
		const inst = this.create({
			action: ev.action as KeyAction<S> | DialAction<S>,
			target: ev.action.isDial() ? "dial" : "key",
			settings: { ...ev.payload.settings },
			timer: undefined,
			intervalMinutes: -1,
			keyDownAt: 0,
			inFlight: false,
		});
		this.instances.set(ev.action.id, inst);
		if (ev.action.isDial()) await ev.action.setFeedbackLayout("layouts/canvas.json").catch(() => undefined);
		await this.draw(inst);
		this.schedule(inst);
		void this.refresh(ev.action.id, false);
	}

	override onWillDisappear(ev: WillDisappearEvent<S>): void {
		const inst = this.instances.get(ev.action.id);
		if (inst?.timer) clearInterval(inst.timer);
		this.instances.delete(ev.action.id);
	}

	override onKeyDown(ev: KeyDownEvent<S>): void {
		const inst = this.instances.get(ev.action.id);
		if (inst) inst.keyDownAt = Date.now();
	}

	override async onKeyUp(ev: KeyUpEvent<S>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (!inst) return;
		if (Date.now() - inst.keyDownAt >= LONG_PRESS_MS) await this.onLongPress(inst);
		else await this.onShortPress(inst);
	}

	override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<S>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (!inst) return;
		const before = dogName(inst.settings);
		inst.settings = { ...ev.payload.settings };
		this.schedule(inst);
		if (before !== dogName(inst.settings)) {
			this.reset(inst);
			void this.refresh(inst.action.id, false);
		}
		await this.draw(inst);
	}

	override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, S>): Promise<void> {
		await answerGetPets(ev.payload, dogName(this.instances.get(ev.action.id)?.settings), (m) => this.logger.warn(m));
	}

	/** After a settings change: redraw from the caches where they're fresh, so as not to burst. */
	refreshAll(): void {
		for (const id of this.instances.keys()) void this.refresh(id, false);
	}

	protected live(inst: I): boolean {
		return this.instances.get(inst.action.id) === inst;
	}

	/** Draws every key again, e.g. when the login turns up or goes missing. */
	redrawAll(): void {
		for (const inst of this.instances.values()) void this.draw(inst);
	}

	protected async show(inst: I, keyArt: string, dialArt: string): Promise<void> {
		if (!this.live(inst)) return;
		const problem = loginProblem();
		if (problem) {
			const body = loginKeyBody(problem);
			keyArt = keySvg(body);
			dialArt = dialSvg(body, "Tractive login", loginDialDetail(problem));
		}
		try {
			const uri = `data:image/svg+xml,${encodeURIComponent(inst.target === "dial" ? dialArt : keyArt)}`;
			if (inst.action.isDial()) await inst.action.setFeedback({ canvas: uri });
			else await inst.action.setImage(uri);
		} catch (e) {
			this.logger.warn(`Drawing failed: ${(e as Error).message}`);
		}
	}

	private schedule(inst: I): void {
		const minutes = interval(inst.settings, this.defaultInterval);
		if (inst.intervalMinutes === minutes && (inst.timer || minutes === 0)) return;
		if (inst.timer) clearInterval(inst.timer);
		inst.intervalMinutes = minutes;
		const id = inst.action.id;
		inst.timer = minutes > 0 ? setInterval(() => void this.refresh(id, false), minutes * 60_000) : undefined;
	}
}
