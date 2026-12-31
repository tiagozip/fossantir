import { readdir, readFile, writeFile } from "node:fs/promises";

const casDirs = process.argv[2].split(",");
const outPath = process.argv[3];
const extra = process.argv.slice(4);

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescapeHtml = (text: string) =>
  text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[1] === "x" || body[1] === "X") return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return named[body] ?? entity;
  });
const extOf = (name: string) => name.slice(name.lastIndexOf("."));

const have = new Set<string>();
for (const dir of casDirs) for (const name of await readdir(dir)) have.add(name);

const hexRef = /[0-9a-f]{64}/g;
const literal = /([0-9a-f]{64})\.(js|css|svg|png|jpe?g|gif|webp|woff2?|ttf|eot|ico|json|wasm|map|mp4|webm|txt)\b/g;
const mapper = /\.(u|miniCssF|k)=(?:function|\(?\w*\)?\s*=>)/g;
const found = new Set<string>();

const scan = (raw: string) => {
  const text = unescapeHtml(raw);
  for (const [, sha, ext] of text.matchAll(literal)) found.add(`${sha}.${ext}`);
  for (const match of text.matchAll(mapper)) {
    const start = match.index + match[0].length;
    const segment = text.slice(start, start + 400000);
    const stops = [segment.indexOf(",r.g="), segment.indexOf(";r.g="), segment.indexOf("})[e]"), segment.indexOf("}[e]")].filter(
      (index) => index > 0,
    );
    const stop = stops.length ? Math.min(...stops) : 60000;
    const ext = match[1] === "miniCssF" ? "css" : "js";
    for (const [sha] of segment.slice(0, stop + 40).matchAll(hexRef)) found.add(`${sha}.${ext}`);
  }
};

const sourceExts = [".js", ".css", ".html", ".json"];
for (const dir of casDirs) {
  for (const name of await readdir(dir)) {
    if (!sourceExts.includes(extOf(name))) continue;
    scan(await readFile(`${dir}/${name}`, "utf8"));
  }
}

const extraExts = [".html", ".body", ".js", ".json", ".css"];
for (const dir of extra) {
  for await (const file of new Bun.Glob("**/*").scan({ cwd: dir, absolute: true, dot: true })) {
    if (!extraExts.includes(extOf(file))) continue;
    scan(await readFile(file, "utf8"));
  }
}

const skipPath = `${outPath}.skip`;
const skip = new Set<string>((await Bun.file(skipPath).exists()) ? await Bun.file(skipPath).json() : []);
const missing = [...found].filter((name) => !have.has(name) && !skip.has(name)).sort();

const byExt: Record<string, number> = {};
for (const name of missing) {
  const ext = extOf(name).slice(1);
  byExt[ext] = (byExt[ext] ?? 0) + 1;
}
console.log(`have ${have.size} files, referenced ${found.size}, missing ${missing.length} ${JSON.stringify(byExt)}`);
await writeFile(outPath, JSON.stringify(missing, null, 0));
