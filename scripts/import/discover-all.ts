import { readdir, readFile, writeFile } from "node:fs/promises";

const cas = "bundles/frontend";
const have = new Set((await readdir(cas)).filter((name) => !name.startsWith("_t_") && !name.startsWith("_tmp_") && !name.startsWith("README")));
const haveSha = new Set([...have].map((name) => name.slice(0, name.lastIndexOf("."))));

const pathRef = /content-addressable-storage\/frontend\/([0-9a-f]{64})\.([a-z0-9]{2,6})/g;
const mapRef = /[:,{]\s*"?\d+"?\s*:\s*"([0-9a-f]{64})"/g;
const assetExt = "svg|woff2|woff|ttf|otf|eot|png|jpe?g|gif|webp|avif|wasm|json|ico|cur";
const bareRef = new RegExp(`[("'/=]([0-9a-f]{64})\\.(${assetExt})\\b`, "g");

const candidates = new Set<string>();
const mapShas = new Set<string>();
for (const name of (await readdir(cas)).filter((file) => file.endsWith(".js") || file.endsWith(".css"))) {
  const text = await readFile(`${cas}/${name}`, "latin1");
  for (const [, sha, ext] of text.matchAll(pathRef)) candidates.add(`${sha}.${ext}`);
  for (const [, sha] of text.matchAll(mapRef)) mapShas.add(sha);
  for (const [, sha, ext] of text.matchAll(bareRef)) candidates.add(`${sha}.${ext}`);
}

for (const sha of mapShas) {
  if (haveSha.has(sha)) continue;
  candidates.add(`${sha}.js`);
  candidates.add(`${sha}.css`);
}

const missing = [...candidates].filter((name) => !have.has(name)).sort();
await writeFile("har/missing-all.json", JSON.stringify(missing));

const byExt = new Map<string, number>();
for (const name of missing) {
  const ext = name.slice(name.lastIndexOf(".") + 1);
  byExt.set(ext, (byExt.get(ext) ?? 0) + 1);
}
const lacking = [...mapShas].filter((sha) => !haveSha.has(sha)).length;
console.log(
  `map shas ${mapShas.size} (lack ${lacking}); missing ${missing.length}: ${JSON.stringify(Object.fromEntries([...byExt].sort((a, b) => b[1] - a[1])))}`,
);
