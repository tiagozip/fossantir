import { beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kvSet, pg } from "../db";
import { getCredential } from "../lib/credentials";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};
test("bootvisor tokens rotate and download secrets serve configured archives once", async () => {
 const dir = mkdtempSync(join(tmpdir(), "ops056-"));
 const oldLinux = process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE;
 const oldWindows = process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE;
 const linux = join(dir, "linux"); const windows = join(dir, "windows");
 writeFileSync(linux, "linux archive"); writeFileSync(windows, "windows archive");
 process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE = linux;
 process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE = windows;
 const agent = `ri.magritte.main.agent.${crypto.randomUUID()}`;
 await kvSet("magritte-coordinator", "agents", [{ rid: agent }]);
 try {
  const tokenPath = `/magritte-coordinator/api/bootvisor/${agent}/token`;
  const a = await call(tokenPath);
  const b = await call(tokenPath);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  const firstToken = (await a.json()).token;
  const secondToken = (await b.json()).token;
  expect(firstToken).not.toBe(secondToken);
  expect((await getCredential<{ token: string }>("bootvisor-coordinator-token", agent))?.token).toBe(secondToken);
  const urlPath = `/magritte-coordinator/api/bootvisor/${agent}/secret/url`;
  const issue = await call(urlPath);
  expect(issue.status).toBe(200);
  const path = new URL((await issue.json()).url).pathname;
  const issuedSecret = path.split("/").at(-1) ?? "";
  expect((await pg`select agent_id from bootvisor_download_secrets where secret_hash = ${createHash("sha256").update(issuedSecret).digest("hex")}`)[0]?.agent_id).toBe(agent);
  expect(path).toStartWith("/magritte-coordinator/api/create-bootvisor/secret/download/");
  const download = await call(path);
  expect(download.status).toBe(200);
  expect(await download.text()).toBe("linux archive");
  expect(await pg`select agent_id from bootvisor_download_secrets where secret_hash = ${createHash("sha256").update(issuedSecret).digest("hex")}`).toHaveLength(0);
  expect((await call(path)).status).toBe(404);
  const second = await (await call(urlPath)).json();
  const secret = new URL(second.url).pathname.split("/").at(-1);
  const winPath = `/magritte-coordinator/api/create-bootvisor/secret/download-windows/${secret}`;
  const win = await call(winPath);
  expect(win.status).toBe(200);
  expect(await win.text()).toBe("windows archive");
  expect((await call(winPath)).status).toBe(404);
 } finally {
  if (oldLinux === undefined) delete process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE; else process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE = oldLinux;
  if (oldWindows === undefined) delete process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE; else process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE = oldWindows;
  rmSync(dir, { recursive: true, force: true });
 }
});
