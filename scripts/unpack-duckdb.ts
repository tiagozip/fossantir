import { DuckDBInstance, type DuckDBBlobValue } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

type Shard = { sha256: string; size: number; name: string; url: string };
type Manifest = { repo: string; tag: string; shards: Shard[] };

const out = "bundles/frontend";
const dist = "dist";
const manifestPath = "dist/manifest.json";

await mkdir(out, { recursive: true });
await mkdir(dist, { recursive: true });

const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (...args: unknown[]) => console.log(`[${stamp()}]`, ...args);
const die = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const fileSha = async (path: string) => {
  const hash = createHash("sha256");
  for await (const block of createReadStream(path, { highWaterMark: 1 << 20 })) hash.update(block);
  return hash.digest("hex");
};

const download = async (shard: Shard, repo: string, tag: string) => {
  const path = `${dist}/${shard.name}`;
  const tmp = `${path}.part`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let response: Response;
    try {
      response = await fetch(shard.url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await Bun.write(tmp, response);
  } catch (error) {
    if (!Bun.which("gh")) die(`download failed for ${shard.name} (${error}) and gh is not installed`);
    log(`https failed for ${shard.name} (${error}), using gh release download`);
    await rm(tmp, { force: true });
    const proc = Bun.spawn(
      ["gh", "release", "download", tag, "--repo", repo, "--pattern", shard.name, "--output", tmp, "--clobber"],
      { stdout: "inherit", stderr: "inherit" },
    );
    if ((await proc.exited) !== 0) throw new Error(`gh release download failed for ${shard.name}`);
  }
  if ((await fileSha(tmp)) !== shard.sha256) {
    await rm(tmp, { force: true });
    die(`downloaded ${shard.name} has the wrong sha256`);
  }
  await rename(tmp, path);
};

const fetchMissing = async (only: Set<string>) => {
  if (!(await Bun.file(manifestPath).exists())) return;
  const manifest: Manifest = await Bun.file(manifestPath).json();
  for (const shard of manifest.shards) {
    if (only.size && !only.has(shard.name)) continue;
    const path = `${dist}/${shard.name}`;
    const existing = await stat(path).catch(() => null);
    if (existing?.size === shard.size && (await fileSha(path)) === shard.sha256) continue;
    log(`downloading ${shard.name} (${(shard.size / 1e6).toFixed(1)}MB)`);
    await download(shard, manifest.repo, manifest.tag);
  }
};

const only = new Set(process.argv.slice(2).map((arg) => (arg.endsWith(".duckdb") ? arg : `foundry-bundles-${arg}.duckdb`)));
await fetchMissing(only);

const sources = (await readdir(dist))
  .filter((name) => name.startsWith("foundry-bundles-") && name.endsWith(".duckdb"))
  .filter((name) => !only.size || only.has(name))
  .map((name) => `${dist}/${name}`)
  .sort();
if (!sources.length) die(`no ${dist}/foundry-bundles-*.duckdb found`);

const have = new Set(
  (await readdir(out))
    .filter((name) => !name.startsWith("."))
    .map((name) => name.slice(0, name.lastIndexOf("."))),
);
let written = 0;
let skip = 0;
let bad = 0;

for (const db of sources) {
  const instance = await DuckDBInstance.create(db, { access_mode: "READ_ONLY" });
  const connection = await instance.connect();
  await connection.run("SET memory_limit='4GB'");
  const result = await connection.runAndReadAll("SELECT sha, ext, gz FROM bundles");
  const rows = await result.getRows();
  connection.closeSync();
  instance.closeSync();
  for (const [sha, ext, gz] of rows as [string, string, DuckDBBlobValue][]) {
    if (have.has(sha)) {
      skip++;
      continue;
    }
    const data = gunzipSync(gz.bytes);
    if (createHash("sha256").update(data).digest("hex") !== sha) {
      bad++;
      continue;
    }
    await writeFile(`${out}/${sha}.${ext}`, data);
    written++;
  }
  log(`${db.split("/").pop()}: unpacked ${written} so far`);
}
log(`done: ${written} written, ${skip} already present, ${bad} bad-hash`);
