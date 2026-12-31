import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";

const root = new URL("../../", import.meta.url);

test("renders readable canvas link strokes and labels in light and dark forced colors while preserving custom link color", async () => {
	const styles = await Promise.all(
		["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()),
	);
	const markup = renderToStaticMarkup(
		<div className="gg-graph" style={{ height: 220 }}>
			<div className="gg-stage">
				<svg className="gg-canvas" width={360} height={220} role="img" aria-label="Graph canvas">
					<g className="gg-edge" data-testid="idle-edge">
						<line x1={30} y1={50} x2={300} y2={50} />
						<text x={165} y={46} textAnchor="middle">
							employs
						</text>
					</g>
					<g className="gg-edge gg-active" data-testid="active-edge">
						<line x1={30} y1={100} x2={300} y2={100} />
					</g>
					<g className="gg-edge" data-testid="styled-edge">
						<line x1={30} y1={150} x2={300} y2={150} style={{ stroke: "#cd4246" }} />
					</g>
				</svg>
			</div>
		</div>,
	);
	const browser = await chromium.launch();
	try {
		for (const colorScheme of ["light", "dark"] as const) {
			const page = await browser.newPage({ viewport: { width: 360, height: 220 }, forcedColors: "active", colorScheme });
			await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
			const paint = await page.evaluate(() => {
				const canvasBg = getComputedStyle(document.querySelector(".gg-graph") as HTMLElement).backgroundColor;
				const idle = getComputedStyle(document.querySelector('[data-testid="idle-edge"] line') as SVGLineElement);
				const label = getComputedStyle(document.querySelector('[data-testid="idle-edge"] text') as SVGTextElement);
				const active = getComputedStyle(document.querySelector('[data-testid="active-edge"] line') as SVGLineElement);
				const styled = getComputedStyle(document.querySelector('[data-testid="styled-edge"] line') as SVGLineElement);
				return {
					canvasBg,
					idleStroke: idle.stroke,
					idleOpacity: idle.opacity,
					labelFill: label.fill,
					labelHalo: label.stroke,
					activeStroke: active.stroke,
					styledStroke: styled.stroke,
				};
			});
			expect(paint.idleOpacity).toBe("1");
			expect(paint.idleStroke).not.toBe(paint.canvasBg);
			expect(paint.labelFill).toBe(paint.idleStroke);
			expect(paint.labelHalo).toBe(paint.canvasBg);
			expect(paint.activeStroke).not.toBe(paint.idleStroke);
			expect(paint.styledStroke).toBe("rgb(205, 66, 70)");
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
