import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (path: string, payload: unknown, method = path === "/ai-fde/api/copy-matrix" ? "POST" : "PUT") => {
	const url = new URL(path, "http://localhost");
	const response = await aiFde.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	expect(response.status).toBeLessThan(300);
	return response.json();
};

test("Kairos matrices create, mutate, copy, load and materialize persisted state", async () => {
	const initial = { title: "first", sections: {}, sectionOrder: [] };
	const created = await call("/ai-fde/api/create-matrix", { operation: initial, security: { classification: "PUBLIC" } });
	expect(created.id).toStartWith("ri.kairos.main.matrix.");
	const loaded = await call("/ai-fde/api/load-matrix", { matrixGid: created.id });
	expect(loaded).toMatchObject({ matrix: initial, revisionId: 1 });
	const applied = await call("/ai-fde/api/apply-matrix-operations", {
		id: created.id,
		baseRevisionId: 1,
		operations: [{ type: "setMatrixState", setMatrixState: { sections: { a: { id: "a", title: "A" } }, sectionOrder: ["a"] } }],
	});
	expect(applied.revisionId).toBe(2);
	const updated = await call("/ai-fde/api/load-matrix", { matrixGid: created.id });
	expect(updated.matrix.sectionOrder).toEqual(["a"]);
	const copied = await call("/ai-fde/api/copy-matrix", { matrixGid: created.id, title: "copy" });
	const copiedMatrix = await call("/ai-fde/api/load-matrix", { matrixGid: copied.id });
	expect(copiedMatrix.matrix).toMatchObject({ title: "copy", sectionOrder: ["a"] });
	const materialized = await call("/ai-fde/api/materialize", { matrixGid: created.id });
	expect(materialized.matrix.sections.a.title).toBe("A");
	const hashed = await call("/ai-fde/api/materialize-with-hash", { matrixGid: created.id });
	expect(hashed.hash).toHaveLength(64);
	expect((await call("/ai-fde/api/materialize-with-hash", { matrixGid: copied.id })).hash).not.toBe(hashed.hash);
});

test("Kairos object-set materialization evaluates the supplied definition", async () => {
	const first = await call("/ai-fde/api/materialize-object-set", { objectSet: { type: "base", base: { objectTypeId: "flights" } } });
	const second = await call("/ai-fde/api/materialize-object-set", { objectSet: { type: "static", static: { objectRids: [] } } });
	expect(first.totalObjects).toBeGreaterThan(second.totalObjects);
	expect(first.hash).not.toBe(second.hash);
});
