const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const bundles = `${root}/bundles/frontend`;
const out = `${root}/server/data/map-core-data`;
const cell = 64;
const columns = 32;

const iconsSource = await Bun.file(`${bundles}/c6f01f193e885f3d880631aadef9492884f440ffae2cf3cc2b73a7574bb9de21.js`).text();
const iconMap = new Map<string, number>();
for (const [, name, codepoint] of iconsSource.matchAll(/"iconName":"([^"]+)","tags":"[^"]*","group":"[^"]*","codepoint":(\d+)\}/g)) {
  iconMap.set(name, Number(codepoint));
}
const icons = [...iconMap].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const font = Buffer.from(await Bun.file(`${bundles}/d46ce84645b0e7bf98bcc5ba3167738e1a47dcb37f9aa77c2dee3fb1b3283b98.ttf`).arrayBuffer()).toString("base64");

const shells = (
  await Array.fromAsync(
    new Bun.Glob("chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell").scan({
      cwd: `${homedir()}/Library/Caches/ms-playwright`,
      absolute: true,
    }),
  ).catch(() => [])
).sort();
const browser = shells.length ? await chromium.launch({ executablePath: shells.at(-1) }) : await chromium.launch();
const page = await browser.newPage();
const result = await page.evaluate(
  async ([fontData, iconList, size, perRow]: [string, [string, number][], number, number]) => {
    const face = new FontFace("bp20", `url(data:font/ttf;base64,${fontData})`);
    await face.load();
    document.fonts.add(face);
    const rows = Math.ceil(iconList.length / perRow);
    const canvas = document.createElement("canvas");
    canvas.width = size * perRow;
    canvas.height = size * rows;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    context.fillStyle = "#ffffff";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `${size * 0.8}px bp20`;
    const mapping: Record<string, { width: number; height: number; xOffset: number; yOffset: number; pixelRatio: number }> = {};
    iconList.forEach(([name, codepoint], index) => {
      const x = (index % perRow) * size;
      const y = Math.floor(index / perRow) * size;
      context.fillText(String.fromCodePoint(codepoint), x + size / 2, y + size / 2);
      mapping[name] = { width: size, height: size, xOffset: x, yOffset: y, pixelRatio: 2 };
    });
    return { png: canvas.toDataURL("image/png").split(",")[1], mapping };
  },
  [font, icons, cell, columns] as [string, [string, number][], number, number],
);
await browser.close();

await mkdir(out, { recursive: true });
await Bun.write(`${out}/blueprint.png`, Buffer.from(result.png, "base64"));
await Bun.write(`${out}/blueprint.json`, JSON.stringify(result.mapping));
console.log(`wrote ${icons.length} icons to ${out}`);
