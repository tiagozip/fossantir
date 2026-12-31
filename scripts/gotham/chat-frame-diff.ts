import { createFrameOutput } from "./chat-frame-output";
import { chatFrameRegions } from "./chat-frame-regions";

const loadDependencies = async () => {
	try {
		const [{ default: pixelmatch }, { chromium }, { PNG }] = await Promise.all([import("pixelmatch"), import("playwright"), import("pngjs")]);
		return { pixelmatch, chromium, PNG };
	} catch (error) {
		throw new Error("chat frame comparison requires optional packages; run: bun add --no-save pixelmatch pngjs playwright", { cause: error });
	}
};

const { pixelmatch, chromium, PNG } = await loadDependencies();
const [referencePath, outputPath, mode = "single", scaleArgument = "1"] = process.argv.slice(2);
const scale = Number(scaleArgument);
if (!referencePath || !outputPath || !["single", "multi", "europa"].includes(mode) || !Number.isFinite(scale) || scale < 0.25 || scale > 2) throw new Error("usage: bun scripts/gotham/chat-frame-diff.ts reference.png output-directory [single|multi|europa] [scale:0.25..2]");
const fonts = ["63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23", "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11", "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"];
const fontBodies = new Map(await Promise.all(fonts.map(async (font) => {
	const filename = `${font}.woff2`;
	try {
		return [filename, Buffer.from(await Bun.file(`bundles/frontend/${filename}`).bytes())] as const;
	} catch (cause) {
		throw new Error(`cannot read bundled Source Sans Pro font ${filename}; run from a worktree with bundles/frontend available`, { cause });
	}
})));
const output = await createFrameOutput(referencePath, outputPath);
const reference = PNG.sync.read(Buffer.from(await Bun.file(referencePath).bytes()));
const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
if (!build.success) throw new AggregateError(build.logs, "Gotham build failed");
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = await build.outputs.find((output) => output.path.endsWith(".css"))?.text();
const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const faces = fonts.map((font, index) => `@font-face{font-family:source-sans-pro;font-weight:${[400, 600, 700][index]};src:url(/fonts/${font}.woff2)}`).join("");
const channels = [{ id: "general", name: "General", kind: "channel" }, { id: "facilities", name: "Facilities", kind: "channel" }, { id: "logistics", name: "Logistics", kind: "channel" }];
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: Math.ceil(reference.width / scale), height: Math.ceil(reference.height / scale) }, deviceScaleFactor: scale });
	await page.routeWebSocket("**/gotham/ws/chat", (socket) => socket.send(JSON.stringify({ type: "ready" })));
	await page.route("http://localhost:8928/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === "/workspace/gothamChatApp") return route.fulfill({ contentType: "text/html", body: `<!doctype html><html class="bp6-dark"><meta charset="utf-8"><style>${faces}</style><link rel="stylesheet" href="/chat.css"><body class="bp6-dark"><div id="root"></div><script src="/chat.js"></script></body></html>` });
		if (path === "/chat.js") return route.fulfill({ contentType: "text/javascript", body: js });
		if (path === "/chat.css") return route.fulfill({ contentType: "text/css", body: `${blueprint}\n${css}` });
		if (path.startsWith("/fonts/")) {
			const body = fontBodies.get(path.slice("/fonts/".length));
			return body ? route.fulfill({ contentType: "font/woff2", body }) : route.fulfill({ status: 404 });
		}
		if (path === "/gotham/api/v1/channels") return route.fulfill({ json: { data: channels } });
		if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "user", displayName: "User", initials: "U" } });
		return route.fulfill({ json: { data: [] } });
	});
	await page.goto(`http://localhost:8928/workspace/gothamChatApp${mode === "europa" ? "?appearance=europa" : ""}`);
	await page.locator(mode === "europa" ? ".gx-ch-europa" : ".gx-ch-panel").waitFor();
	if (mode === "multi") {
		await page.locator(".gx-ch-menubar").getByRole("button", { name: "View", exact: true }).click();
		await page.locator(".bp6-popover-content").getByText("Multi-view", { exact: true }).click();
		await page.locator(".gx-ch-multi").waitFor();
		await page.locator(".bp6-popover-content").waitFor({ state: "hidden" });
	}
	const fontsLoaded = await page.evaluate(async () => {
		const faces = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
		return faces.every((matches) => matches.some((face) => face.status === "loaded"));
	});
	if (!fontsLoaded) throw new Error("source-sans-pro font faces did not load");
	try {
		const screenshot = await page.screenshot({ animations: "disabled", clip: { x: 0, y: 0, width: reference.width / scale, height: reference.height / scale } });
		await output.write("render.png", screenshot);
		const rendered = PNG.sync.read(screenshot);
		const diff = new PNG({ width: reference.width, height: reference.height });
		const mismatch = pixelmatch(reference.data, rendered.data, diff.data, reference.width, reference.height, { threshold: 0.1 });
		const overlay = new PNG({ width: reference.width, height: reference.height });
		for (let index = 0; index < overlay.data.length; index++) overlay.data[index] = Math.round((reference.data[index] + rendered.data[index]) / 2);
		const side = new PNG({ width: reference.width * 2, height: reference.height });
		PNG.bitblt(reference, side, 0, 0, reference.width, reference.height, 0, 0);
		PNG.bitblt(rendered, side, 0, 0, reference.width, reference.height, reference.width, 0);
		for (const [name, png] of Object.entries({ diff, overlay, side })) await output.write(`${name}.png`, PNG.sync.write(png));
		const regions = chatFrameRegions(mode, scale, reference.width, reference.height).map((region) => {
			const { x, y, width, height } = region;
			const crop = (source: typeof reference) => {
				const image = new PNG({ width, height });
				PNG.bitblt(source, image, x, y, width, height, 0, 0);
				return image.data;
			};
			const mismatch = pixelmatch(crop(reference), crop(rendered), null, width, height, { threshold: 0.1 });
			return { ...region, mismatch, percent: mismatch * 100 / (width * height) };
		});
		const report = { mode, scale, width: reference.width, height: reference.height, threshold: 0.1, fontsLoaded, mismatch, percent: mismatch * 100 / (reference.width * reference.height), regions, fixture: "three generic channels, no messages, bundled Source Sans Pro" };
		await output.write("result.json", `${JSON.stringify(report, null, 2)}\n`);
		console.log(JSON.stringify(report));
	} catch (error) {
		await output.rollback();
		throw error;
	}
} finally {
	await browser.close();
}
