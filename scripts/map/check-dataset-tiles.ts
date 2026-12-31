import { expect } from "../playwright-expect.ts";
import { capToken } from "../cap-token.cjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { mkdir, writeFile } from "node:fs/promises";

const origin = process.env.ORIGIN ?? "http://localhost:6308";
const username = process.env.FOSSANTIR_USER ?? "admin";
const password = process.env.FOSSANTIR_PASSWORD;
if (!password) throw new Error("FOSSANTIR_PASSWORD is not set");
const output = process.argv[2] ?? "/tmp/fossantir-dataset-tiles";
await mkdir(output, { recursive: true });
const name = "Airports dataset tiles";
const layer = {
  name,
  parentFolderRid: "ri.compass.main.folder.proj-demo",
  description: "seed airports dataset drawn from map-rendering-service vector tiles",
  previewViewport: null,
  layerDefinition: [
    {
      type: "mapboxStyleDefinition",
      mapboxStyleDefinition: {
        mapboxSource: {
          airports: {
            type: "vector",
            tiles: [`${origin}/map-rendering-service/api/tiles/ri.foundry.main.dataset.airports/{z}/{x}/{y}.mvt`],
            minzoom: 0,
            maxzoom: 14,
          },
        },
        mapboxDisplay: [
          {
            id: "airport-dots",
            type: "circle",
            source: "airports",
            "source-layer": "airports",
            paint: {
              "circle-radius": 10,
              "circle-color": "#FF2D55",
              "circle-stroke-color": "#FFFFFF",
              "circle-stroke-width": 2,
            },
          },
        ],
      },
    },
  ],
};
const errors: string[] = [];
const tiles: { url: string; status: number; type: string | null }[] = [];

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
  });
  page.on("response", (response) => {
    if (response.url().includes("/tiles/") && response.url().includes("map-rendering-service")) {
      tiles.push({ url: response.url(), status: response.status(), type: response.headers()["content-type"] ?? null });
    }
  });
  await page.route("**/*.palantirfoundry.com/**", (route) => route.abort());
  const login = await page.request.post(`${origin}/login/password`, { headers: { origin }, data: { capToken: await capToken(origin), username, password } });
  if (!login.ok()) throw new Error(`login failed with ${login.status()}`);
  const created = await page.request.post(`${origin}/opus-server/api/map-layer/v1`, { headers: { origin }, data: layer });
  if (!created.ok()) throw new Error(await created.text());
  console.log("created", await created.json());
  await page.goto(`${origin}/workspace/map`);
  const add = page.getByRole("button", { name: "Add to map" });
  await expect(add.first()).toBeVisible({ timeout: 90000 });
  await page.waitForTimeout(4000);
  console.log(
    "missing",
    await page.evaluate(() => {
      self.foundryVortexAppJsonpFunction.push([["probe"], { 999999991: (_m, _e, r) => { window.__req = r; } }, (r) => r(999999991)]);
      const need = ["100259", "172458", "176959", "178235", "212786", "214090", "222062", "230003", "263542", "264943", "282387", "309947", "326948", "368435", "373588", "410466", "428886", "451910", "493205", "508927", "544219", "564399", "567563", "571321", "576748", "59166", "606309", "63363", "648361", "65415", "660581", "660664", "664225", "702519", "785404", "79340", "815761", "827030", "910363", "922063", "969344", "976403", "980586", "981118", "992358"];
      return need.filter((id) => !(id in window.__req.m));
    }),
  );
  await add.first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${output}/dialog.png` });
  const seen: string[] = [];
  page.on("request", (request) => {
    seen.push(`${request.method()} ${request.url()}`);
  });
  await page.getByRole("tab", { name: "Overlays" }).click();
  await page.waitForTimeout(5000);
  await page.screenshot({ path: `${output}/overlays.png` });
  console.log(JSON.stringify([...errors.slice(-15), ...seen], null, 1));
  console.log(
    await page.evaluate(() =>
      ["foundryVortexAppJsonpFunction"].map((key) => [
        key,
        window[key].filter((chunk) => chunk[0].includes("26450")).map((chunk) => [chunk[0], Object.keys(chunk[1]).slice(0, 12)]),
        window[key].some((chunk) => chunk[1] && 496210 in chunk[1]),
        window[key].some((chunk) => chunk[1] && 942382 in chunk[1]),
        window[key].flatMap((chunk) => chunk[0]).filter((item) => [66347, 58550, 26450, "66347", "58550", "26450"].includes(item)),
      ]),
    ),
  );
  await page.locator("text=Search").first().click();
  await page.keyboard.type("Airports");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${output}/overlays-search.png` });
  console.log(JSON.stringify(seen.slice(-10), null, 1));
  await page.getByText(name, { exact: true }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Add Layer" }).click();
  await page.waitForTimeout(8000);
  await page.screenshot({ path: `${output}/map.png` });
  await writeFile(`${output}/results.json`, JSON.stringify({ errors, tiles }, null, 2));
  console.log(JSON.stringify({ tiles: tiles.slice(0, 8), errors: errors.slice(0, 8) }, null, 2));
  if (!tiles.some((tile) => tile.status === 200 && tile.type === "application/vnd.mapbox-vector-tile")) {
    throw new Error(JSON.stringify(tiles));
  }
} finally {
  await browser.close();
}
