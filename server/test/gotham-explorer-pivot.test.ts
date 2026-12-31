import { expect, test } from "bun:test";
import type { LinkType, Obj } from "../../web/gotham/api";
import { runPath } from "../../web/gotham/explorer-path";

test("fallback pivots resolve every source with bounded concurrency and stable output", async () => {
	const sources = Array.from({ length: 503 }, (_, i): Obj => ({ __apiName: "source", __primaryKey: String(i) }));
	let active = 0;
	let peak = 0;
	const visited = new Set<string>();
	const listed: string[] = [];
	const result = await runPath("source", [{ kind: "link", link: "related", label: "Related", to: "target" }], {
		objects: async (type) => {
			listed.push(type);
			if (type !== "source") throw new Error("Target listing unavailable");
			return sources;
		},
		links: async (type) => type === "source" ? [{ apiName: "related", objectTypeApiName: "target" } as LinkType] : [],
		linked: async (_type, pk) => {
			active++;
			peak = Math.max(peak, active);
			visited.add(pk);
			await Bun.sleep(Number(pk) % 3);
			active--;
			return [{ __apiName: "target", __primaryKey: String(Number(pk) % 501) }];
		},
	});
	expect(listed).toEqual(["source"]);
	expect(visited.size).toBe(503);
	expect(peak).toBeLessThanOrEqual(8);
	expect(result.objs.map((object) => object.__primaryKey)).toEqual(Array.from({ length: 501 }, (_, i) => String(i)));
	expect(result.counts).toEqual([[503, 501]]);
});

test("a missing foreign key never joins through its formatted placeholder", async () => {
	const dash = "\u2014";
	const parents = [{ __apiName: "parent", __primaryKey: dash }];
	const children = [null, undefined, dash].map((parent, index) => ({ __apiName: "child", __primaryKey: String(index), parent }));
	const loader = {
		objects: async (type: string) => type === "parent" ? parents : children,
		links: async (type: string) => type === "parent" ? [{ apiName: "children", objectTypeApiName: "child" } as LinkType] : [{ apiName: "parent", objectTypeApiName: "parent", foreignKeyPropertyApiName: "parent" } as LinkType],
		linked: async () => [],
	};
	const forward = await runPath("child", [{ kind: "link", link: "parent", to: "parent", label: "Parent" }], loader, new Set(["0", "1"]));
	expect(forward.objs).toEqual([]);
	const reverse = await runPath("parent", [{ kind: "link", link: "children", to: "child", label: "Children" }], loader);
	expect(reverse.objs).toEqual([children[2]]);
});

test("leaving a pivot stops later batches from requesting links", async () => {
	const controller = new AbortController();
	const sources = Array.from({ length: 50 }, (_, i) => ({ __apiName: "source", __primaryKey: String(i) }));
	const calls: string[] = [];
	const path = runPath("source", [{ kind: "link", link: "related", label: "Related", to: "target" }], {
		objects: async (type) => type === "source" ? sources : [],
		links: async (type) => type === "source" ? [{ apiName: "related", objectTypeApiName: "target" } as LinkType] : [],
		linked: async (_type, pk) => {
			calls.push(pk);
			if (pk === "7") controller.abort(new Error("Left exploration"));
			return [];
		},
	}, undefined, controller.signal);
	await expect(path).rejects.toThrow("Left exploration");
	expect(calls).toEqual(sources.slice(0, 8).map((object) => object.__primaryKey));
});
