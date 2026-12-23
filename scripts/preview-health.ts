/** Writes previews/health-sheet.png: the Health, Battery and Find keys and dials in sample states. */
import { mkdirSync, writeFileSync } from "node:fs";

import { type Health, PAGES, infoKeyBody, liveKeyBody, batteryKeyBody, dialSvg, findKeyBody, healthKeyBody, keySvg, toHealth } from "../src/health-render";
import { type WeekDay, distanceTodayBody, weekDetail, weekKeyBody } from "../src/week-render";
import { svgToPng } from "./svg-to-png";

const sample = toHealth({
	activity: { minutesGoal: 140, minutesActive: 98 },
	sleep: { minutesDaySleep: 140, minutesNightSleep: 560, minutesCalm: 210 },
	bark: { status: "NORMAL", dayOffset: -1 },
	restingHeartRate: { status: "ELEVATED", dayOffset: 0 },
	restingRespiratoryRate: { status: "NORMAL", dayOffset: 0 },
	scratch: { status: "OCCASIONAL", dayOffset: 0 },
});
// A busy day for a new tracker: goal beaten, health still learning.
const rex = toHealth({
	activityDataSyncedAt: "2026-01-15T18:00:00Z",
	activity: { minutesActive: 310, minutesGoal: 140 },
	sleep: { minutesDaySleep: 170, minutesNightSleep: 530, minutesCalm: 0 },
	bark: { status: "CALCULATING_BASELINE", dayOffset: 0 },
	restingHeartRate: { status: "CALCULATING_BASELINE", dayOffset: 0 },
	restingRespiratoryRate: { status: "CALCULATING_BASELINE", dayOffset: 0 },
	scratch: { status: "INFREQUENT", dayOffset: 0 },
	stateTimeline: { segments: [[0, 21600, "SLEEP"], [21600, 1800, "REST"], [23400, 7200, "ACTIVE"], [30600, 3600, "VERY_ACTIVE"], [34200, 9000, "REST"], [43200, 3600, "SLEEP"], [46800, 10800, "ACTIVE"], [57600, 3600, "VERY_ACTIVE"], [61200, 3600, "REST"], [64800, 1200, "OFF_PET"]].map(([startOffsetSeconds, durationSeconds, state]) => ({ startOffsetSeconds, durationSeconds, state })) },
});
const fresh: Health = toHealth({ activity: { minutesGoal: 140, minutesActive: 12 }, restingHeartRate: { status: "NOT_ENOUGH_DATA_TODAY" } });
const withNumbers: Health = { ...sample, heart: { status: "NORMAL", value: 68 }, breathing: { status: "ELEVATED", value: 31 }, activity: { minutes: 171, goal: 140 } };

const keys: [string, string][] = [];
PAGES.forEach((p, i) => keys.push([`Health: ${p}`, healthKeyBody({ kind: "ok", name: "Rex", health: sample }, [p], 0)]));
keys.push(["Heart with bpm", healthKeyBody({ kind: "ok", name: "Rex", health: withNumbers }, [PAGES[3]!], 0)]);
keys.push(["Breathing with rate", healthKeyBody({ kind: "ok", name: "Rex", health: withNumbers }, [PAGES[4]!], 0)]);
keys.push(["Goal beaten", healthKeyBody({ kind: "ok", name: "Rex", health: withNumbers }, [PAGES[1]!], 0)]);
keys.push(["Rex today: overview", healthKeyBody({ kind: "ok", name: "Rex", health: rex }, [PAGES[0]!], 0)]);
keys.push(["Rex today: activity", healthKeyBody({ kind: "ok", name: "Rex", health: rex }, [PAGES[1]!], 0)]);
keys.push(["Rex today: sleep", healthKeyBody({ kind: "ok", name: "Rex", health: rex }, [PAGES[2]!], 0)]);
keys.push(["Rex today: heart", healthKeyBody({ kind: "ok", name: "Rex", health: rex }, [PAGES[3]!], 0)]);
keys.push(["Rex today: scratch", healthKeyBody({ kind: "ok", name: "Rex", health: rex }, [PAGES[5]!], 0)]);
keys.push(["New tracker: overview", healthKeyBody({ kind: "ok", name: "Luna", health: fresh }, [PAGES[0]!], 0)]);
keys.push(["New tracker: heart", healthKeyBody({ kind: "ok", name: "Luna", health: fresh }, [PAGES[3]!], 0)]);
keys.push(["Battery 59 %", batteryKeyBody({ kind: "ok", name: "Rex", percent: 59, charging: false, powerSaving: true })]);
keys.push(["Battery low", batteryKeyBody({ kind: "ok", name: "Luna", percent: 14, charging: false, powerSaving: false })]);
keys.push(["Battery charging", batteryKeyBody({ kind: "ok", name: "Rex", percent: 72, charging: true, powerSaving: false })]);
keys.push(["Find: off", findKeyBody({ name: "Rex", light: false, beep: false })]);
keys.push(["Find: light on", findKeyBody({ name: "Rex", light: true, beep: false })]);
const unsynced = toHealth({ activity: { minutesActive: null, minutesGoal: null }, sleep: { minutesDaySleep: null }, bark: { status: "NOT_SYNCED_YET" }, scratch: { status: "NOT_SYNCED_YET" }, restingHeartRate: { status: "NOT_SYNCED_YET" }, restingRespiratoryRate: { status: "NOT_SYNCED_YET" } });
for (const p of ["heart", "activity", "overview"] as const) keys.push([`After midnight: ${p}`, healthKeyBody({ kind: "ok", name: "Rex", health: unsynced }, [p], 0)]);
keys.push(["Battery full", batteryKeyBody({ kind: "ok", name: "Luna", percent: 100, charging: false, powerSaving: true, batteryState: "FULL" })]);
keys.push(["Charging, full", batteryKeyBody({ kind: "ok", name: "Luna", percent: 100, charging: true, powerSaving: false, batteryState: "FULL" })]);
keys.push(["Tracker info", infoKeyBody({ kind: "ok", name: "Luna", model: "TG6XLC", edition: "BROWN-LINES", firmware: "012.222-TRV6-011-93df3c", reportTime: 1797379840 })]);
keys.push(["Live: unknown", liveKeyBody({ name: "Rex", active: undefined })]);
keys.push(["Live: off", liveKeyBody({ name: "Rex", active: false })]);
keys.push(["Live: starting", liveKeyBody({ name: "Rex", active: true, pending: true })]);
keys.push(["Live: on", liveKeyBody({ name: "Rex", active: true, secondsLeft: 272 })]);
keys.push(["Find: beeping", findKeyBody({ name: "Rex", light: false, beep: true })]);

