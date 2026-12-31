import { afterEach, expect, spyOn, test } from "bun:test";
import type { prefs as sharedPrefs } from "./api";

const stored = { stars: ["saved"], favorites: [], muted: ["chat:general"], seen: {} };
const defaults = { stars: [], favorites: [], muted: [], seen: {} };
const freshPrefs = async (): Promise<typeof sharedPrefs> => (await import(`./api.ts?test=${crypto.randomUUID()}`)).prefs;
const fetchSpy = () => spyOn(globalThis, "fetch");
let fetchMock: ReturnType<typeof fetchSpy>;
afterEach(() => fetchMock.mockRestore());

test("failed GET returns defaults without caching them", async () => {
	const prefs = await freshPrefs();
	fetchMock = fetchSpy().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json(stored));
	const first = prefs.get();
	expect(prefs.get()).toBe(first);
	expect(await first).toEqual(defaults);
	const retry = prefs.get();
	expect(await retry).toEqual(stored);
	expect(prefs.get()).toBe(retry);
	expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("failed PUT rejects but allows the next read to fetch stored preferences", async () => {
	const prefs = await freshPrefs();
	fetchMock = fetchSpy().mockResolvedValueOnce(new Response(null, { status: 500 })).mockResolvedValueOnce(Response.json(stored));
	const write = prefs.update({ muted: ["inbox:alerts"] });
	expect(prefs.get()).toBe(write);
	await expect(write).rejects.toThrow("500 /gotham/api/users/me/prefs");
	expect(await prefs.get()).toEqual(stored);
	expect(fetchMock.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["PUT", "GET"]);
});

test("a second PUT retries after a failed write and caches the successful result", async () => {
	const prefs = await freshPrefs();
	fetchMock = fetchSpy().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json(stored));
	await expect(prefs.update({ muted: ["inbox:alerts"] })).rejects.toThrow("503 /gotham/api/users/me/prefs");
	const retry = prefs.update({ muted: stored.muted });
	expect(await retry).toEqual(stored);
	expect(prefs.get()).toBe(retry);
	expect(fetchMock.mock.calls.map(([, init]) => [init?.method, JSON.parse(String(init?.body))])).toEqual([
		["PUT", { muted: ["inbox:alerts"] }],
		["PUT", { muted: stored.muted }],
	]);
});

test("late GET and PUT failures cannot evict a newer successful write", async () => {
	const prefs = await freshPrefs();
	const read = Promise.withResolvers<Response>();
	const write = Promise.withResolvers<Response>();
	fetchMock = fetchSpy().mockReturnValueOnce(read.promise).mockReturnValueOnce(write.promise).mockResolvedValueOnce(Response.json(stored));
	const oldRead = prefs.get();
	const oldWrite = prefs.update({ muted: [] });
	const latest = prefs.update({ muted: stored.muted });
	expect(await latest).toEqual(stored);
	read.reject(new Error("offline"));
	expect(await oldRead).toEqual(defaults);
	expect(prefs.get()).toBe(latest);
	write.reject(new Error("offline"));
	await expect(oldWrite).rejects.toThrow("offline");
	expect(prefs.get()).toBe(latest);
	expect(fetchMock).toHaveBeenCalledTimes(3);
});
