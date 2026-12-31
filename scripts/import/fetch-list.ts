import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm } from "node:fs/promises";

const die = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const token = (await readFile("har/.token", "utf8")).trim();
const out = "bundles/frontend";
const foundryHost = process.env.FOUNDRY_HOST ?? die("FOUNDRY_HOST is not set");
const base = `https://${foundryHost}`;
const concurrency = Number(process.env.CONC ?? 32);

await mkdir(out, { recursive: true });
const items: string[] = await Bun.file(process.argv[2]).json();
const have = new Set(await readdir(out));
const queue = items.filter((item) => !have.has(item));
const total = queue.length;
console.log(`fetching ${total} candidates with ${concurrency} workers`);

let ok = 0;
let miss = 0;
let bad = 0;

const curlCode = async (url: string, tmp: string) => {
  try {
    const proc = Bun.spawn(
      ["curl", "-s", "--max-time", "30", "-H", `Cookie: PALANTIR_TOKEN=${token}`, "-w", "%{http_code}", "-o", tmp, url],
      { stdout: "pipe", stderr: "pipe", timeout: 40000 },
    );
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    return stdout.trim().slice(-3);
  } catch {
    return "000";
  }
};

const worker = async (id: number) => {
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const sha = item.slice(0, item.lastIndexOf("."));
    const tmp = `${out}/_t_${id}_${item}`;
    const code = await curlCode(`${base}/assets/content-addressable-storage/frontend/${item}`, tmp);
    const data = await readFile(tmp).catch(() => Buffer.alloc(0));
    if (code === "200" && data.length && createHash("sha256").update(data).digest("hex") === sha) {
      await rename(tmp, `${out}/${item}`);
      ok++;
    } else {
      await rm(tmp, { force: true });
      if (code === "200") bad++;
      else miss++;
    }
    const done = ok + miss + bad;
    if (done % 1000 === 0) console.log(`ok=${ok} miss=${miss} bad=${bad} left~${queue.length}`);
  }
};

const workers = [];
for (let id = 0; id < concurrency; id++) workers.push(worker(id));
await Promise.all(workers);
console.log(`DONE ok=${ok} miss(404/err)=${miss} bad-hash=${bad}`);