const week = (values: (number | undefined)[], extra: (i: number) => Partial<WeekDay> = () => ({})): WeekDay[] =>
	values.map((value, i) => ({ label: "WTFSSMT"[i]!, today: i === 6, value, partial: false, ...extra(i) }));
const active = week([300, 128, 184, 231, 216, 96, 250], (i) => ({ goal: 200, partial: i === 1 }));
const slept = week([651, 640, 700, 586, 656, 690, 724], (i) => ({ awake: [780, 790, 730, 840, 770, 740, 400][i], partial: false }));
const walked = week([9600, 4100, 3800, 5200, 11400, 4700, 7300]);
keys.push(["Week: activity", weekKeyBody("Rex", "active", active)]);
keys.push(["Week: under goal", weekKeyBody("Rex", "active", week([90, 60, 110, 75, 130, 40, 55], () => ({ goal: 200 })))]);
keys.push(["Week: sleep", weekKeyBody("Rex", "sleep", slept)]);
keys.push(["Week: distance", weekKeyBody("Rex", "distance", walked)]);
keys.push(["Distance today", distanceTodayBody("Rex", 7300)]);
keys.push(["Week: first day", weekKeyBody("Rex", "active", week([undefined, undefined, undefined, undefined, undefined, undefined, 250], () => ({ goal: 200 })))]);
keys.push(["Week: sleep, first days", weekKeyBody("Rex", "sleep", week([undefined, undefined, undefined, undefined, undefined, 690, 724], () => ({ awake: 330 })))]);
keys.push(["Week: nothing yet", weekKeyBody("Rex", "active", week(Array(7).fill(undefined)))]);

const dials: [string, string][] = [
	["Dial: week", dialSvg(weekKeyBody("Rex", "active", active), "Activity, 7 days", weekDetail("active", active))],
	["Dial: week's distance", dialSvg(weekKeyBody("Rex", "distance", walked), "Distance, 7 days", weekDetail("distance", walked))],
	["Dial: health", dialSvg(keys[1]![1], "Rex · Activity", "98 of 140 active min")],
	["Dial: battery", dialSvg(keys[17]![1], "Rex's tracker", "59%, power saving")],
];

const S = 144;
const gap = 18;
const cols = 6;
let inner = "";
const label = (x: number, y: number, s: string) => `<text x="${x}" y="${y}" font-family="Segoe UI" font-size="12" font-weight="600" fill="#C8C8C8" text-anchor="middle">${s}</text>`;
keys.forEach(([name, body], i) => {
	const x = gap + (i % cols) * (S + gap);
	const y = gap + Math.floor(i / cols) * (S + 32);
	inner += `<g transform="translate(${x} ${y})">${keySvg(body).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</g>${label(x + S / 2, y + S + 18, name)}`;
});
const rowY = gap + Math.ceil(keys.length / cols) * (S + 32);
dials.forEach(([name, s], i) => {
	const x = gap + i * (200 + gap);
	inner += `<g transform="translate(${x} ${rowY})">${s.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</g>${label(x + 100, rowY + 118, name)}`;
});
const W = gap + cols * (S + gap);
const H = rowY + 140;
mkdirSync("previews", { recursive: true });
writeFileSync("previews/health-sheet.png", svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#0A0A0A"/>${inner}</svg>`, W * 1.5));
console.log("previews/health-sheet.png");
