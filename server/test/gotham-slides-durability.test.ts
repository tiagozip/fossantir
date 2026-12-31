import { expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { gothamApi } from "../lib/gotham-store";
import { flush, flushState } from "../lib/store";

const call = (method: string, path: string, data?: unknown) => userContext.run(fallbackUser, () => gothamApi(path, method, new URL(path, "http://localhost"), async () => data));

test("accepted deck renames flush outside the revision transaction and survive persisted readback", async () => {
	const base = "/gotham/api/v1/decks";
	const created = await (await call("POST", base, { title: "Library original", slides: [{ id: "library", kind: "text", title: "Hours", body: "Open" }] }))?.json();
	const path = `${base}/${created.id}`;
	try {
		await flush();
		const before = flushState().failures;
		const renamed = await call("PUT", path, { revision: 0, title: "Library renamed" });
		expect(renamed?.status).toBe(200);
		await Bun.sleep(150);
		await flush();
		expect(flushState()).toEqual({ failures: before, ok: true });
		const [resource] = await pg`select name from resources where rid = ${created.id}`;
		const [item] = await pg`select data from gotham_items where kind = 'decks' and id = ${created.id}`;
		expect(resource.name).toBe("Library renamed");
		expect(item.data.title).toBe(resource.name);
		expect(item.data.revision).toBe(1);
		expect((await call("PUT", path, { revision: 0, title: "Stale title" }))?.status).toBe(409);
		await flush();
		const [unchanged] = await pg`select name from resources where rid = ${created.id}`;
		expect(unchanged.name).toBe("Library renamed");
	} finally {
		await call("DELETE", path);
	}
});
