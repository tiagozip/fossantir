import { readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const bundles = `${root}/bundles/frontend`;
const dataDir = `${root}/server/data`;

const pyDumps = (value: unknown, sortKeys: boolean): string => {
  if (Array.isArray(value)) return `[${value.map((item) => pyDumps(item, sortKeys)).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (sortKeys) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${pyDumps(key, false)}: ${pyDumps(item, sortKeys)}`).join(", ")}}`;
  }
  return JSON.stringify(value).replace(/[\u0080-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
};

const body = String.raw`"((?:query|mutation|subscription) ([A-Za-z0-9_]+)[^"\\]*(?:\\.[^"\\]*)*)"`;
const withHash = new RegExp(String.raw`def:${body},dependencies:\[[^\]]*\],hash:"([a-f0-9]{64})"`, "g");
const anyDef = new RegExp(`def:${body}`, "g");
const fragBody = String.raw`"(fragment ([A-Za-z0-9_]+) on [A-Za-z0-9_]+[^"\\]*(?:\\.[^"\\]*)*)"`;
const fragDef = new RegExp(`def:${fragBody}`, "g");

const byFragment = new Map<string, string[]>();
const byHash: Record<string, string> = {};
const byName = new Map<string, string>();
const variants = new Map<string, string[]>();

for (const file of (await readdir(bundles)).filter((name) => name.endsWith(".js"))) {
  const text = await Bun.file(`${bundles}/${file}`).text();
  for (const [, definition, , hash] of text.matchAll(withHash)) byHash[hash] = JSON.parse(`"${definition}"`);
  for (const [, definition, name] of text.matchAll(fragDef)) {
    const list = byFragment.get(name) ?? [];
    list.push(JSON.parse(`"${definition}"`));
    byFragment.set(name, list);
  }
  for (const [, definition, name] of text.matchAll(anyDef)) {
    const query = JSON.parse(`"${definition}"`);
    if (!byName.has(name)) byName.set(name, query);
    const list = variants.get(name) ?? [];
    if (!list.includes(query)) list.push(query);
    variants.set(name, list);
  }
}

await writeFile(`${dataDir}/persisted-query-hashes.json`, pyDumps(byHash, true));

const manifestPath = `${dataDir}/persisted-queries.json`;
const manifest: Record<string, string> = await Bun.file(manifestPath).json();
const added = [...byName].filter(([name]) => !Object.hasOwn(manifest, name));
for (const [name, query] of added) manifest[name] = query;
await writeFile(manifestPath, pyDumps(manifest, false));
console.log(`hashes ${Object.keys(byHash).length} names added ${added.length} total names ${Object.keys(manifest).length}`);

const head = /^fragment ([A-Za-z0-9_]+) on ([A-Za-z0-9_]+)\s*\{(.*)\}\s*$/s;
const spreadRef = /\.\.\.([A-Za-z0-9_]+)/g;

const topFields = (text: string) => {
  const fields = new Map<string, boolean>();
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if ("{(".includes(char)) {
      depth++;
      index++;
      continue;
    }
    if ("})".includes(char)) {
      depth--;
      index++;
      continue;
    }
    if (depth !== 0 || !(/[A-Za-z]/.test(char) || char === "_" || char === ".")) {
      index++;
      continue;
    }
    let end = index;
    while (end < text.length && (/[A-Za-z0-9]/.test(text[end]) || text[end] === "_" || text[end] === ".")) end++;
    let token = text.slice(index, end);
    index = end;
    let rest = text.slice(index).trimStart();
    if (rest.startsWith(":")) {
      const alias = token;
      rest = rest.slice(1).trimStart();
      let next = 0;
      while (next < rest.length && (/[A-Za-z0-9]/.test(rest[next]) || rest[next] === "_")) next++;
      index = text.length - rest.length + next;
      rest = rest.slice(next).trimStart();
      token = alias;
    }
    if (token.startsWith("...")) continue;
    if (rest.startsWith("(")) {
      let close = 0;
      for (let position = 0; position < rest.length; position++) {
        if (rest[position] === "(") close++;
        if (rest[position] === ")") close--;
        if (close === 0) {
          rest = rest.slice(position + 1).trimStart();
          break;
        }
      }
    }
    fields.set(token, (fields.get(token) ?? false) || rest.startsWith("{"));
  }
  return fields;
};

const conflicts = (left: string, right: string) => {
  const a = topFields(left);
  const b = topFields(right);
  return [...a].some(([name, value]) => b.has(name) && value !== b.get(name));
};

const squash = (text: string) => text.trim().split(/\s+/).join(" ");

const merge = (current: string, incoming: string) => {
  const a = head.exec(current);
  const b = head.exec(incoming);
  if (!a || !b) return current;
  if (conflicts(a[3], b[3])) return current;
  if (squash(a[3]).includes(squash(b[3]))) return current;
  return `fragment ${a[1]} on ${a[2]} {\n${a[3].trim()}\n${b[3].trim()}\n}`;
};

const spreads = (text: string) => [...text.matchAll(spreadRef)].map((match) => match[1]);

const reachesItself = (name: string, table: Record<string, string>) => {
  const seen = new Set<string>();
  const stack = spreads(table[name]);
  while (stack.length) {
    const current = stack.pop() ?? "";
    if (current === name) return true;
    if (seen.has(current) || !Object.hasOwn(table, current)) continue;
    seen.add(current);
    stack.push(...spreads(table[current]));
  }
  return false;
};

const closure = (name: string, table: Record<string, string>) => {
  const seen = new Set<string>();
  const stack = [name];
  while (stack.length) {
    const current = stack.pop() ?? "";
    if (seen.has(current) || !Object.hasOwn(table, current)) continue;
    seen.add(current);
    stack.push(...spreads(table[current]));
  }
  return seen.size;
};

const fragmentsPath = `${dataDir}/persisted-fragments.json`;
const fragments: Record<string, string> = await Bun.file(fragmentsPath).json();

let addedFragments = 0;
let merged = 0;
for (const [name, definitions] of byFragment) {
  const before = Object.hasOwn(fragments, name) ? fragments[name] : undefined;
  let combined = before ?? definitions[0];
  for (const definition of definitions) combined = merge(combined, definition);
  if (before === undefined) addedFragments++;
  else if (combined !== before) merged++;
  fragments[name] = combined;
}

let reverted = 0;
for (const [name, definitions] of byFragment) {
  if (definitions.length < 2) continue;
  if (reachesItself(name, fragments) || closure(name, fragments) > 40) {
    fragments[name] = definitions[0];
    reverted++;
  }
}
await writeFile(fragmentsPath, pyDumps(fragments, false));
console.log(`fragments added ${addedFragments} merged ${merged} reverted ${reverted} total ${Object.keys(fragments).length}`);

const multiVariants = Object.fromEntries([...variants].filter(([, list]) => list.length > 1));
await writeFile(`${dataDir}/persisted-query-variants.json`, pyDumps(multiVariants, true));
console.log(`query name variants ${Object.keys(multiVariants).length}`);
