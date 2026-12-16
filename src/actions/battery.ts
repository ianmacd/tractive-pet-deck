import streamDeck, { action, type DialDownEvent, type TouchTapEvent } from "@elgato/streamdeck";

import { findPet, readTracker } from "../pets";
import { BATTERY_LOW, type BatteryState, batteryKeyBody, batteryLine, dialSvg, keySvg } from "../health-render";
import type { TrackerStatus } from "../tractive";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

type Inst = BaseInstance<BaseSettings> & { tracker: TrackerStatus | undefined; error: string | undefined; name: string | undefined; warnedLow: boolean };

@action({ UUID: "com.ian.tractive-dog.battery" })
export class BatteryAction extends BasePetAction<BaseSettings, Inst> {
	protected readonly defaultInterval = 10;
	protected readonly logger = streamDeck.logger.createScope("Battery");

	protected create(base: BaseInstance<BaseSettings>): Inst {
		return { ...base, tracker: undefined, error: undefined, name: undefined, warnedLow: false };
	}

	protected reset(inst: Inst): void {
		inst.tracker = undefined;
		inst.error = undefined;
		inst.name = undefined;
		inst.warnedLow = false;
	}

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

	private state(inst: Inst): BatteryState {
		const name = inst.name ?? dogName(inst.settings);
		if (inst.tracker) return { kind: "ok", name, percent: inst.tracker.battery, charging: inst.tracker.charging, powerSaving: inst.tracker.powerSaving, batteryState: inst.tracker.batteryState, updating: inst.inFlight };
		if (inst.error) return { kind: "error", name, message: inst.error };
		return { kind: "loading", name };
	}

	protected async draw(inst: Inst): Promise<void> {
		const st = this.state(inst);
		const body = batteryKeyBody(st);
		const detail =
			st.kind === "ok"
				? [st.percent === undefined ? "Unknown" : `${Math.round(st.percent)}%`, batteryLine(st)].filter(Boolean).join(", ").replace(/ · /g, ", ")
				: st.kind === "error"
					? st.message
					: "Checking…";
		await this.show(inst, keySvg(body), dialSvg(body, `${st.name}'s tracker`, detail));
	}

	protected async refresh(id: string, force: boolean): Promise<void> {
		const inst = this.instances.get(id);
		if (!inst || inst.inFlight) return;
		inst.inFlight = true;
		await this.draw(inst);
		const name = dogName(inst.settings);
		try {
			const pet = await findPet(name);
			inst.tracker = await readTracker(pet, force);
			inst.name = pet.name;
			inst.error = undefined;
			const b = inst.tracker.battery;
			const low = b !== undefined && b <= BATTERY_LOW && !inst.tracker.charging;
			if (low && !inst.warnedLow && this.live(inst)) await inst.action.showAlert();
			inst.warnedLow = low;
		} catch (e) {
			inst.error = (e as Error).message;
			this.logger.error(`${name}: ${(e as Error).stack ?? e}`);
		} finally {
			inst.inFlight = false;
			await this.draw(inst);
		}
	}
}
