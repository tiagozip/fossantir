import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
process.chdir(root);
const state = "/tmp/fossantir-polish-worker";
await mkdir(state, { recursive: true });

const verified = new Map<string, string>();
const seen = new Map<string, string>();

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

const runProcess = async (cmd: string[], seconds: number) => {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, seconds * 1000);
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).bytes(), new Response(proc.stderr).bytes()]);
  const code = await proc.exited;
  clearTimeout(timer);
  if (timedOut) throw new Error(`timed out after ${seconds}s: ${cmd.join(" ")}`);
  return { code, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) };
};

const readTrackedPaths = (raw: Buffer) => {
  const signature = raw.subarray(0, 4).toString("latin1");
  const version = raw.readUInt32BE(4);
  const count = raw.readUInt32BE(8);
  if (signature !== "DIRC" || (version !== 2 && version !== 3)) throw new Error("unsupported index format");
  const tracked = new Set<string>();
  let offset = 12;
  for (let entry = 0; entry < count; entry++) {
    const start = offset;
    const flags = raw.readUInt16BE(offset + 60);
    offset += 62;
    if (flags & 0x4000) offset += 2;
    const end = raw.indexOf(0, offset);
    if (end === -1) throw new Error("index entry without terminator");
    tracked.add(raw.subarray(offset, end).toString("utf8"));
    offset = start + Math.floor((end + 1 - start + 7) / 8) * 8;
  }
  return tracked;
};

const listFiles = async (folder: string) => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
};

const comparePaths = (a: string, b: string) => {
  const left = a.split("/");
  const right = b.split("/");
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
};

const backupTo = async (path: string, digest: string, content: Buffer) => {
  const backup = join(state, "backups", digest, path);
  await mkdir(dirname(backup), { recursive: true });
  await writeFile(backup, content);
};

const cycle = async () => {
  const raw = await readFile(join(root, ".git/index"));
  const tracked = readTrackedPaths(raw);
  const folders = ["server/services", "server/test", "docs"];
  const candidates = (await Promise.all(folders.map(listFiles)))
    .flat()
    .filter((path) => !tracked.has(path))
    .sort(comparePaths);
  let checked = 0;
  let removed = 0;
  for (const path of candidates) {
    let content = await readFile(path);
    let digest = sha256(content);
    const key = path;
    const stable = seen.get(key) === digest;
    seen.set(key, digest);
    if (!stable || verified.get(key) === digest) continue;
    let broken = !content.toString("utf8").trim();
    if (extname(path) === ".ts" && !broken) {
      const lint = await runProcess(["bunx", "biome", "check", key, "--reporter=json"], 30);
      const report = JSON.parse(lint.stdout.toString("utf8"));
      if (report.summary?.errors) {
        await backupTo(path, digest, content);
        const current = await readFile(path);
        const currentIndex = await readFile(join(root, ".git/index"));
        if (!current.equals(content) || !currentIndex.equals(raw)) continue;
        await runProcess(["bunx", "biome", "check", "--write", key, "--reporter=summary"], 30);
        content = await readFile(path);
        digest = sha256(content);
      }
    }
    if (key.endsWith(".test.ts") && !broken) {
      const result = await runProcess(["bun", "test", key], 30);
      if (result.code) {
        const repeat = await runProcess(["bun", "test", key], 30);
        broken = repeat.code !== 0;
        if (broken) await writeFile(join(state, `${path.split("/").at(-1)}.log`), Buffer.concat([repeat.stdout, repeat.stderr]));
      }
    }
    if (key.startsWith("server/services/") && extname(path) === ".ts" && !broken) {
      const source = `const mod = await import(${JSON.stringify(resolve(path))}); if (!Object.values(mod).some(v => v?.prefix && typeof v.handle === "function")) process.exit(1);`;
      const result = await runProcess(["bun", "-e", source], 30);
      if (result.code) {
        const repeat = await runProcess(["bun", "-e", source], 30);
        broken = repeat.code !== 0;
        if (broken) await writeFile(join(state, `${path.split("/").at(-1)}.log`), Buffer.concat([repeat.stdout, repeat.stderr]));
      }
    }
    const currentContent = await readFile(path);
    const currentIndex = await readFile(join(root, ".git/index"));
    if (broken && currentContent.equals(content) && currentIndex.equals(raw)) {
      await backupTo(path, digest, content);
      await rm(path);
      removed++;
      console.log(`removed broken or empty new file ${path}`);
    } else {
      verified.set(key, digest);
    }
    checked++;
  }
  const lint = await runProcess(["bunx", "biome", "check", "server", "--reporter=json"], 60);
  await writeFile(join(state, "biome.json"), lint.stdout);
  const build = await runProcess(["bun", "build", "server/index.ts", "--target", "bun"], 60);
  await writeFile(join(state, "build.log"), build.stderr);
  const timestamp = new Date().toLocaleString("sv-SE");
  console.log(`${timestamp} new=${candidates.length} checked=${checked} removed=${removed} biome=${lint.code} build=${build.code}`);
};

while (true) {
  try {
    await cycle();
  } catch (error) {
    console.log(`check failed: ${error}`);
  }
  await Bun.sleep(30000);
}
