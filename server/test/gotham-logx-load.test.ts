import { expect, test } from "bun:test";
import { listCatalogObjects, loadCatalog } from "../../web/gotham/logx-catalog";

test("catalog reads every object page using opaque tokens", async () => {
	const urls: string[] = [];
	const request = (async (url: string) => {
		urls.push(url);
		return Response.json(urls.length === 1
			? { data: [{ __apiName: "orders", __primaryKey: "1" }], nextPageToken: "next+page/=" }
			: { data: [{ __apiName: "orders", __primaryKey: "2" }] });
	}) as typeof fetch;
	const objects = await listCatalogObjects("orders", request);
	expect(objects.map((object) => object.__primaryKey)).toEqual(["1", "2"]);
	expect(new URL(urls[1], "http://localhost").searchParams.get("pageToken")).toBe("next+page/=");
});

test("catalog rejects repeated page tokens rather than hanging", async () => {
	const request = (async () => Response.json({ data: [], nextPageToken: "same" })) as typeof fetch;
	await expect(listCatalogObjects("orders", request)).rejects.toThrow("Repeated page token");
});

test("catalog rejects malformed pages so retry remains possible", async () => {
	const request = (async () => Response.json({ nextPageToken: "later" })) as typeof fetch;
	await expect(listCatalogObjects("orders", request)).rejects.toThrow("Invalid object page");
});

test("catalog paging passes cancellation to the pending request", async () => {
	const controller = new AbortController();
	const request = (async (_url: string, init: RequestInit) => {
		expect(init.signal).toBe(controller.signal);
		return new Promise<Response>((_resolve, reject) => {
			init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
		});
	}) as typeof fetch;
	const pending = listCatalogObjects("orders", request, controller.signal);
	controller.abort();
	await expect(pending).rejects.toThrow("Aborted");
});

test("catalog loader surfaces failures and loads on a later retry", async () => {
	let errors = 0;
	let loaded = 0;
	await loadCatalog(
		async () => { throw new Error("offline"); },
		async () => ["p1"],
		async () => ["o1"],
		() => true,
		() => { loaded++; },
		() => { errors++; },
	);
	expect(errors).toBe(1);
	expect(loaded).toBe(0);

	await loadCatalog(
		async () => ["s1"],
		async () => ["p1"],
		async () => ["o1"],
		() => true,
		() => { loaded++; },
		() => { errors++; },
	);
	expect(errors).toBe(1);
	expect(loaded).toBe(1);
});

test("catalog loader ignores late responses after cleanup", async () => {
	let active = true;
	let release = () => {};
	const pending = loadCatalog(
		() => new Promise<string[]>((resolve) => { release = () => resolve(["s1"]); }),
		async () => ["p1"],
		async () => ["o1"],
		() => active,
		() => { throw new Error("should not update after unmount"); },
		() => { throw new Error("should not fail after unmount"); },
	);
	active = false;
	release();
	await pending;
});
