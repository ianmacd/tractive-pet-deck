import { Resvg } from "@resvg/resvg-js";

/** Renders SVG to PNG with the system fonts (so Segoe UI is used on Windows). */
export function svgToPng(svg: string, width: number): Buffer {
	const resvg = new Resvg(svg, {
		fitTo: { mode: "width", value: width },
		font: { loadSystemFonts: true, defaultFontFamily: "Segoe UI" },
	});
	return resvg.render().asPng();
}
