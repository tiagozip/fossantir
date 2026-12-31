import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

type Entry = {
  startedDateTime: string;
  request: { url: string };
  response: { content: { text?: string; encoding?: string } };
};

const [har, out] = process.argv.slice(2);
const {
  log: { entries },
}: { log: { entries: Entry[] } } = await Bun.file(har).json();

const queryHash = (query: string) => Number.parseInt(createHash("sha1").update(query).digest("hex").slice(0, 8), 16) % 10 ** 8;

for (const entry of entries) {
  const content = entry.response.content;
  const text = content.text;
  if (!text) continue;
  const url = new URL(entry.request.url);
  let relative = url.pathname.replace(/^\/+|\/+$/g, "") || "index";
  if (url.search.length > 1) relative += `__${queryHash(url.search.slice(1))}`;
  if (!relative.split("/").at(-1)?.includes(".")) relative += ".body";
  const target = join(out, url.host, relative);
  await mkdir(dirname(target), { recursive: true });
  const data = content.encoding === "base64" ? Buffer.from(text, "base64") : Buffer.from(text, "utf8");
  const file = (await Bun.file(target).exists())
    ? `${target}.${entry.startedDateTime.slice(-9, -1).replaceAll(":", "")}`
    : target;
  await Bun.write(file, data);
}
