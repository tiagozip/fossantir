import { createHash } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

type Exit = [string, string];
type GoodState = { exit: Exit; inflight: number; fails: number };

const die = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const root = resolve(import.meta.dir, "../..");
const cas = join(root, "bundles/frontend");
const shells = join(root, "har/shells");
const goodFile = join(root, "har/good-exits.json");
const goodExtraFile = join(root, "har/good-exits-extra.json");
const knownFile = join(root, "har/known.json");
const pendingFile = join(root, "har/pending.json");
const doneExtraFile = join(root, "har/done-extra.json");
const missingRound1File = join(root, "har/missing-round1.json");
const bodyDir = join(root, "har");

const baseHost = process.env.FOUNDRY_HOST ?? die("FOUNDRY_HOST is not set");
const base = `https://${baseHost}`;
const goodCap = Number(process.env.GOOD_CAP ?? 3);
const goodOnly = (process.env.GOOD_ONLY ?? "") === "1";
const token = (process.env.PLTCORP_TOKEN ?? "").trim();
const mode = process.env.PROXY_MODE ?? "minoa";
const fetchConcurrency = Number(process.env.FETCH_CONC ?? 10);
const shardSpec = process.env.SHARD ?? "";
const [shardIndex, shardCount] = shardSpec.includes("/") ? shardSpec.split("/").map(Number) : [0, 1];
const inShard = (sha: string) => shardCount === 1 || Number.parseInt(sha.slice(0, 2), 16) % shardCount === shardIndex;

const lists = [
  "https://proxies.minoa.cat/socks5.txt|socks5",
  "https://proxies.minoa.cat/http.txt|http",
  "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=ipport&format=text&protocol=socks5|socks5",
  "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=ipport&format=text&protocol=http|http",
  "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=ipport&format=text&protocol=socks4|socks4",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt|socks5",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt|http",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt|socks4",
  "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt|socks5",
  "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt|http",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt|http",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt|socks5",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks4/data.txt|socks4",
  "https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt|socks5",
  "https://raw.githubusercontent.com/mmpx12/proxy-list/master/http.txt|http",
  "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt|socks5",
  "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks4.txt|socks4",
  "https://raw.githubusercontent.com/sunny9577/proxy-scraper/master/proxies.txt|http",
  "https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-socks5.txt|socks5",
  "https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-http.txt|http",
  "https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt|socks5",
  "https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt|http",
  "https://raw.githubusercontent.com/zloi-user/hideip.me/main/socks5.txt|socks5",
  "https://raw.githubusercontent.com/zloi-user/hideip.me/main/http.txt|http",
  "https://raw.githubusercontent.com/ShiftyTR/Proxy-List/master/socks5.txt|socks5",
  "https://raw.githubusercontent.com/ShiftyTR/Proxy-List/master/http.txt|http",
  "https://raw.githubusercontent.com/prxchk/proxy-list/main/socks5.txt|socks5",
  "https://raw.githubusercontent.com/prxchk/proxy-list/main/http.txt|http",
  "https://raw.githubusercontent.com/MuRongPIG/Proxy-Master/main/socks5.txt|socks5",
  "https://raw.githubusercontent.com/MuRongPIG/Proxy-Master/main/http.txt|http",
  "https://raw.githubusercontent.com/officialputuid/KangProxy/KangProxy/socks5/socks5.txt|socks5",
  "https://raw.githubusercontent.com/officialputuid/KangProxy/KangProxy/https/https.txt|http",
  "https://raw.githubusercontent.com/vakhov/fresh-proxy-list/master/socks5.txt|socks5",
  "https://raw.githubusercontent.com/vakhov/fresh-proxy-list/master/http.txt|http",
  "https://raw.githubusercontent.com/Zaeem20/FREE_PROXIES_LIST/master/socks5.txt|socks5",
  "https://raw.githubusercontent.com/elliottophellia/proxylist/master/results/socks5/global/socks5_checked.txt|socks5",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/all/data.txt|http",
  "https://www.proxy-list.download/api/v1/get?type=socks5|socks5",
  "https://www.proxy-list.download/api/v1/get?type=http|http",
];

const hexRef = /content-addressable-storage\/frontend\/([0-9a-f]{64})(\.js|\.css)/g;
const hex = /[0-9a-f]{64}/g;
const blockPattern = /Network Blocked|ext_authz|not in your enrollment/i;
const proxyPattern = /(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})/;
const mapper = /\.(u|miniCssF)=/g;

