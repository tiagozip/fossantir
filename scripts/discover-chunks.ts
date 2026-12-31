import { readdir, readFile, writeFile } from "node:fs/promises";

const root = process.argv[2];
const outPath = process.argv[3];
const cas = `${root}/assets/content-addressable-storage/frontend`;

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescapeHtml = (text: string) =>
  text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[1] === "x" || body[1] === "X") return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return named[body] ?? entity;
  });
const stem = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};

const entries = await readdir(cas);
const have = new Set(entries.map(stem));
const hexRef = /[0-9a-f]{64}/g;
const mapper = /\.(u|miniCssF)=/g;
const found = new Set<string>();

for (const name of entries.filter((file) => file.endsWith(".js"))) {
  const text = await readFile(`${cas}/${name}`, "utf8");
  for (const match of text.matchAll(mapper)) {
    const segment = text.slice(match.index + match[0].length, match.index + match[0].length + 200000);
    const comma = segment.indexOf(",r.g=");
    const cut = comma === -1 ? segment.indexOf("})[e]") : comma;
    const limit = cut > 0 ? cut : 20000;
    const ext = match[1] === "u" ? ".js" : ".css";
    for (const [sha] of segment.slice(0, limit).matchAll(hexRef)) found.add(sha + ext);
  }
}

const literalRef = /content-addressable-storage\/frontend\/([0-9a-f]{64})(\.js|\.css)/g;
for (const name of ["workspace/compass.body", "workspace/hubble.body", "workspace/narrative.body"]) {
  const text = unescapeHtml(await readFile(`${root}/${name}`, "utf8"));
  for (const [, sha, ext] of text.matchAll(literalRef)) found.add(sha + ext);
}

const missing = [...found].filter((name) => !have.has(stem(name))).sort();
console.log(`have ${have.size} files, referenced ${found.size}, missing ${missing.length}`);
console.log(
  `missing js ${missing.filter((name) => name.endsWith(".js")).length}, css ${missing.filter((name) => name.endsWith(".css")).length}`,
);
await writeFile(outPath, JSON.stringify(missing, null, 0));
