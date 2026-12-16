import streamDeck, { action, type DialDownEvent, type SendToPluginEvent, type TouchTapEvent, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";

import { blankProperty, listPets, propertyFor, read } from "../pets";
import type { Level, Property } from "../geo";
import { liveState } from "../live";
import { PET_COLOURS, type PackPet, renderPack } from "../render";
import { DEFAULT_INTERVAL_MINUTES } from "../settings";
import { type BaseInstance, type BaseSettings, BasePetAction } from "./base";

type Inst = BaseInstance<BaseSettings> & {
	pets: PackPet[];
	prop: Property | undefined;
	levels: Map<string, Level>;
	loaded: boolean;
	trackerIds: string[];
	fast: NodeJS.Timeout | undefined;
};

/**
 * Every pet on the account on one map: a dot with each pet's initial, its trail for today, and a
 * legend with the names in the same colours. Press: refresh now.
 */
@action({ UUID: "com.ian.tractive-dog.pack" })
export class PackAction extends BasePetAction<BaseSettings, Inst> {
	protected readonly defaultInterval = DEFAULT_INTERVAL_MINUTES;
	protected readonly logger = streamDeck.logger.createScope("All pets");

	protected create(base: BaseInstance<BaseSettings>): Inst {
		return { ...base, pets: [], prop: undefined, levels: new Map(), loaded: false, trackerIds: [], fast: undefined };
	}

	override async onWillAppear(ev: WillAppearEvent<BaseSettings>): Promise<void> {
		await super.onWillAppear(ev);
		const inst = this.instances.get(ev.action.id);
		// While any pet is in Live mode, refresh every 15 seconds.
		if (inst)
			inst.fast = setInterval(() => {
				if (inst.trackerIds.some((id) => liveState(id).active)) void this.refresh(inst.action.id, false);
			}, 15_000);
	}

	override onWillDisappear(ev: WillDisappearEvent<BaseSettings>): void {
		const inst = this.instances.get(ev.action.id);
		if (inst?.fast) clearInterval(inst.fast);
		super.onWillDisappear(ev);
	}

	protected reset(): void {}

	protected async onShortPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	protected async onLongPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	override async onDialDown(ev: DialDownEvent<BaseSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	override async onTouchTap(ev: TouchTapEvent<BaseSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	/** No pet to choose. */
	override async onSendToPlugin(_ev: SendToPluginEvent<JsonValue, BaseSettings>): Promise<void> {}

	protected async draw(inst: Inst): Promise<void> {
		const pets = inst.pets.map((d) => (d.reading ? { ...d, reading: { ...d.reading, updating: inst.inFlight } } : d));
		await this.show(inst, renderPack(pets, "key", inst.prop, !inst.loaded), renderPack(pets, "dial", inst.prop, !inst.loaded));
	}

	protected async refresh(id: string, force: boolean): Promise<void> {
		const inst = this.instances.get(id);
		if (!inst || inst.inFlight) return;
		inst.inFlight = true;
		await this.draw(inst);
		try {
			const pets = await listPets();
			inst.trackerIds = pets.map((p) => p.trackerId);
			const first = pets[0];
			// One map for everyone: the first pet's zones (or the property file).
			let prop = first ? await propertyFor(first, (m) => this.logger.info(m)) : undefined;
			if (!prop && first?.home) prop = blankProperty(first.home[0], first.home[1]);
			inst.prop = prop;
			const shown: PackPet[] = [];
			let alert = false;
			for (const [i, pet] of pets.entries()) {
				const colour = PET_COLOURS[i % PET_COLOURS.length]!;
				const before = inst.pets.find((d) => d.name === pet.name);
				try {
					const r = await read(pet, force, prop, (m) => this.logger.info(m));
					shown.push({ name: pet.name, colour, reading: r });
					if (r.placement.level === "alert" && inst.levels.get(pet.name) !== "alert") alert = true;
					inst.levels.set(pet.name, r.placement.level);
				} catch (e) {
					this.logger.warn(`${pet.name}: ${(e as Error).message}`);
					shown.push({ name: pet.name, colour, reading: before?.reading, error: (e as Error).message });
				}
			}
			inst.pets = shown;
			if (alert && this.live(inst)) await inst.action.showAlert();
		} catch (e) {
			this.logger.error(`${(e as Error).stack ?? e}`);
			if (this.live(inst)) await inst.action.showAlert().catch(() => undefined);
		} finally {
			inst.loaded = true;
			inst.inFlight = false;
			await this.draw(inst);
		}
	}
}