const stamp = () => new Date().toTimeString().slice(0, 8);
const log = async (...args: unknown[]) => {
  console.log(`[${stamp()}]`, ...args);
};
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const keyOf = (exit: Exit) => `${exit[0]} ${exit[1]}`;
const shuffle = <T>(items: T[]) => {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
};
const stem = (name: string) => name.slice(0, name.lastIndexOf("."));
const readJson = async <T>(path: string, fallback: T): Promise<T> => {
  if (!(await Bun.file(path).exists())) return fallback;
  return Bun.file(path).json().catch(() => fallback);
};

const capture = async (cmd: string[], seconds: number) => {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
  let killed = false;
  const timer = setTimeout(() => {
    killed = true;
    proc.kill();
  }, seconds * 1000);
  try {
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    return killed ? null : stdout;
  } finally {
    clearTimeout(timer);
  }
};

let curlConfig: string | null = null;

const curlCode = async (url: string, proxy: Exit, tmp: string, timeout: number) => {
  const cmd = ["curl", "-s", "--connect-timeout", "6", "--max-time", String(timeout), "-H", `Cookie: PALANTIR_TOKEN=${token}`, "-w", "%{http_code}", "-o", tmp];
  if (curlConfig) {
    cmd.push("-K", curlConfig);
  } else if (proxy[0] !== "direct") {
    const [proto, hostPort] = proxy;
    if (proto.startsWith("socks5")) cmd.push("--socks5-hostname", hostPort);
    else if (proto === "socks4") cmd.push("--socks4", hostPort);
    else cmd.push("-x", `http://${hostPort}`);
  }
  cmd.push(url);
  const stdout = await capture(cmd, timeout + 8);
  if (stdout === null) return "000";
  return stdout.trim().slice(-3) || "000";
};

class Pool {
  cands: [string, string][] = [];
  seenProxies = new Set<string>();
  tested = 0;
  refills = 0;
  good = new Map<string, GoodState>();
  gi = 0;
  chain: Promise<unknown> = Promise.resolve();

  async init() {
    await this.loadGood();
    if (["opwtf", "endpoint", "direct"].includes(mode) || goodOnly) return this;
    await this.load();
    shuffle(this.cands);
    await log(`pool: ${this.cands.length} unique candidates from ${lists.length} lists`);
    return this;
  }

  mergeGood(data: Exit[]) {
    let added = 0;
    for (const exit of data) {
      const key = keyOf(exit);
      if (this.good.has(key)) continue;
      this.good.set(key, { exit, inflight: 0, fails: 0 });
      added++;
    }
    return added;
  }

  async loadGood() {
    const n = this.mergeGood(await readJson<Exit[]>(goodFile, [])) + this.mergeGood(await readJson<Exit[]>(goodExtraFile, []));
    if (n) await log(`loaded ${n} good exits from disk`);
  }

  async saveGood() {
    const data = [...this.good.values()].map((state) => state.exit);
    await writeFile(`${goodFile}.tmp`, JSON.stringify(data));
    await rename(`${goodFile}.tmp`, goodFile);
  }

  async refreshGood() {
    const before = this.good.size;
    const n = this.mergeGood(await readJson<Exit[]>(goodExtraFile, []));
    if (n) await log(`good exits: +${n} from other node (total ${before + n})`);
  }

  async promote(exit: Exit) {
    const state = this.good.get(keyOf(exit));
    if (state) {
      state.fails = 0;
      return;
    }
    this.good.set(keyOf(exit), { exit, inflight: 0, fails: 0 });
    await log(`GOOD +${exit[0]} ${exit[1]} (good=${this.good.size})`);
  }

  takeGood(): Exit | null {
    const states = [...this.good.values()];
    const n = states.length;
    for (let attempt = 0; attempt < n; attempt++) {
      const state = states[this.gi % n];
      this.gi++;
      if (state.inflight < goodCap) {
        state.inflight++;
        return state.exit;
      }
    }
    return null;
  }

  releaseGood(exit: Exit, success: boolean) {
    const key = keyOf(exit);
    const state = this.good.get(key);
    if (!state) return;
    state.inflight = Math.max(0, state.inflight - 1);
    if (success) {
      state.fails = 0;
      return;
    }
    state.fails++;
    if (state.fails >= 6 && state.inflight === 0) this.good.delete(key);
  }

