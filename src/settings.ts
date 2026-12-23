/**
 * Settings. Values from the Property Inspector can arrive as strings, so everything is normalised
 * here before use.
 */
import type { View } from "./render";

export const DEFAULT_INTERVAL_MINUTES = 2;
export const MIN_INTERVAL_MINUTES = 1;

/** Per key or dial. */
export type PetSettings = {
	dogName?: string;
	view?: View | string;
	intervalMinutes?: number | string;
	showPhoto?: boolean | string;
};

/** Plugin-wide. Optional: without them the plugin uses tractive-mcp's saved login. */
export type GlobalSettings = {
	email?: string;
	password?: string;
	/** Optional GeoJSON file with a property boundary, named areas and gates. */
	propertyFile?: string;
	/** Milliseconds between requests to Tractive; blank = 1000, 0 = no delay. */
	requestSpacingMs?: number | string;
	/** "app" (sum of fixes, like the Tractive app; default) or "smoothed". */
	distanceMode?: string;
	/** When to start Live mode by itself: "off" (default), "red", or "amber" (amber or red). */
	autoLive?: string;
	/** Minutes a pet must stay amber before Live mode starts; blank = 2, 0 = at once. */
	autoLiveAfterMin?: number | string;
};

export type Resolved = {
	dogName: string;
	view: View;
	intervalMinutes: number;
	showPhoto: boolean;
};

function toNumber(v: unknown): number | undefined {
	if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
	if (typeof v === "string" && v.trim() !== "") {
		const n = Number(v.trim());
		return Number.isFinite(n) ? n : undefined;
	}
	return undefined;
}

export function resolve(raw: PetSettings | undefined): Resolved {
	const s = raw ?? {};
	const dogName = typeof s.dogName === "string" && s.dogName.trim() ? s.dogName.trim() : "";
	const view: View = s.view === "map" ? "map" : "text";
	const n = toNumber(s.intervalMinutes);
	const intervalMinutes = n === undefined ? DEFAULT_INTERVAL_MINUTES : Math.max(MIN_INTERVAL_MINUTES, n);
	const showPhoto = !(s.showPhoto === false || s.showPhoto === "false");
	return { dogName, view, intervalMinutes, showPhoto };
}
