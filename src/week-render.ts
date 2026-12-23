/** Draws the seven-day bar charts (activity, distance, sleep) and today's distance, as key art. */
import { S, STATE_COLOUR, header, noDataPage, progressColour, t } from "./health-render";
import type { DistanceMode } from "./geo";
import { type DayRecord, WEEK, lastWeek } from "./history";

export type Measure = "active" | "distance" | "sleep";

/** A past day whose data stops before this hour isn't a full day: drawn faint, left out of averages. */
const FULL_DAY_S = 18 * 3600;

export type WeekDay = { label: string; today: boolean; value?: number; awake?: number; goal?: number; partial: boolean };

const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

export function weekOf(days: Readonly<Record<string, DayRecord>>, measure: Measure, mode: DistanceMode, now = new Date()): WeekDay[] {
	return lastWeek(now).map(({ key, start }, i, all) => {
		const r = days[key];
		const today = i === all.length - 1;
		const base = { label: LETTERS[start.getDay()]!, today };
		if (measure === "distance") return { ...base, value: r?.distance?.fixes ? r.distance[mode] : undefined, partial: false };
		const partial = !today && (r?.until ?? 0) < FULL_DAY_S;
		if (measure === "active") return { ...base, value: r?.active, goal: r?.goal, partial };
		const slept = r?.night === undefined && r?.day === undefined ? undefined : (r.night ?? 0) + (r.day ?? 0);
		return { ...base, value: slept, awake: r?.awake, partial };
	});
}

export function formatValue(measure: Measure, v: number): string {
	if (measure === "distance") return `${(v / 1000).toFixed(1)} km`;
	const m = Math.round(v);
	return measure === "active" ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/** The average of the full days before today, or undefined if there are none yet. */
export function weekAverage(days: WeekDay[]): number | undefined {
	const full = days.filter((d) => !d.today && !d.partial && d.value !== undefined);
	return full.length ? full.reduce((a, d) => a + d.value!, 0) / full.length : undefined;
}

/** The line above the bars: the average, or today's figure while there's no full day to average. */
function headline(measure: Measure, days: WeekDay[]): string {
	const avg = weekAverage(days);
	if (avg !== undefined) return `avg ${formatValue(measure, avg)}`;
	const today = days.at(-1)?.value;
	return today === undefined ? "" : `today ${formatValue(measure, today)}`;
}

const TOP = 48;
const BASE = 121;
const PITCH = 18;
const BAR = 13;
const X0 = (S - WEEK * PITCH) / 2 + (PITCH - BAR) / 2;
const DISTANCE_COLOUR = "#45D0E8";

/** A bar with a rounded top, standing on `bottom`. */
function bar(x: number, bottom: number, h: number, fill: string, round: boolean, opacity: number): string {
	const r = round ? Math.min(3, h) : 0;
	const top = bottom - h;
	return `<path d="M${x} ${bottom.toFixed(1)}V${(top + r).toFixed(1)}Q${x} ${top.toFixed(1)} ${x + r} ${top.toFixed(1)}H${x + BAR - r}Q${x + BAR} ${top.toFixed(1)} ${x + BAR} ${(top + r).toFixed(1)}V${bottom.toFixed(1)}z" fill="${fill}" fill-opacity="${opacity}"/>`;
}

export function weekKeyBody(name: string, measure: Measure, days: WeekDay[]): string {
	const title = measure === "distance" ? "Distance" : measure === "sleep" ? "Sleep" : "Activity";
	if (days.every((d) => d.value === undefined)) return noDataPage(name, `${title}, 7 days`, 0, 1);
	const sleep = measure === "sleep";
	const parts = [`<rect width="${S}" height="${S}" fill="${sleep ? "#121A40" : "#101418"}"/>`, header(name)];
	parts.push(t(S / 2, 38, 15, 700, "#FFFFFF", headline(measure, days)));

	// Sleep is out of a whole day; the others are scaled to the week's largest.
	const max = sleep ? 1440 : Math.max(1, ...days.map((d) => d.value ?? 0));
	const px = (v: number) => (Math.min(v, max) / max) * (BASE - TOP);
	days.forEach((d, i) => {
		const x = X0 + i * PITCH;
		const opacity = d.partial ? 0.4 : 1;
		if (d.value === undefined) parts.push(`<circle cx="${x + BAR / 2}" cy="${BASE - 3}" r="1.8" fill="#FFFFFF" fill-opacity="0.3"/>`);
		else if (sleep) {
			const asleep = px(d.value);
			const awake = px(d.awake ?? 0);
			if (asleep > 0) parts.push(bar(x, BASE, asleep, STATE_COLOUR.SLEEP!, awake < 2, opacity));
			if (awake >= 2) parts.push(bar(x, BASE - asleep - 1, awake - 1, STATE_COLOUR.ACTIVE!, true, opacity));
		} else {
			const fill = measure === "distance" ? DISTANCE_COLOUR : progressColour(d.goal ? d.value / d.goal : 1);
			parts.push(bar(x, BASE, Math.max(1.5, px(d.value)), fill, true, opacity));
		}
		parts.push(t(x + BAR / 2, 136, 12, d.today ? 800 : 600, d.today ? "#FFFFFF" : "#8F98A1", d.label));
	});
	parts.push(`<path d="M8 ${BASE + 0.5}H${S - 8}" stroke="#FFFFFF" stroke-opacity="0.25" stroke-width="1"/>`);
	const goal = days.filter((d) => d.goal).at(-1)?.goal;
	if (measure === "active" && goal && goal <= max) {
		const y = (BASE - px(goal)).toFixed(1);
		parts.push(`<path d="M6 ${y}H${S - 6}" stroke="#FFFFFF" stroke-opacity="0.75" stroke-width="1.5" stroke-dasharray="4 3"/>`);
	}
	return parts.join("");
}

/** The words beside the chart on a dial. */
export function weekDetail(measure: Measure, days: WeekDay[]): string {
	const avg = weekAverage(days);
	const today = days.at(-1)?.value;
	const bits = [
		avg !== undefined ? `Average ${formatValue(measure, avg)}` : undefined,
		today !== undefined ? `today ${formatValue(measure, today)}` : undefined,
		measure === "active" && days.some((d) => d.goal) ? `goal met on ${days.filter((d) => d.goal && (d.value ?? 0) >= d.goal).length} of ${days.filter((d) => d.value !== undefined).length} days` : undefined,
	].filter(Boolean);
	return bits.length ? bits.join(", ") : "Nothing recorded yet";
}

/** Today's distance: one big figure over a winding trail. */
export function distanceTodayBody(name: string, metres: number | undefined): string {
	if (metres === undefined) return noDataPage(name, "Distance", 0, 1);
	const parts = [`<rect width="${S}" height="${S}" fill="#101418"/>`, header(name)];
	parts.push(`<path d="M24 54C48 28 62 78 84 52S112 40 118 50" fill="none" stroke="${DISTANCE_COLOUR}" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 8"/>`);
	parts.push(`<circle cx="120" cy="52" r="6" fill="${DISTANCE_COLOUR}"/>`);
	parts.push(t(S / 2, 102, 38, 700, "#FFFFFF", (metres / 1000).toFixed(1)));
	parts.push(t(S / 2, 124, 14, 600, "#C3CCD5", "km today"));
	return parts.join("");
}
