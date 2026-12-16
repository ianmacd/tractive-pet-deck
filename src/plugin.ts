import streamDeck from "@elgato/streamdeck";

import { BatteryAction } from "./actions/battery";
import { LocationAction, MapAction } from "./actions/location";
import { FindAction } from "./actions/find";
import { InfoAction } from "./actions/info";
import { LiveAction } from "./actions/live";
import { PackAction } from "./actions/pack";
import { ActivityAction, BarkingAction, BreathingAction, HealthOverviewAction, HeartAction, ScratchingAction, SleepAction } from "./actions/health";
import { distanceMode } from "./geo";
import { setDistanceMode, setGlobalLogin, setPropertyFile, setRequestLog, setRequestSpacing } from "./pets";
import { spacingFrom } from "./tractive";
import type { GlobalSettings } from "./settings";

streamDeck.logger.setLevel("info");
const tractiveLog = streamDeck.logger.createScope("Tractive");
setRequestLog((m) => tractiveLog.warn(m));

const actions = [
	new LocationAction(),
	new MapAction(),
	new PackAction(),
	new LiveAction(),
	new HealthOverviewAction(),
	new ActivityAction(),
	new SleepAction(),
	new HeartAction(),
	new BreathingAction(),
	new ScratchingAction(),
	new BarkingAction(),
	new BatteryAction(),
	new FindAction(),
	new InfoAction(),
];
for (const a of actions) streamDeck.actions.registerAction(a);

function apply(s: GlobalSettings): void {
	setGlobalLogin(s);
	setPropertyFile(s.propertyFile);
	setRequestSpacing(spacingFrom(s.requestSpacingMs));
	setDistanceMode(distanceMode(s.distanceMode));
}

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
	apply(ev.settings);
	for (const a of actions) a.refreshAll();
});

await streamDeck.connect();
apply(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
