import streamDeck, { action, type DialDownEvent, type TouchTapEvent, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { findPet, photo, propertyFor, read } from "../pets";
import type { Level, Property } from "../geo";
import { consider } from "../auto-live";
import { surelyLive } from "../live";
import { type PetState, type Reading, type View, renderSvg } from "../render";
import { DEFAULT_INTERVAL_MINUTES } from "../settings";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

type LocationSettings = BaseSettings & { showPhoto?: boolean | string };

type Inst = BaseInstance<LocationSettings> & {
	last: Omit<Reading, "ageMin" | "updating"> | undefined;
	error: string | undefined;
	photo: string | undefined;
	prop: Property | undefined;
	lastLevel: Level | undefined;
	trackerId: string | undefined;
	fast: NodeJS.Timeout | undefined;
};

/** While Live mode is on (as Tractive's push channel says), location keys refresh this often. */
const LIVE_REFRESH_MS = 15_000;

/** Location (text) and Map (heatmap) share everything but the drawing. Press: refresh now. */
abstract class LocationBase extends BasePetAction<LocationSettings, Inst> {
	protected readonly defaultInterval = DEFAULT_INTERVAL_MINUTES;
	protected abstract readonly view: View;

	protected create(base: BaseInstance<LocationSettings>): Inst {
		return { ...base, last: undefined, error: undefined, photo: undefined, prop: undefined, lastLevel: undefined, trackerId: undefined, fast: undefined };
	}

	override async onWillAppear(ev: WillAppearEvent<LocationSettings>): Promise<void> {
		await super.onWillAppear(ev);
		const inst = this.instances.get(ev.action.id);
		if (inst)
			inst.fast = setInterval(() => {
				if (inst.trackerId && surelyLive(inst.trackerId)) void this.refresh(inst.action.id, false);
			}, LIVE_REFRESH_MS);
	}

	override onWillDisappear(ev: WillDisappearEvent<LocationSettings>): void {
		const inst = this.instances.get(ev.action.id);
		if (inst?.fast) clearInterval(inst.fast);
		super.onWillDisappear(ev);
	}

	protected reset(inst: Inst): void {
		inst.last = undefined;
		inst.photo = undefined;
		inst.error = undefined;
		inst.lastLevel = undefined;
	}

	protected async onShortPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	protected async onLongPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	override async onDialDown(ev: DialDownEvent<LocationSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	override async onTouchTap(ev: TouchTapEvent<LocationSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	private state(inst: Inst): PetState {
		const showPhoto = !(inst.settings.showPhoto === false || inst.settings.showPhoto === "false");
		const name = inst.last?.name ?? dogName(inst.settings);
		const pic = showPhoto ? inst.photo : undefined;
		const last = inst.last && { ...inst.last, photo: pic, ageMin: (Date.now() / 1000 - inst.last.fixTime) / 60, updating: inst.inFlight };
		if (inst.error) return { kind: "error", name, message: inst.error, photo: pic, last };
		if (last) return { kind: "ok", ...last };
		return { kind: "loading", name, photo: pic };
	}

	protected async draw(inst: Inst): Promise<void> {
		const st = this.state(inst);
		await this.show(inst, renderSvg(st, this.view, "key", inst.prop), renderSvg(st, this.view, "dial", inst.prop));
	}

	protected async refresh(id: string, force: boolean): Promise<void> {
		const inst = this.instances.get(id);
		if (!inst || inst.inFlight) return;
		inst.inFlight = true;
		await this.draw(inst);
		const name = dogName(inst.settings);
		try {
			const pet = await findPet(name);
			inst.trackerId = pet.trackerId;
			inst.photo = await photo(pet, (m) => this.logger.warn(m));
			inst.prop = await propertyFor(pet, (m) => this.logger.info(m));
			const r = await read(pet, force, inst.prop, (m) => this.logger.info(m));
			inst.last = { ...r, name: pet.name };
			inst.error = undefined;
			consider(pet, r);
			const p = r.placement;
			this.logger.info(`${pet.name}: ${p.label}${p.detail ? ` (${p.detail})` : ""}, ${p.level}${r.trackerOffSince ? ", tracker off" : ""}, today ${r.todayM?.toFixed(0) ?? "?"} m, fix ${new Date(r.fixTime * 1000).toISOString()}`);
			if (p.level === "alert" && inst.lastLevel !== "alert" && this.live(inst)) await inst.action.showAlert();
			inst.lastLevel = p.level;
		} catch (e) {
			inst.error = (e as Error).message;
			this.logger.error(`${name}: ${(e as Error).stack ?? e}`);
			if (this.live(inst)) await inst.action.showAlert().catch(() => undefined);
		} finally {
			inst.inFlight = false;
			await this.draw(inst);
		}
	}
}

/** Kept on the original UUID, so keys already on the deck carry on working. */
@action({ UUID: "com.ian.tractive-dog.status" })
export class LocationAction extends LocationBase {
	protected readonly view = "text" as const;
	protected readonly logger = streamDeck.logger.createScope("Location");
}

@action({ UUID: "com.ian.tractive-dog.map" })
export class MapAction extends LocationBase {
	protected readonly view = "map" as const;
	protected readonly logger = streamDeck.logger.createScope("Map");
}