  async load() {
    let added = 0;
    for (const spec of lists) {
      const separator = spec.lastIndexOf("|");
      const url = spec.slice(0, separator);
      const proto = spec.slice(separator + 1);
      const stdout = await capture(["curl", "-s", "--max-time", "25", "-A", "Mozilla/5.0", "-L", url], 30);
      if (stdout === null) {
        await log("list fail", url);
        continue;
      }
      for (const line of stdout.split(/\r?\n/)) {
        const match = proxyPattern.exec(line);
        if (!match) continue;
        const hostPort = match[0];
        if (this.seenProxies.has(`${proto} ${hostPort}`)) continue;
        this.seenProxies.add(`${proto} ${hostPort}`);
        this.cands.push([proto, hostPort]);
        added++;
      }
    }
    return added;
  }

  nextRaw(): Promise<Exit | null> {
    if (["opwtf", "endpoint"].includes(mode)) return Promise.resolve(["fixed", "fixed"]);
    const run = this.chain.then(() => this.takeNext());
    this.chain = run.catch(() => undefined);
    return run;
  }

  async takeNext(): Promise<Exit | null> {
    if (!this.cands.length) {
      if (this.refills >= 30) return null;
      this.refills++;
      await log(`pool empty, refill #${this.refills} (tested ${this.tested})`);
      await Bun.sleep(3000);
      const n = await this.load();
      shuffle(this.cands);
      await log(`refill +${n}`);
      if (!this.cands.length) return null;
    }
    this.tested++;
    return this.cands.shift() ?? null;
  }
}

const discover = (text: string) => {
  const found = new Set<string>();
  for (const [, sha, ext] of text.matchAll(hexRef)) found.add(sha + ext);
  for (const match of text.matchAll(mapper)) {
    const start = match.index + match[0].length;
    const segment = text.slice(start, start + 200000);
    const comma = segment.indexOf(",r.g=");
    const cut = comma < 0 ? segment.length : comma;
    const ext = match[1] === "u" ? ".js" : ".css";
    for (const [sha] of segment.slice(0, Math.min(cut, 20000)).matchAll(hex)) found.add(sha + ext);
  }
  return found;
};

await mkdir(cas, { recursive: true });
await mkdir(shells, { recursive: true });
const pool = await new Pool().init();

const counts = { ok: 0, bytes: 0, auth: 0 };
const done = new Set<string>();
const seen = new Set<string>();
let stopped = false;

class Work {
  items: string[] = [];
  waiters: ((item: string | null) => void)[] = [];

  size() {
    return this.items.length;
  }

  put(item: string) {
    const waiter = this.waiters.shift();
    if (waiter) waiter(item);
    else this.items.push(item);
  }

