import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import phonograph from "../services/phonograph2";

registerExtraSeed();

const rid = (type: string, key: string) =>
	`ri.phonograph2-objects.main.object.${type}.${key}`;

const load = async (rids: string[]) => {
	const path = "/phonograph2/api/storage/load/objects";
	const url = new URL(`http://localhost${path}`);
	const response = (await phonograph.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path,
		method: "POST",
		body: async () => ({ objectRids: rids }),
	})) as Response;
	return (await response.json()) as Record<string, { title: string }>;
};

test("graph objects load with their title property, not the primary key", async () => {
	const rids = [
		rid("customers", "1"),
		rid("orders", "1"),
		rid("orders", "6"),
		rid("events", "1"),
		rid("events", "2"),
		rid("products", "3"),
	];
	const loaded = await load(rids);
	expect(loaded[rids[0]].title).toBe("Maya Okafor");
	expect(loaded[rids[3]].title).toBe("page_view");
	expect(loaded[rids[4]].title).toBe("search");
	expect(loaded[rids[5]].title).toBe("SKU-2001");
	for (const id of rids) {
		const key = id.split(".").at(-1);
		expect(loaded[id].title).not.toBe(key);
	}
});
