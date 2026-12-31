import { chromium } from "playwright-core";
import { capToken } from "../cap-token.cjs";

const origin = process.env.ORIGIN ?? "http://127.0.0.1:6410";
const password = process.env.PASSWORD;
if (!password) throw new Error("PASSWORD env var required");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
const login = await page.request.post(`${origin}/login/password`, {
	headers: { origin },
	data: { capToken: await capToken(origin), username: "admin", password },
});
if (!login.ok()) throw new Error(`login failed ${login.status()}`);

const api = async (path, method = "GET", data) => {
	const response = await page.request.fetch(`${origin}${path}`, {
		method,
		data,
		headers: { origin, "content-type": "application/json" },
	});
	return response.json().catch(() => undefined);
};

const projectName = `Browser check ${Date.now()}`;
const installed = await api(
	"/marketplace/api/block-set-installation/install",
	"POST",
	{
		createNewInstallations: {
			one: {
				targetLocation: {
					compass: {
						newProjectOrExistingFolder: {
							type: "newProject",
							newProject: { id: "p1" },
						},
					},
				},
				targetState: {
					targetVersion: {
						marketplaceRid:
							"ri.marketplace.main.marketplace.aipnow-reference-resources",
						blockSetVersionId: "flight-tracker-starter-1",
					},
				},
			},
		},
		createProjects: {
			p1: {
				namespaceRid: "ri.compass.main.folder.home",
				projectName,
			},
		},
	},
);
const jobRid = installed?.result?.jobSubmitted?.jobRid;
if (!jobRid) throw new Error(`install failed ${JSON.stringify(installed)}`);
const home = await api("/compass/api/folders/ri.compass.main.folder.home/children");
const projectRid = (home?.values ?? home ?? []).find(
	(item) => item.name === projectName,
)?.rid;
const children = await api(`/compass/api/folders/${projectRid}/children`);
const items = children?.values ?? children ?? [];
const ridOf = (type) => items.find((item) => item.rid?.includes(type))?.rid;
const mapRid = ridOf("opus.main.map") ?? ridOf("map");
const graphRid = ridOf("vertex") ?? ridOf("graph");

const report = { jobRid, projectRid, mapRid, graphRid };
if (mapRid) {
	await page.goto(`${origin}/workspace/map/view/${mapRid}`, {
		waitUntil: "networkidle",
	});
	await page.waitForTimeout(6000);
	await page.mouse.click(321, 80);
	await page.waitForTimeout(1500);
	const text = await page.locator("body").innerText();
	report.map = {
		airports: text.includes("Airports"),
		flights: text.includes("Flights"),
	};
	if (process.env.MAP_SHOT) await page.screenshot({ path: process.env.MAP_SHOT });
}
if (graphRid) {
	await page.goto(`${origin}/workspace/vertex/graph/${graphRid}`, {
		waitUntil: "networkidle",
	});
	await page.waitForTimeout(6000);
	const text = await page.locator("body").innerText();
	report.graph = {
		airports: text.includes("16 nodes"),
		flights: text.includes("Flight"),
	};
	if (process.env.GRAPH_SHOT) await page.screenshot({ path: process.env.GRAPH_SHOT });
}
const productId = `airport-network-${Date.now()}`;
await api("/marketplace/api/packaging/products", "POST", {
	id: productId,
	name: "Airport network",
});
const packaged = await api(
	`/marketplace/api/packaging/products/${productId}/versions/from-project`,
	"POST",
	{ projectRid },
);
const folder = await api("/compass/api/folders", "POST", {
	parentId: projectRid,
	name: "packaged copy",
});
const engine = await api(
	"/marketplace/api/block-set-installation/engine/install",
	"POST",
	{ productId, versionId: packaged.versionId, projectRid: folder.rid },
);
const copiedMap = engine.created?.find((item) => item.kind === "map")?.rid;
report.packaged = {
	version: packaged.version,
	blocks: packaged.manifest?.blocks.map((block) => block.kind),
	installed: engine.ok,
	copiedMap,
};
if (copiedMap) {
	await page.goto(`${origin}/workspace/map/view/${copiedMap}`, {
		waitUntil: "networkidle",
	});
	await page.waitForTimeout(6000);
	await page.mouse.click(321, 80);
	await page.waitForTimeout(1500);
	const text = await page.locator("body").innerText();
	report.packaged.mapLayers = text.includes("Airports") && text.includes("Flights");
	if (process.env.COPY_SHOT) await page.screenshot({ path: process.env.COPY_SHOT });
}
report.errors = errors;
console.log(JSON.stringify(report, null, 2));
await browser.close();
