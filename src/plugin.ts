import streamDeck from "@elgato/streamdeck";

import { BatteryAction } from "./actions/battery";
import { LocationAction, MapAction } from "./actions/location";
import { FindAction } from "./actions/find";
import { InfoAction } from "./actions/info";
import { LiveAction } from "./actions/live";
import { PackAction } from "./actions/pack";
import { ActivityAction, BarkingAction, BreathingAction, HealthOverviewAction, HeartAction, ScratchingAction, SleepAction } from "./actions/health";
import { setAutoLive } from "./auto-live";
import { distanceMode } from "./geo";
import { onLoginChange } from "./login";
import { checkLogin, setDistanceMode, setGlobalLogin, setPropertyFile, setRequestLog, setRequestSpacing, startRecording } from "./pets";
import { spacingFrom } from "./tractive";
import type { GlobalSettings } from "./settings";

streamDeck.logger.setLevel("info");
const tractiveLog = streamDeck.logger.createScope("Tractive");
const autoLiveLog = streamDeck.logger.createScope("Auto Live");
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
onLoginChange(() => {
	for (const a of actions) a.redrawAll();
});

function apply(s: GlobalSettings): void {
	setGlobalLogin(s);
	setPropertyFile(s.propertyFile);
	setRequestSpacing(spacingFrom(s.requestSpacingMs));
	setDistanceMode(distanceMode(s.distanceMode));
	setAutoLive(s.autoLive, s.autoLiveAfterMin, (m) => autoLiveLog.info(m));
}

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
	apply(ev.settings);
	void checkLogin();
	for (const a of actions) a.refreshAll();
});

await streamDeck.connect();
apply(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
void checkLogin();
startRecording((m) => tractiveLog.warn(m));
