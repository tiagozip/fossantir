import { describe, expect, test } from "bun:test";
import { loadMapObjects } from "../../web/gotham/gaia-catalog";

describe("Gaia paged object catalog", () => {
	test("loads all pages using opaque page tokens", async () => {
		const urls: string[] = [];
		const request = async (url: string) => {
			urls.push(url);
			return Response.json(urls.length === 1
				? { data: [{ __apiName: "airports", __primaryKey: "one" }], nextPageToken: "page + one" }
				: { data: [{ __apiName: "airports", __primaryKey: "two" }] });
		};
		const result = await loadMapObjects("airports", request as typeof fetch);
		expect(result.map((object) => object.__primaryKey)).toEqual(["one", "two"]);
		expect(urls[1]).toContain("pageToken=page+%2B+one");
	});
	test("rejects repeated tokens and stops after cancellation", async () => {
		const repeated = async () => Response.json({ data: [], nextPageToken: "same" });
		await expect(loadMapObjects("airports", repeated as typeof fetch)).rejects.toThrow("Repeated page token");
		const controller = new AbortController();
		controller.abort();
		const request = (_: string, init?: RequestInit) => {
			expect(init?.signal?.aborted).toBe(true);
			return Promise.reject(new DOMException("Aborted", "AbortError"));
		};
		await expect(loadMapObjects("airports", request as typeof fetch, controller.signal)).rejects.toThrow();
	});
	test("does not return incomplete data when a later page fails", async () => {
		let calls = 0;
		const request = async () => ++calls === 1
			? Response.json({ data: [{ __primaryKey: "first" }], nextPageToken: "next" })
			: new Response("Unavailable", { status: 503 });
		await expect(loadMapObjects("airports", request as typeof fetch)).rejects.toThrow("503");
		expect(calls).toBe(2);
		await expect(loadMapObjects("airports", (async () => Response.json({ data: null })) as typeof fetch)).rejects.toThrow("Invalid object page");
	});
});
