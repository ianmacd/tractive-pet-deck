import streamDeck, { action, type DialDownEvent, type TouchTapEvent, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { trackerCommand, findPet } from "../pets";
import { dialSvg, keySvg, liveKeyBody } from "../health-render";
import { expect, liveState, pressMeans, secondsLeft, watch } from "../live";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

type Inst = BaseInstance<BaseSettings> & {
	trackerId: string | undefined;
	error: string | undefined;
	tick: NodeJS.Timeout | undefined;
	unwatch: (() => void) | undefined;
};

/** Live mode: press to switch it on or off. The key shows Tractive's own state and time left. */
@action({ UUID: "com.ian.tractive-dog.live" })
export class LiveAction extends BasePetAction<BaseSettings, Inst> {
	/** The push channel keeps the state current; the timer only finds the pet again. */
	protected readonly defaultInterval = 60;
	protected readonly logger = streamDeck.logger.createScope("Live");

	protected create(base: BaseInstance<BaseSettings>): Inst {
		return { ...base, trackerId: undefined, error: undefined, tick: undefined, unwatch: undefined };
	}

	override async onWillAppear(ev: WillAppearEvent<BaseSettings>): Promise<void> {
		await super.onWillAppear(ev);
		const inst = this.instances.get(ev.action.id);
		if (!inst) return;
		inst.unwatch = watch(
			(id) => {
				if (id === inst.trackerId) void this.draw(inst);
			},
			(m) => this.logger.info(m),
		);
		// Count down the time left.
		inst.tick = setInterval(() => {
			if (liveState(inst.trackerId ?? "").active) void this.draw(inst);
		}, 5_000);
	}

	override onWillDisappear(ev: WillDisappearEvent<BaseSettings>): void {
		const inst = this.instances.get(ev.action.id);
		if (inst?.tick) clearInterval(inst.tick);
		inst?.unwatch?.();
		super.onWillDisappear(ev);
	}

	protected reset(inst: Inst): void {
		inst.trackerId = undefined;
		inst.error = undefined;
	}

	protected async onShortPress(inst: Inst): Promise<void> {
		await this.toggle(inst);
	}

	protected async onLongPress(inst: Inst): Promise<void> {
		await this.toggle(inst);
	}

	override async onDialDown(ev: DialDownEvent<BaseSettings>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (inst) await this.toggle(inst);
	}

	override async onTouchTap(ev: TouchTapEvent<BaseSettings>): Promise<void> {
		const inst = this.instances.get(ev.action.id);
		if (inst) await this.toggle(inst);
	}

	protected async refresh(id: string): Promise<void> {
		const inst = this.instances.get(id);
		if (!inst) return;
		try {
			inst.trackerId = (await findPet(dogName(inst.settings))).trackerId;
		} catch (e) {
			inst.error = (e as Error).message;
		}
		await this.draw(inst);
	}

	protected async draw(inst: Inst): Promise<void> {
		const name = dogName(inst.settings);
		const s = liveState(inst.trackerId ?? "");
		const left = secondsLeft(s);
		const body = liveKeyBody({ name, active: s.active, pending: s.pending, secondsLeft: left, busy: inst.inFlight, error: inst.error });
		const detail = inst.error ?? (s.pending ? "Waiting for the tracker…" : s.active ? `Live mode on${left !== undefined ? `, ${Math.ceil(left / 60)} min left` : ""}. Press to stop.` : s.active === false ? "Live mode off. Press to start." : "Press to start Live mode.");
		await this.show(inst, keySvg(body), dialSvg(body, `${name} live`, detail));
	}

	private async toggle(inst: Inst): Promise<void> {
		if (inst.inFlight) return;
		inst.inFlight = true;
		inst.error = undefined;
		await this.draw(inst);
		const name = dogName(inst.settings);
		try {
			const pet = await findPet(name);
			inst.trackerId = pet.trackerId;
			const wanted = pressMeans(pet.trackerId);
			if (wanted === "nothing") {
				this.logger.info(`${pet.name}: Live mode had only just come on, so this press doesn't stop it`);
				return;
			}
			const on = wanted === "on";
			const res = await trackerCommand(pet, "live_tracking", on);
			this.logger.info(`${pet.name}: Live mode ${on ? "on" : "off"} asked${res.pending ? " (pending)" : ""}`);
			expect(pet.trackerId, on);
		} catch (e) {
			inst.error = "Couldn't reach the tracker";
			this.logger.error(`${name}: Live mode failed: ${(e as Error).stack ?? e}`);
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
}