  get(timeoutMs: number): Promise<string | null> {
    const item = this.items.shift();
    if (item !== undefined) return Promise.resolve(item);
    return new Promise((resolve) => {
      const waiter = (value: string | null) => {
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((candidate) => candidate !== waiter);
        resolve(null);
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }
}

const work = new Work();

const addRefs = (items: Iterable<string>) => {
  const queued: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    const sha = stem(item);
    if (!done.has(sha) && inShard(sha)) queued.push(item);
  }
  for (const item of queued) work.put(item);
};

const saveKnown = async () => {
  const snapshot = [...seen].sort();
  const pending = snapshot.filter((item) => !done.has(stem(item)));
  await writeFile(`${knownFile}.tmp`, JSON.stringify(snapshot));
  await rename(`${knownFile}.tmp`, knownFile);
  await writeFile(`${pendingFile}.tmp`, JSON.stringify(pending));
  await rename(`${pendingFile}.tmp`, pendingFile);
};

const seed = async () => {
  const found = new Set<string>();
  const extracted = join(root, "har/extracted");
  const bodies = await Array.fromAsync(new Bun.Glob("**/workspace/*.body").scan({ cwd: extracted, absolute: true })).catch(() => []);
  for (const file of bodies) {
    for (const item of discover(unescapeHtml(await readFile(file, "utf8")))) found.add(item);
  }
  for (const item of await readJson<string[]>(missingRound1File, [])) found.add(item);
  for (const name of (await readdir(shells).catch(() => [])).filter((file) => file.endsWith(".html"))) {
    for (const item of discover(unescapeHtml(await readFile(join(shells, name), "utf8")))) found.add(item);
  }
  for (const name of (await readdir(cas)).filter((file) => file.endsWith(".js"))) {
    if (name.startsWith("_tmp_")) continue;
    for (const item of discover(await readFile(join(cas, name), "utf8"))) found.add(item);
  }
  return found;
};

const dropExit = (exit: Exit | null, fromGood: boolean, success: boolean) => {
  if (fromGood && exit) pool.releaseGood(exit, success);
};

const worker = async (id: number) => {
  let exit: Exit | null = null;
  let warm = false;
  let fromGood = false;
  for (;;) {
    const item = await work.get(15000);
    if (item === null) {
      dropExit(exit, fromGood, true);
      return;
    }
    const sha = stem(item);
    const url = `${base}/assets/content-addressable-storage/frontend/${item}`;
    let ok = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (!exit) {
        if (mode === "direct") {
          exit = ["direct", ""];
          fromGood = false;
          warm = true;
        } else {
          const good = pool.takeGood();
          if (good) {
            exit = good;
            fromGood = true;
            warm = true;
          } else if (goodOnly) {
            await Bun.sleep(2000);
            continue;
          } else {
            exit = await pool.nextRaw();
            fromGood = false;
            warm = false;
            if (!exit) {
              work.put(item);
              return;
            }
          }
        }
      }
      const tmp = join(cas, `_tmp_${process.pid}_${id}_${item}`);
      const code = await curlCode(url, exit, tmp, warm ? 25 : 9);
      const data = await readFile(tmp).catch(() => Buffer.alloc(0));
      if (code === "200" && data.length && !blockPattern.test(data.subarray(0, 300).toString("latin1"))) {
        if (sha256(data) !== sha) {
          await rm(tmp, { force: true });
          dropExit(exit, fromGood, false);
          exit = null;
          warm = false;
          fromGood = false;
          continue;
        }
        await rename(tmp, join(cas, item));
        if (mode !== "direct") await pool.promote(exit);
        done.add(sha);
        counts.ok++;
        counts.bytes += data.length;
        warm = true;
        if (item.endsWith(".js")) addRefs(discover(data.toString("utf8")));
        ok = true;
        break;
      }
      await rm(tmp, { force: true });
      counts.auth = code === "401" || code === "302" ? counts.auth + 1 : 0;
      if (counts.auth > 80 && counts.ok === 0) {
        await log("many auth redirects, no success: token likely dead");
        dropExit(exit, fromGood, false);
        work.put(item);
        return;
      }
      dropExit(exit, fromGood, false);
      exit = null;
      warm = false;
      fromGood = false;
    }
    if (!ok) work.put(item);
    if (counts.ok && counts.ok % 50 === 0) {
      await log(`progress: ok=${counts.ok} queued~${work.size()} have=${done.size} tested~${pool.tested} ${(counts.bytes / 1e6).toFixed(1)}MB`);
    }
  }
};

const setupOpwtf = async () => {
  const user = process.env.OP_USER ?? "sr_res-us";
  const key = (process.env.OP_KEY ?? "").trim();
  const host = process.env.OP_HOST ?? "proxy.op.wtf:58996";
  if (!key) {
    await log("no OP_KEY");
    process.exit(2);
  }
  const configPath = join(bodyDir, ".curlrc-op");
  await Bun.write(configPath, `proxy = "http://${host}"\nproxy-user = "${user}:${key}"\n`);
  await chmod(configPath, 0o600);
  curlConfig = configPath;
};

const unescapeHtml = (text: string) => {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[1] === "x" || body[1] === "X") return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return named[body] ?? entity;
  });
};

const main = async () => {
  if (!token) {
    await log("no PLTCORP_TOKEN");
    process.exit(2);
  }
  if (mode === "opwtf") await setupOpwtf();
  const prior = await readJson<string[]>(knownFile, []);
  await log(`loaded ${prior.length} known refs from prior runs`);
  addRefs(prior);
  await log("seeding...");
  addRefs(await seed());
  const pending = [...seen].filter((item) => !done.has(stem(item))).length;
  await log(`universe ${seen.size}, have ${done.size}, pending ${pending} -> queued ${work.size()}`);
  await saveKnown();
  const flusher = setInterval(async () => {
    if (stopped) return;
    await saveKnown();
    await pool.saveGood();
    await pool.refreshGood();
  }, 30000);
  const workers: Promise<void>[] = [];
  for (let id = 0; id < fetchConcurrency; id++) workers.push(worker(id));
  await Promise.all(workers);
  stopped = true;
  clearInterval(flusher);
  await saveKnown();
  await pool.saveGood();
  const remaining = [...seen].filter((item) => !done.has(stem(item))).length;
  await log(`DONE ok=${counts.ok} have=${done.size} universe=${seen.size} pending=${remaining} ${(counts.bytes / 1e6).toFixed(1)}MB`);
};

const doneSeeded = async () => {
  for (const name of await readdir(cas)) {
    const path = join(cas, name);
    if ((await stat(path)).isFile()) done.add(stem(name));
  }
  for (const name of await readJson<string[]>(doneExtraFile, [])) done.add(stem(name));
};

await doneSeeded();
await main();
