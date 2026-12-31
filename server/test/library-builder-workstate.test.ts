import { expect, test } from "bun:test";
import workstate from "../services/library-builder-workstate";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	return workstate.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => input });
};

test("library workstates persist per sandbox, version and clear", async () => {
	const path = `/library-workstate/ri.library.${crypto.randomUUID()}/sandbox-1`;
	const created = await (await call("POST", path, { workState: { sandboxVersion: "v1", logic: { expressions: ["a"] } } })).json();
	expect(created.workState.logic.expressions).toEqual(["a"]);
	const read = await (await call("GET", path)).json();
	expect(read.stateVersion).toBe(created.stateVersion);
	const updated = await (await call("POST", path, { previousStateVersion: created.stateVersion, workState: { sandboxVersion: "v2", logic: { expressions: ["b"] } } })).json();
	expect(updated.workState.logic.expressions).toEqual(["b"]);
	expect((await call("POST", path, { previousStateVersion: created.stateVersion, workState: {} })).status).toBe(409);
	expect((await call("DELETE", path)).status).toBe(200);
	expect((await call("GET", path)).status).toBe(404);
});
