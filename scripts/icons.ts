/** Regenerates the plugin's icons: a map pin with a paw. */
import { mkdirSync, writeFileSync } from "node:fs";

import { svgToPng } from "./svg-to-png";

const P = "com.ian.tractive-dog.sdPlugin/imgs";
const pin = (fg: string, hole: string) =>
	`<path d="M50 6C32 6 18 20 18 38c0 24 32 56 32 56s32-32 32-56C82 20 68 6 50 6z" fill="${fg}"/>` +
	`<g fill="${hole}"><ellipse cx="50" cy="45" rx="11" ry="9"/><ellipse cx="36" cy="31" rx="5" ry="6.5"/><ellipse cx="46" cy="24" rx="5" ry="6.5"/><ellipse cx="57" cy="24" rx="5" ry="6.5"/><ellipse cx="66" cy="32" rx="5" ry="6.5"/></g>`;
const svg = (body: string, bg?: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${bg ? `<rect width="100" height="100" fill="${bg}"/>` : ""}${body}</svg>`;

const mono = svg(pin("#FFFFFF", "#000000").replace('fill="#000000"', 'fill="#000000" fill-opacity="0"'));
// Monochrome icons need a real hole: draw the paw as a cut-out with an even-odd path instead.
const cut = svg(`<g><path d="M50 6C32 6 18 20 18 38c0 24 32 56 32 56s32-32 32-56C82 20 68 6 50 6z" fill="#FFFFFF"/><g fill="#2D2D2D">${pin("none", "#2D2D2D").split("</path>")[1]}</g></g>`);
const colour = svg(`<g transform="translate(14 12) scale(0.72)">${pin("#E2B56A", "#16211B")}</g>`, "#16211B");

for (const [file, s, sizes] of [
	["actions/status/icon", cut, [20, 40]],
	["plugin/category-icon", cut, [28, 56]],
	["actions/status/key", colour, [72, 144]],
	["plugin/marketplace", colour, [288, 576]],
] as const) {
	writeFileSync(`${P}/${file}.png`, svgToPng(s, sizes[0]));
	writeFileSync(`${P}/${file}@2x.png`, svgToPng(s, sizes[1]));
}
void mono;
console.log("icons written");

// The Health, Battery and Find actions: list icons (white, transparent) and default key images.
const heart = (fill: string) => `<path d="M50 86C14 62 8 38 22 24c10-10 24-8 28 4c4-12 18-14 28-4c14 14 8 38-28 62z" fill="${fill}"/>`;
const ecg = `<path d="M10 54h22l6-12 8 26 8-34 6 20h30" fill="none" stroke="#16211B" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
const batt = (fill: string, level: string) => `<rect x="12" y="30" width="68" height="40" rx="7" fill="none" stroke="${fill}" stroke-width="6"/><rect x="82" y="42" width="8" height="16" rx="2" fill="${fill}"/><rect x="20" y="38" width="38" height="24" rx="3" fill="${level}"/>`;
const bulb = (fill: string) => `<circle cx="50" cy="46" r="18" fill="${fill}"/><g stroke="${fill}" stroke-width="5" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => { const r = (a * Math.PI) / 180; return `<path d="M${50 + 26 * Math.sin(r)} ${46 - 26 * Math.cos(r)}L${50 + 36 * Math.sin(r)} ${46 - 36 * Math.cos(r)}"/>`; }).join("")}</g><path d="M30 84h40" stroke="${fill}" stroke-width="6" stroke-linecap="round"/>`;
const mapIcon = (fill: string, hot: boolean) => `<path d="M14 26l22-8 28 8 22-8v58l-22 8-28-8-22 8z" fill="none" stroke="${fill}" stroke-width="6" stroke-linejoin="round"/>` + (hot ? `<circle cx="50" cy="52" r="16" fill="#FF6A3D" fill-opacity="0.5"/><circle cx="50" cy="52" r="9" fill="#FFE14D"/>` : `<circle cx="50" cy="52" r="10" fill="${fill}"/>`);
const ring = (fill: string, track: string) => `<circle cx="50" cy="50" r="32" fill="none" stroke="${track}" stroke-width="12"/><path d="M50 18A32 32 0 1 1 22.3 66" fill="none" stroke="${fill}" stroke-width="12" stroke-linecap="round"/>`;
const moon = (fill: string) => `<path d="M62 14a36 36 0 1 0 24 52A30 30 0 0 1 62 14z" fill="${fill}"/>`;
const rings = (fill: string) => `<circle cx="50" cy="50" r="12" fill="${fill}"/><circle cx="50" cy="50" r="24" fill="none" stroke="${fill}" stroke-width="5"/><circle cx="50" cy="50" r="36" fill="none" stroke="${fill}" stroke-width="5" stroke-opacity="0.6"/>`;
const claws = (fill: string) => [28, 46, 64].map((x) => `<path d="M${x} 16q16 26 10 68" fill="none" stroke="${fill}" stroke-width="9" stroke-linecap="round"/>`).join("");
const bubble = (fill: string, bars: string) => `<path d="M18 18h64a8 8 0 0 1 8 8v40a8 8 0 0 1-8 8H46l-16 14V74H18a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8z" fill="${fill}"/>` + [30, 42, 54, 66].map((x, i) => `<rect x="${x}" y="${46 - [6, 14, 10, 4][i]!}" width="6" height="${[12, 28, 20, 8][i]}" rx="3" fill="${bars}"/>`).join("");
const packIcon = (a: string, b: string, line: string) => `<path d="M14 26l22-8 28 8 22-8v58l-22 8-28-8-22 8z" fill="none" stroke="${line}" stroke-width="6" stroke-linejoin="round"/><circle cx="36" cy="46" r="10" fill="${a}"/><circle cx="62" cy="58" r="10" fill="${b}"/>`;
const broadcast = (fill: string) => `<circle cx="50" cy="50" r="9" fill="${fill}"/>` + [[50, 130], [230, 310]].flatMap(([a0, a1]) => [20, 33].map((r) => { const p = (a: number) => [50 + r * Math.sin((a * Math.PI) / 180), 50 - r * Math.cos((a * Math.PI) / 180)]; const [x0, y0] = p(a0!); const [x1, y1] = p(a1!); return `<path d="M${x0!.toFixed(1)} ${y0!.toFixed(1)}A${r} ${r} 0 0 1 ${x1!.toFixed(1)} ${y1!.toFixed(1)}" fill="none" stroke="${fill}" stroke-width="6" stroke-linecap="round"/>`; })).join("");
const chip = (fill: string, pins: string) => `<rect x="24" y="24" width="52" height="52" rx="7" fill="none" stroke="${fill}" stroke-width="6"/><rect x="38" y="38" width="24" height="24" rx="3" fill="${fill}"/>` + [36, 50, 64].map((p) => `<path d="M${p} 12v10M${p} 78v10M12 ${p}h10M78 ${p}h10" stroke="${pins}" stroke-width="5" stroke-linecap="round"/>`).join("");
const extra: [string, string, string][] = [
	["info", svg(chip("#FFFFFF", "#FFFFFF")), svg(`<g transform="translate(8 8) scale(0.84)">${chip("#45D0E8", "#45D0E8")}</g>`, "#101418")],
	["pack", svg(packIcon("#FFFFFF", "#FFFFFF", "#FFFFFF")), svg(`<g transform="translate(8 8) scale(0.84)">${packIcon("#FFC83D", "#4FC3F7", "#FFFFFF")}</g>`, "#16211B")],
	["live", svg(broadcast("#FFFFFF")), svg(`<g transform="translate(8 8) scale(0.84)">${broadcast("#FF4D4D")}</g>`, "#101418")],
	["map", svg(mapIcon("#FFFFFF", false)), svg(`<g transform="translate(8 8) scale(0.84)">${mapIcon("#FFFFFF", true)}</g>`, "#16211B")],
	["activity", svg(ring("#FFFFFF", "#FFFFFF33")), svg(`<g transform="translate(8 8) scale(0.84)">${ring("#8BEA1F", "#FFFFFF22")}</g>`, "#16211B")],
	["sleep", svg(moon("#FFFFFF")), svg(`<g transform="translate(10 10) scale(0.8)">${moon("#FFE9A8")}</g>`, "#141C44")],
	["breathing", svg(rings("#FFFFFF")), svg(`<g transform="translate(8 8) scale(0.84)">${rings("#45D0E8")}</g>`, "#0C1A20")],
	["scratching", svg(claws("#FFFFFF")), svg(`<g transform="translate(10 10) scale(0.8)">${claws("#3FBF6A")}</g>`, "#14110E")],
	["barking", svg(bubble("#FFFFFF", "#000000")), svg(`<g transform="translate(8 8) scale(0.84)">${bubble("#B98CFF", "#16101F")}</g>`, "#16101F")],
	["heart", svg(heart("#FFFFFF")), svg(`<g transform="translate(10 10) scale(0.8)">${heart("#FF6B81")}${ecg}</g>`, "#16211B")],
	["health", svg(`${ring("#FFFFFF", "#FFFFFF33")}<g transform="translate(32 32) scale(0.36)">${heart("#FFFFFF")}</g>`), svg(`<g transform="translate(8 8) scale(0.84)">${ring("#8BEA1F", "#FFFFFF22")}<g transform="translate(32 32) scale(0.36)">${heart("#FF6B81")}</g></g>`, "#16211B")],
	["battery", svg(batt("#FFFFFF", "#FFFFFF")), svg(`<g transform="translate(6 6) scale(0.88)">${batt("#FFFFFF", "#3FBF6A")}</g>`, "#16211B")],
	["find", svg(bulb("#FFFFFF")), svg(`<g transform="translate(8 8) scale(0.84)">${bulb("#FFE14D")}</g>`, "#16211B")],
];
for (const [name, list, key] of extra) {
	mkdirSync(`${P}/actions/${name}`, { recursive: true });
	writeFileSync(`${P}/actions/${name}/icon.png`, svgToPng(list, 20));
	writeFileSync(`${P}/actions/${name}/icon@2x.png`, svgToPng(list, 40));
	writeFileSync(`${P}/actions/${name}/key.png`, svgToPng(key, 72));
	writeFileSync(`${P}/actions/${name}/key@2x.png`, svgToPng(key, 144));
}
