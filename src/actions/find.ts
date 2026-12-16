import streamDeck, { action, type DialDownEvent, type DialRotateEvent, type TouchTapEvent } from "@elgato/streamdeck";

import { trackerCommand, findPet } from "../pets";
import { dialSvg, findKeyBody, keySvg } from "../health-render";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

/** The light switches itself off after this long, so it isn't left on by mistake. */
const LIGHT_MS = 5 * 60_000;
/** The beeping stops after this long. */
const BEEP_MS = 30_000;

type Inst = BaseInstance<BaseSettings> & {
	light: boolean;
	beep: boolean;
	error: string | undefined;
	lightTimer: NodeJS.Timeout | undefined;
	beepTimer: NodeJS.Timeout | undefined;
};

/**
 * Press: light on, press again: off. Hold: beep (stops by itself after 30 s, or on the next press).
 * Dial: press or tap for the light, turn right to beep and left to stop.
 */
@action({ UUID: "com.ian.tractive-dog.find" })
export class FindAction extends BasePetAction<BaseSettings, Inst> {
	/** Nothing to poll: the timer only redraws. */
	protected readonly defaultInterval = 60;
	protected readonly logger = streamDeck.logger.createScope("Find");

	protected create(base: BaseInstance<BaseSettings>): Inst {
		return { ...base, light: false, beep: false, error: undefined, lightTimer: undefined, beepTimer: undefined };
	}

	protected reset(inst: Inst): void {
		inst.error = undefined;
	}

	protected async onShortPress(inst: Inst): Promise<void> {
		if (inst.beep) await this.set(inst, "beep", false);
		else await this.set(inst, "light", !inst.light);
	}

	protected async onLongPress(inst: Inst): Promise<void> {
		await this.set(inst, "beep", true);
	}

	override async onDialDown(ev: DialDownEvent<BaseSettings>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (inst) await this.onShortPress(inst);
	}

	override async onTouchTap(ev: TouchTapEvent<BaseSettings>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (inst) await this.onShortPress(inst);
	}

	override async onDialRotate(ev: DialRotateEvent<BaseSettings>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (inst) await this.set(inst, "beep", ev.payload.ticks > 0);
	}

	protected async refresh(id: string): Promise<void> {
		const inst = this.instances.get(id);
		if (inst) await this.draw(inst);
	}

	protected async draw(inst: Inst): Promise<void> {
		const name = dogName(inst.settings);
		const body = findKeyBody({ name, light: inst.light, beep: inst.beep, busy: inst.inFlight, error: inst.error });
		const detail = inst.error ?? (inst.beep ? "Beeping. Press to stop." : inst.light ? "Light on. Press to switch off." : "Press: light. Turn right: beep.");
		await this.show(inst, keySvg(body), dialSvg(body, `Find ${name}`, detail));
	}

	private async set(inst: Inst, what: "light" | "beep", on: boolean): Promise<void> {
		if (inst.inFlight) return;
		inst.inFlight = true;
		inst.error = undefined;
		await this.draw(inst);
		const name = dogName(inst.settings);
		try {
			const pet = await findPet(name);
			const res = await trackerCommand(pet, what === "light" ? "led_control" : "buzzer_control", on);
			this.logger.info(`${pet.name}: ${what} ${on ? "on" : "off"}${res.pending ? " (pending)" : ""}`);
			inst[what] = on;
			const timerKey = what === "light" ? "lightTimer" : "beepTimer";
			if (inst[timerKey]) clearTimeout(inst[timerKey]);
			inst[timerKey] = on ? setTimeout(() => void this.set(inst, what, false), what === "light" ? LIGHT_MS : BEEP_MS) : undefined;
		} catch (e) {
			inst.error = `Couldn't reach the tracker`;
			this.logger.error(`${name}: ${what} ${on ? "on" : "off"} failed: ${(e as Error).stack ?? e}`);
			if (this.live(inst)) await inst.action.showAlert().catch(() => undefined);
			setTimeout(() => {
				inst.error = undefined;
				void this.draw(inst);
			}, 10_000);
		} finally {
			inst.inFlight = false;
			await this.draw(inst);
		}
	}

	override onWillDisappear(ev: Parameters<BasePetAction<BaseSettings, Inst>["onWillDisappear"]>[0]): void {
		const inst = this.instances.get(ev.action.id);
		if (inst?.lightTimer) clearTimeout(inst.lightTimer);
		if (inst?.beepTimer) clearTimeout(inst.beepTimer);
		super.onWillDisappear(ev);
	}
}
