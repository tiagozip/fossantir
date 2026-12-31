import { beforeAll, expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("setAliases updates and clears resource aliases on decorated compass resources", async () => {
	await migrate();
	const rid = "ri.compass.main.folder.proj-demo";
	const folder = "ri.compass.main.folder.datasets";
	expect((await call("POST", "/batch/aliases", { [rid]: "demo-alias", [folder]: "inputs" })).status).toBe(204);
	expect((await (await call("GET", `/resources/${rid}`)).json()).alias).toBe("demo-alias");
	expect((await call("POST", "/batch/aliases", { [rid]: "not applied", "ri.compass.main.folder.missing": "x" })).status).toBe(404);
	expect((await (await call("GET", `/resources/${rid}`)).json()).alias).toBe("demo-alias");
	expect((await call("POST", "/batch/aliases", { [rid]: "" })).status).toBe(204);
	expect((await (await call("GET", `/resources/${rid}`)).json()).alias).toBe("");
	const persisted = await kvGet<{ aliases: Record<string, string> }>("compass", "state");
	expect(persisted?.aliases).toMatchObject({ [rid]: "", [folder]: "inputs" });
	expect((await (await call("GET", `/resources/${folder}`)).json()).alias).toBe("inputs");
	expect((await call("POST", "/batch/aliases", { [folder]: "not applied", [rid]: 123 })).status).toBe(400);
	expect((await (await call("GET", `/resources/${folder}`)).json()).alias).toBe("inputs");
	expect((await kvGet<{ aliases: Record<string, string> }>("compass", "state"))?.aliases[folder]).toBe("inputs");
	expect((await call("POST", "/batch/aliases", { [rid]: "renamed", [folder]: "source-data" })).status).toBe(204);
	expect((await (await call("GET", `/resources/${rid}`)).json()).alias).toBe("renamed");
	expect((await kvGet<{ aliases: Record<string, string> }>("compass", "state"))?.aliases).toMatchObject({ [rid]: "renamed", [folder]: "source-data" });
	expect((await call("POST", "/batch/aliases", {})).status).toBe(204);
	expect((await (await call("GET", `/resources/${rid}`)).json()).alias).toBe("renamed");
	expect((await kvGet<{ aliases: Record<string, string> }>("compass", "state"))?.aliases[folder]).toBe("source-data");
});
