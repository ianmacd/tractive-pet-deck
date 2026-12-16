import streamDeck, { action, type DialDownEvent, type TouchTapEvent } from "@elgato/streamdeck";

import { findPet, readHealth } from "../pets";
import { type Health, type HealthState, type Page, dialSvg, grade, healthKeyBody, healthPageTitle, keySvg, toHealth } from "../health-render";
import { type BaseInstance, type BaseSettings, BasePetAction, dogName } from "./base";

type HealthSettings = BaseSettings;

type Inst = BaseInstance<HealthSettings> & { health: Health | undefined; error: string | undefined; name: string | undefined };


/** One health measure per key. Press: refresh now. */
abstract class HealthPageAction extends BasePetAction<HealthSettings, Inst> {
	protected readonly defaultInterval = 10;
	protected abstract readonly page: Page;

	protected create(base: BaseInstance<HealthSettings>): Inst {
		return { ...base, health: undefined, error: undefined, name: undefined };
	}

	protected reset(inst: Inst): void {
		inst.health = undefined;
		inst.error = undefined;
		inst.name = undefined;
	}

	protected async onShortPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	protected async onLongPress(inst: Inst): Promise<void> {
		await this.refresh(inst.action.id, true);
	}

	override async onDialDown(ev: DialDownEvent<HealthSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	override async onTouchTap(ev: TouchTapEvent<HealthSettings>): Promise<void> {
		await this.refresh(ev.action.id, true);
	}

	private state(inst: Inst): HealthState {
		const name = inst.name ?? dogName(inst.settings);
		if (inst.error && !inst.health) return { kind: "error", name, message: inst.error };
		if (inst.health) return { kind: "ok", name, health: inst.health, updating: inst.inFlight };
		return { kind: "loading", name };
	}

	protected async draw(inst: Inst): Promise<void> {
		const pages = [this.page];
		const index = 0;
		const st = this.state(inst);
		const body = healthKeyBody(st, pages, index);
		await this.show(inst, keySvg(body), dialSvg(body, `${st.name} · ${healthPageTitle(pages, index)}`, this.dialDetail(st, pages, index)));
	}

	private dialDetail(st: HealthState, pages: readonly Page[], index: number): string {
		if (st.kind !== "ok") return st.kind === "error" ? st.message : "Checking…";
		const h = st.health;
		const page = pages[((index % pages.length) + pages.length) % pages.length]!;
		switch (page) {
			case "overview":
			case "activity":
				return h.activity ? `${Math.round(h.activity.minutes)} of ${h.activity.goal} active min` : "No activity data";
			case "sleep":
				return h.sleep ? `Night ${fmt(h.sleep.night)}, naps ${fmt(h.sleep.day)}, calm ${fmt(h.sleep.calm)}` : "No sleep data";
			case "heart":
				return grade("heart", h.heart).word;
			case "breathing":
				return grade("breathing", h.breathing).word;
			case "scratch":
				return grade("scratch", h.scratch).word;
			case "bark":
				return grade("bark", h.bark).word;
		}
	}

	protected async refresh(id: string, force: boolean): Promise<void> {
		const inst = this.instances.get(id);
		if (!inst || inst.inFlight) return;
		inst.inFlight = true;
		await this.draw(inst);
		const name = dogName(inst.settings);
		try {
			const pet = await findPet(name);
			const raw = await readHealth(pet, force, (m) => this.logger.info(m));
			const h = toHealth(raw as Record<string, unknown>);
			// Barking is a dog thing: say so for any other pet, rather than "no data".
			inst.health = pet.kind && pet.kind !== "dog" ? { ...h, bark: { status: "NOT_FOR_THIS_PET" } } : h;
			inst.name = pet.name;
			inst.error = undefined;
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

const scope = (n: string) => streamDeck.logger.createScope(n);

@action({ UUID: "com.ian.tractive-dog.health" })
export class HealthOverviewAction extends HealthPageAction {
	protected readonly page = "overview" as const;
	protected readonly logger = scope("Health");
}
@action({ UUID: "com.ian.tractive-dog.activity" })
export class ActivityAction extends HealthPageAction {
	protected readonly page = "activity" as const;
	protected readonly logger = scope("Activity");
}
@action({ UUID: "com.ian.tractive-dog.sleep" })
export class SleepAction extends HealthPageAction {
	protected readonly page = "sleep" as const;
	protected readonly logger = scope("Sleep");
}
@action({ UUID: "com.ian.tractive-dog.heart" })
export class HeartAction extends HealthPageAction {
	protected readonly page = "heart" as const;
	protected readonly logger = scope("Heart");
}
@action({ UUID: "com.ian.tractive-dog.breathing" })
export class BreathingAction extends HealthPageAction {
	protected readonly page = "breathing" as const;
	protected readonly logger = scope("Breathing");
}
@action({ UUID: "com.ian.tractive-dog.scratching" })
export class ScratchingAction extends HealthPageAction {
	protected readonly page = "scratch" as const;
	protected readonly logger = scope("Scratching");
}
@action({ UUID: "com.ian.tractive-dog.barking" })
export class BarkingAction extends HealthPageAction {
	protected readonly page = "bark" as const;
	protected readonly logger = scope("Barking");
}

function fmt(min: number): string {
	const m = Math.round(min);
	return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}
