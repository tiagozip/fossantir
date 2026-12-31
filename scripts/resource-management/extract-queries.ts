import { readdir } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const bundles = `${root}/bundles/frontend`;
const prefixes = [
  "f7c6a028c9ab09206d254cac5e24c9e13646c0106e1bd31b78c6b9bd865019f7.js",
  "e0cc6f4c8c0f79d48faf5c0633cdd86dce045b82ab20d9341543416c81b881ac.js",
  "0467621c",
];

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fragmentRef = /\.\.\.([A-Za-z_][A-Za-z_0-9]*)/g;
const definitionName = (definition: string) => definition.trim().split(/\s+/)[1].split("(")[0].split("{")[0];

const known = (await Bun.file(`${root}/server/data/persisted-queries.json`).json()) as Record<string, string>;
const knownHashes = (await Bun.file(`${root}/server/data/persisted-query-hashes.json`).json()) as Record<string, string>;

const names = (await readdir(bundles)).filter((name) => prefixes.some((prefix) => name.startsWith(prefix)) && name.endsWith(".js"));
const texts = await Promise.all(names.map((name) => Bun.file(`${bundles}/${name}`).text()));

const defs = new Map<string, string>();
for (const text of texts) {
  for (const [, body] of text.matchAll(/def:"((?:[^"\\]|\\.)*)"/g)) {
    const definition = JSON.parse(`"${body}"`) as string;
    if (!/^(query|fragment|mutation) /.test(definition)) continue;
    defs.set(definitionName(definition), definition);
  }
}

const queries = new Map<string, string>();
for (const text of texts) {
  for (const match of text.matchAll(/def:"((?:query|mutation) (?:[^"\\]|\\.)*)"/g)) {
    const definition = JSON.parse(`"${match[1]}"`) as string;
    const name = definitionName(definition);
    const start = (match.index ?? 0) + match[0].length;
    const tail = /^,dependencies:\[.*?\],hash:("[a-f0-9]{64}"|[\w$]+)/s.exec(text.slice(start, start + 4000));
    if (!tail) continue;
    const value = tail[1];
    let queryHash: string;
    if (value.startsWith('"')) {
      queryHash = value.replaceAll('"', "");
    } else {
      const hashes = [...text.slice(0, match.index).matchAll(new RegExp(`\\b${escapeRegExp(value)}="([a-f0-9]{64})"`, "g"))];
      if (!hashes.length) continue;
      queryHash = hashes.at(-1)?.[1] ?? "";
    }
    if (Object.hasOwn(known, name) && Object.hasOwn(knownHashes, queryHash)) continue;
    const selected = new Map<string, string>([[name, definition]]);
    const pending = [name];
    while (pending.length) {
      for (const [, fragment] of selected.get(pending.pop() ?? "")?.matchAll(fragmentRef) ?? []) {
        if (selected.has(fragment) || !defs.has(fragment)) continue;
        selected.set(fragment, defs.get(fragment) ?? "");
        pending.push(fragment);
      }
    }
    queries.set(`${queryHash}:${name}`, [...selected.values()].join("\n"));
  }
}

const sorted = Object.fromEntries([...queries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const json = JSON.stringify(sorted, null, 2).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
await Bun.write(`${root}/server/data/resource-management-queries.json`, `${json}\n`);
console.log(queries.size);
