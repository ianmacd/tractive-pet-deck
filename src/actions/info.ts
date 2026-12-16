import streamDeck, { action, type DialDownEvent, type TouchTapEvent } from "@elgato/streamdeck";

import { findPet, readTracker } from "../pets";
import { type InfoState, dialSvg, editionName, infoKeyBody, keySvg, splitFirmware } from "../health-render";
import { formatClock } from "../render";
import type { TrackerStatus } from "../tractive";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

type Inst = BaseInstance<BaseSettings> & { tracker: TrackerStatus | undefined; error: string | undefined; name: string | undefined; firmware: string | undefined };

/** The tracker's model, edition and firmware. Logs it when the firmware changes. Press: refresh. */
@action({ UUID: "com.ian.tractive-dog.info" })
export class InfoAction extends BasePetAction<BaseSettings, Inst> {
	protected readonly defaultInterval = 60;
	protected readonly logger = streamDeck.logger.createScope("Tracker info");

	protected create(base: BaseInstance<BaseSettings>): Inst {
		return { ...base, tracker: undefined, error: undefined, name: undefined, firmware: undefined };
	}

	protected reset(inst: Inst): void {
		inst.tracker = undefined;
		inst.error = undefined;
		inst.name = undefined;
		inst.firmware = undefined;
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

	private state(inst: Inst): InfoState {
		const name = inst.name ?? dogName(inst.settings);
		const c = inst.tracker;
		if (c) return { kind: "ok", name, model: c.model, edition: c.edition, firmware: c.firmware, reportTime: c.reportTime, updating: inst.inFlight };
		if (inst.error) return { kind: "error", name, message: inst.error };
		return { kind: "loading", name };
	}

	protected async draw(inst: Inst): Promise<void> {
		const st = this.state(inst);
		const body = infoKeyBody(st);
		let detail = st.kind === "error" ? st.message : "Checking…";
		if (st.kind === "ok") {
			const fw = splitFirmware(st.firmware);
			detail = [[st.model, editionName(st.edition)].filter(Boolean).join(", "), `Firmware ${fw.version}`, st.reportTime ? `Report ${formatClock(st.reportTime)}` : ""].filter(Boolean).join(". ");
		}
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
			const c = inst.tracker;
			if (c.firmware !== inst.firmware) {
				this.logger.info(`${pet.name}'s tracker ${c.trackerId}: ${c.model} ${c.edition}, firmware ${c.firmware}${inst.firmware ? ` (was ${inst.firmware})` : ""}, capabilities ${c.capabilities?.join(", ")}`);
				inst.firmware = c.firmware;
			}
		} catch (e) {
			inst.error = (e as Error).message;
			this.logger.error(`${name}: ${(e as Error).stack ?? e}`);
		} finally {
			inst.inFlight = false;
			await this.draw(inst);
		}
	}
}
