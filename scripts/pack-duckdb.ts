import { type DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";

type Row = [string, string, string, number, Buffer];
type Shard = { instance: DuckDBInstance; connection: DuckDBConnection };

const src = "bundles/frontend";
const outDir = "dist";
const shardCount = Number(process.env.SHARDS ?? 4);
const base = process.env.FOUNDRY_HOST ?? "foundry.example.com";

const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (...args: unknown[]) => console.log(`[${stamp()}]`, ...args);
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

const classify = (ext: string, data: Buffer) => {
  if (ext === "css") return "css";
  const head = data.subarray(0, 3000);
  if (data.length < 40000 && (data.includes("data:image/svg+xml") || data.includes("<svg"))) return "svg";
  if (data.length < 40000 && (head.includes("data:image/png") || head.includes("data:image/jpeg") || head.includes("data:font/"))) return "asset";
  const scan = data.subarray(0, 60000);
  if (scan.includes(".u=") || scan.includes(".miniCssF=")) return "runtime";
  const start = data.subarray(0, 400);
  if (start.includes("JsonpFunction") || start.includes("webpackJsonp") || start.includes("__esModule")) return "chunk";
  return "other";
};

const openShard = async (path: string): Promise<Shard> => {
  const instance = await DuckDBInstance.create(path);
  const connection = await instance.connect();
  await connection.run("SET memory_limit='4GB'");
  await connection.run("CREATE TABLE bundles(sha VARCHAR PRIMARY KEY, ext VARCHAR, kind VARCHAR, size INTEGER, gz BLOB)");
  await connection.run("CREATE TABLE meta(key VARCHAR, value VARCHAR)");
  return { instance, connection };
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

const packedAt = () => new Date().toLocaleString("sv-SE");

await mkdir(outDir, { recursive: true });

const shards: Shard[] = [];
for (let i = 0; i < shardCount; i++) {
  const path = `${outDir}/foundry-bundles-${i}.duckdb`;
  await rm(path, { force: true });
  shards.push(await openShard(path));
}

const files = (await readdir(src)).filter(
  (name) => name.includes(".") && !name.startsWith(".") && !name.startsWith("README") && !name.startsWith("_tmp_"),
);

log(`packing ${files.length} files into ${shardCount} shards`);
const buckets: Row[][] = Array.from({ length: shardCount }, () => []);
let n = 0;
let bad = 0;
let raw = 0;
let comp = 0;
const kinds = new Map<string, number>();

for (const name of files) {
  const dot = name.lastIndexOf(".");
  const sha = name.slice(0, dot);
  const ext = name.slice(dot + 1);
  if (sha.length !== 64 || (ext !== "js" && ext !== "css")) continue;
  const data = await readFile(`${src}/${name}`);
  if (sha256(data) !== sha) {
    bad++;
    continue;
  }
  const gz = gzipSync(data, { level: 6 });
  const kind = classify(ext, data);
  kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  const index = Number.parseInt(sha.slice(0, 2), 16) % shardCount;
  buckets[index].push([sha, ext, kind, data.length, gz]);
  raw += data.length;
  comp += gz.length;
  n++;
  if (buckets[index].length >= 400) {
    await insertBundles(shards[index].connection, buckets[index]);
    buckets[index] = [];
  }
  if (n % 2000 === 0) log(`${n} done (${(raw / 1e6).toFixed(0)}MB -> ${(comp / 1e6).toFixed(0)}MB)`);
}

for (let i = 0; i < shardCount; i++) {
  const { instance, connection } = shards[i];
  if (buckets[i].length) await insertBundles(connection, buckets[i]);
  const result = await connection.runAndReadAll("SELECT count(*), sum(size), sum(octet_length(gz)) FROM bundles");
  const [[count, size]] = await result.getRows();
  await insertMeta(connection, [
    ["source", base],
    ["packed_at", packedAt()],
    ["compression", "gzip"],
    ["shard", `${i}/${shardCount}`],
    ["rows", String(count)],
  ]);
  await connection.run("CHECKPOINT");
  connection.closeSync();
  instance.closeSync();
  const sizeOnDisk = (await stat(`${outDir}/foundry-bundles-${i}.duckdb`)).size;
  log(`shard ${i}: ${count} rows, ${(Number(size) / 1e6).toFixed(0)}MB raw -> db ${(sizeOnDisk / 1e6).toFixed(1)}MB`);
}

log(`TOTAL: ${n} rows, ${(raw / 1e6).toFixed(0)}MB raw -> ${(comp / 1e6).toFixed(0)}MB gzip, ${bad} bad-hash`);
log(`KINDS: ${[...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${kind}=${count}`).join(", ")}`);
