import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";

type Row = [string, string, string, number, Buffer];
type Shard = { instance: DuckDBInstance; connection: DuckDBConnection };

const dist = "dist";
const source = process.env.FOUNDRY_HOST ?? "foundry.example.com";
const maxShardBytes = 55_000_000;
const maxBatchRows = 100;
const maxBatchBytes = 4_000_000;
const assetExts = new Set(["ttf", "woff", "woff2", "eot", "png", "jpg", "jpeg", "gif", "ico", "webp"]);
const shaName = /^([0-9a-f]{64})\.([a-z0-9]+)$/;

const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (...args: unknown[]) => console.log(`[${stamp()}]`, ...args);
const die = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const packedAt = () => new Date().toLocaleString("sv-SE");
const shardIndex = (path: string) => Number(path.replace(/^.*foundry-bundles-/, "").replace(/\.duckdb$/, ""));

const classify = (ext: string, data: Buffer) => {
  if (ext === "css") return "css";
  if (ext === "svg") return "svg";
  if (assetExts.has(ext)) return "asset";
  const head = data.subarray(0, 3000);
  if (data.length < 40000 && (data.includes("data:image/svg+xml") || data.includes("<svg"))) return "svg";
  if (data.length < 40000 && (head.includes("data:image/png") || head.includes("data:image/jpeg") || head.includes("data:font/"))) return "asset";
  const scan = data.subarray(0, 60000);
  if (scan.includes(".u=") || scan.includes(".miniCssF=")) return "runtime";
  const start = data.subarray(0, 400);
  if (start.includes("JsonpFunction") || start.includes("webpackJsonp") || start.includes("__esModule")) return "chunk";
  return "other";
};

const insertBundles = async (connection: DuckDBConnection, rows: Row[]) => {
  const statement = await connection.prepare("INSERT OR IGNORE INTO bundles VALUES (?,?,?,?,?)");
  for (const [sha, ext, kind, size, gz] of rows) {
    statement.bindVarchar(1, sha);
    statement.bindVarchar(2, ext);
    statement.bindVarchar(3, kind);
    statement.bindInteger(4, size);
    statement.bindBlob(5, gz);
    await statement.run();
  }
};

const insertMeta = async (connection: DuckDBConnection, pairs: [string, string][]) => {
  const statement = await connection.prepare("INSERT INTO meta VALUES (?,?)");
  for (const [key, value] of pairs) {
    statement.bindVarchar(1, key);
    statement.bindVarchar(2, value);
    await statement.run();
  }
};

class Packer {
  index: number;
  shard: (Shard & { path: string }) | null = null;

  constructor(index: number) {
    this.index = index;
  }

  async open() {
    const path = `${dist}/foundry-bundles-${this.index}.duckdb`;
    if (await Bun.file(path).exists()) die(`refusing to overwrite ${path}`);
    const instance = await DuckDBInstance.create(path);
    const connection = await instance.connect();
    await connection.run("SET memory_limit='4GB'");
    await connection.run("CREATE TABLE bundles(sha VARCHAR PRIMARY KEY, ext VARCHAR, kind VARCHAR, size INTEGER, gz BLOB)");
    await connection.run("CREATE TABLE meta(key VARCHAR, value VARCHAR)");
    this.shard = { instance, connection, path };
    log(`opened shard ${this.index}`);
    return this.shard;
  }

  async put(rows: Row[]) {
    const shard = this.shard ?? (await this.open());
    await insertBundles(shard.connection, rows);
    await shard.connection.run("CHECKPOINT");
    if ((await stat(shard.path)).size >= maxShardBytes) await this.close();
  }

  async close() {
    const shard = this.shard;
    if (!shard) return;
    const { instance, connection, path } = shard;
    const [[count]] = await (await connection.runAndReadAll("SELECT count(*) FROM bundles")).getRows();
    await insertMeta(connection, [
      ["source", source],
      ["packed_at", packedAt()],
      ["compression", "gzip"],
      ["shard", String(this.index)],
      ["rows", String(count)],
    ]);
    await connection.run("CHECKPOINT");
    connection.closeSync();
    instance.closeSync();
    log(`shard ${this.index}: ${count} rows, ${((await stat(path)).size / 1e6).toFixed(1)}MB`);
    this.shard = null;
    this.index++;
  }
}

const main = async () => {
  if (process.argv.length !== 3) die("usage: bun scripts/pack-new-chunks.ts <bundles dir>");
  const src = process.argv[2];
  if (!(await stat(src).catch(() => null))?.isDirectory()) die(`not a directory: ${src}`);
  await mkdir(dist, { recursive: true });

  const shards = (await readdir(dist))
    .filter((name) => name.startsWith("foundry-bundles-") && name.endsWith(".duckdb"))
    .map((name) => `${dist}/${name}`);
  const have = new Set<string>();
  for (const path of shards) {
    const instance = await DuckDBInstance.create(path, { access_mode: "READ_ONLY" });
    const connection = await instance.connect();
    const rows = await (await connection.runAndReadAll("SELECT sha FROM bundles")).getRows();
    for (const [sha] of rows) have.add(String(sha));
    connection.closeSync();
    instance.closeSync();
  }
  log(`${have.size} sha256 already packed in ${shards.length} shards`);

  const packer = new Packer(Math.max(-1, ...shards.map(shardIndex)) + 1);
  let pending: Row[] = [];
  let pendingBytes = 0;
  const seen = new Set<string>();
  let added = 0;
  let bad = 0;
  for (const name of (await readdir(src)).sort()) {
    const match = shaName.exec(name);
    if (!match) continue;
    const [, sha, ext] = match;
    if (have.has(sha) || seen.has(sha)) continue;
    const data = await readFile(`${src}/${name}`);
    if (sha256(data) !== sha) {
      log(`bad hash, skipped: ${name}`);
      bad++;
      continue;
    }
    seen.add(sha);
    const gz = gzipSync(data, { level: 6 });
    pending.push([sha, ext, classify(ext, data), data.length, gz]);
    pendingBytes += gz.length;
    added++;
    if (pending.length >= maxBatchRows || pendingBytes >= maxBatchBytes) {
      await packer.put(pending);
      pending = [];
      pendingBytes = 0;
    }
  }
  if (pending.length) await packer.put(pending);
  await packer.close();
  log(`done: ${added} new files packed, ${bad} bad-hash`);
};

await main();
