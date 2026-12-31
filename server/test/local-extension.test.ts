import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { publishLocalExtension } from "../lib/local-extension";
import authoring from "../services/authoring";

const call = async (path: string, method = "GET", payload: unknown = {}) => {
 const url = new URL(`http://localhost/code/api${path}`);
 const res = await authoring.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
 if (!res) throw new Error(`Unhandled ${path}`);
 return res;
};
const unzip = (bytes: Buffer) => {
 const entries = new Map<string, Buffer>();
 let offset = 0;
 while (bytes.readUInt32LE(offset) === 0x04034b50) {
  const size = bytes.readUInt32LE(offset + 18);
  const nameLength = bytes.readUInt16LE(offset + 26);
  const extraLength = bytes.readUInt16LE(offset + 28);
  const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString();
  const start = offset + 30 + nameLength + extraLength;
  entries.set(name, inflateRawSync(bytes.subarray(start, start + size)));
  offset = start + size;
 }
 return entries;
};

test("extension endpoints serve a persisted installable archive and evaluate supported versions", async () => {
 const response = await call("/extension");
 expect(response.status).toBe(200);
 const artifact = Buffer.from(await response.arrayBuffer());
 const entries = unzip(artifact);
 const manifest = JSON.parse(entries.get("extension/package.json")?.toString() ?? "{}");
 expect(manifest.name).toBe("code-repository");
 expect(manifest.engines.vscode).toBe("^1.85.0");
 expect(entries.get("extension/extension.js")?.toString()).toContain("registerCommand");
 expect(entries.has("extension.vsixmanifest")).toBe(true);
 expect((await (await call("/extension/latest-version")).json()).latestVersion).toBe(manifest.version);
 expect((await (await call("/extension/version")).json()).version).toBe(manifest.version);
 expect((await (await call("/extension/is-supported", "POST", { version: manifest.version })).json()).isSupported).toBe(true);
 expect((await (await call("/extension/is-supported", "POST", { version: "0.1.0" })).json()).isSupported).toBe(false);
 expect((await (await call("/extension/is-supported", "POST", { version: "invalid" })).json()).isSupported).toBe(false);
 const track = `test-${crypto.randomUUID()}`;
 await publishLocalExtension(track, { version: "0.25.0", minimumVersion: "0.24.0", artifact: artifact.toString("base64") });
 expect((await (await call(`/extension/version?track=${track}`)).json()).latestVersion).toBe("0.25.0");
 expect(Buffer.from(await (await call(`/extension?track=${track}`)).arrayBuffer())).toEqual(artifact);
 expect((await call("/extension?track=unknown-track")).status).toBe(404);
});
