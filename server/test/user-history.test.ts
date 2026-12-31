import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import compass from "../services/compass";
import workspace from "../services/workspace";

const call = async (path: string, method = "GET", input?: unknown, base = "/compass/api") => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await (base === "/compass/api" ? compass : workspace).handle({
  req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input,
 });
 if (!response) throw new Error(`unhandled ${method} ${url.pathname}`);
 expect(response.status).toBe(200);
 return response.json() as Promise<{ rid: string; lastViewed: string }[]>;
};

test("GET /user-history/recently-viewed and POST /user-history/recently-viewed/{rid} persist isolated ordered history", async () => {
 const alice = { ...fallbackUser, id: `history-${crypto.randomUUID()}` };
 const bob = { ...fallbackUser, id: `history-${crypto.randomUUID()}` };
 const [first, second] = resources.filter((resource) => resource.type === "dataset");
 expect(first).toBeDefined();
 expect(second).toBeDefined();
 await userContext.run(alice, async () => {
  expect(await call("/user-history/recently-viewed")).toEqual([]);
  const start = Date.now();
  await call(`/user-history/recently-viewed/${first.rid}`, "POST");
  const viewed = await call("/user-history/recently-viewed");
  expect(viewed.map((row) => row.rid)).toEqual([first.rid]);
  expect(Date.parse(viewed[0].lastViewed)).toBeGreaterThanOrEqual(start);
  await Bun.sleep(5);
  await call(`/user-history/recently-viewed/${second.rid}`, "POST");
  expect((await call("/user-history/recently-viewed")).map((row) => row.rid)).toEqual([second.rid, first.rid]);
  await Bun.sleep(5);
  await call(`/user-history/recently-viewed/${first.rid}`, "POST");
  const reordered = await call("/user-history/recently-viewed");
  expect(reordered.map((row) => row.rid)).toEqual([first.rid, second.rid]);
  expect(await call("/user-history/recently-viewed", "GET", undefined, "/workspace/api")).toEqual(reordered);
  const stored = await kvGet<Record<string, Record<string, string>>>("workspace", "recently-viewed");
  expect(stored?.[alice.id][first.rid]).toBe(reordered[0].lastViewed);
  await call("/user-history/recently-viewed/ri.missing", "POST");
  expect((await call("/user-history/recently-viewed")).map((row) => row.rid)).toEqual([first.rid, second.rid]);
 });
 await userContext.run(bob, async () => {
  expect(await call("/user-history/recently-viewed")).toEqual([]);
  await call(`/user-history/recently-viewed/${second.rid}`, "POST");
  expect((await call("/user-history/recently-viewed")).map((row) => row.rid)).toEqual([second.rid]);
 });
 await userContext.run(alice, async () => {
  expect((await call("/user-history/recently-viewed")).map((row) => row.rid)).toEqual([first.rid, second.rid]);
 });
});
