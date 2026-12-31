import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const out = process.argv[2];
const todoPath = process.argv[3];
const die = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const origin = process.env.FOSSANTIR_FETCH_ORIGIN ?? die("FOSSANTIR_FETCH_ORIGIN is not set");
const tokenPath = process.env.FOSSANTIR_FETCH_TOKEN_PATH ?? die("FOSSANTIR_FETCH_TOKEN_PATH is not set");
const hook = process.env.DISCORD_WEBHOOK ?? "";
const failedPath = join(dirname(out), "failed.json");
const logPath = join(dirname(out), "fetch.log");

await mkdir(out, { recursive: true });

const log = async (line: string) => {
  const stamped = `${new Date().toTimeString().slice(0, 8)} ${line}`;
  console.log(stamped);
  await appendFile(logPath, `${stamped}\n`);
};

const discord = async (text: string) => {
  if (!hook) return;
  try {
    const response = await fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "fetch-all" },
      body: JSON.stringify({ content: text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    await log(`discord failed ${error}`);
  }
};

let retrying = false;

const fetchOne = async (name: string): Promise<[string, number]> => {
  const target = join(out, name);
  if (await Bun.file(target).exists()) return [name, 200];
  let code = 0;
  for (let attempt = 0; attempt < (retrying ? 1 : 4); attempt++) {
    const token = (await readFile(tokenPath, "utf8")).trim();
    try {
      const response = await fetch(`${origin}/assets/content-addressable-storage/frontend/${name}`, {
        headers: { Cookie: `PALANTIR_TOKEN=${token}`, "user-agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) {
        code = response.status;
        if (code === 401 || code === 403) {
          await log(`auth ${code}, waiting for a fresh token`);
          await Bun.sleep(60000);
          continue;
        }
        if ((code === 404 || code === 503) && !retrying) return [name, code];
        await Bun.sleep(2 * 2 ** attempt * 1000 + Math.random() * 1000);
        continue;
      }
      const tmp = `${target}.part`;
      await Bun.write(tmp, await response.arrayBuffer());
      await rename(tmp, target);
      return [name, 200];
    } catch {
      code = 0;
      await Bun.sleep(2 * 2 ** attempt * 1000 + Math.random() * 1000);
    }
  }
  return [name, code];
};

const runPool = async <T>(items: T[], workers: number, task: (item: T) => Promise<[string, number]>, onResult: (result: [string, number]) => Promise<void>) => {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await onResult(await task(item));
      }
    }),
  );
};

const todo: string[] = await Bun.file(todoPath).json();
await log(`start, ${todo.length} files`);
await discord(`chunk fetch started: ${todo.length} files`);
const failed = new Map<string, number>();
let done = 0;
const started = Date.now();
await runPool(todo, Number(process.env.FETCH_WORKERS ?? 32), fetchOne, async ([name, code]) => {
  done++;
  if (code !== 200) failed.set(name, code);
  if (done % 2000 === 0) {
    const rate = done / ((Date.now() - started) / 1000);
    await log(`${done}/${todo.length}, failed ${failed.size}, ${rate.toFixed(1)}/s`);
  }
  if (done % 10000 === 0) await discord(`chunk fetch ${done}/${todo.length}, failed ${failed.size}`);
});

const retry = [...failed].filter(([, code]) => code !== 404).map(([name]) => name);
await log(`retrying ${retry.length} failed files`);
retrying = true;
await runPool(retry, 32, fetchOne, async ([name, code]) => {
  if (code === 200) failed.delete(name);
  else failed.set(name, code);
});
await writeFile(failedPath, JSON.stringify(Object.fromEntries(failed), null, 0));
await log(`end, ${done} done, ${failed.size} failed`);
await discord(`chunk fetch round finished: ${done - failed.size} saved, ${failed.size} failed`);
