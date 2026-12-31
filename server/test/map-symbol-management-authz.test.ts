import { expect, test } from "bun:test";
import { type fallbackUser, userContext } from "../lib/current-user";
import ai from "../services/ai-fde";

const call = async (user: typeof fallbackUser, path: string, body: unknown, method = "PUT") =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/ai-fde/api${path}`);
		const response = await ai.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
		if (!response) throw new Error(`unhandled ${path}`);
		return response;
	});

const member = (name: string) => ({
	id: crypto.randomUUID(),
	username: name,
	displayName: name,
	email: "",
	isAdmin: false,
	roles: [],
});
const alice = member("symbol-alice");
const mallory = member("symbol-mallory");

test("managed symbol types can only be changed by their creator or an admin", async () => {
	const created = await call(
		alice,
		"/symbols/types/manage/create",
		{ parentRid: "ri.compass.main.folder.test", metadata: { apiName: "guarded", displayName: "Guarded" } },
		"POST",
	);
	expect(created.status).toBe(200);
	const id = (await created.json()).id as string;
	expect((await call(mallory, "/symbols/types/manage/update", { id, metadata: { displayName: "hijacked" } })).status).toBe(403);
	expect(
		(
			await call(
				mallory,
				"/symbols/types/manage/versions/create",
				{ id, priorVersion: null, commitAsVersion: "1.0.0", logic: { type: "fileBacked", fileBacked: { symbols: {} } } },
				"POST",
			)
		).status,
	).toBe(403);
	expect((await call(mallory, "/symbols/examples/manage/edit", { symbolType: id, create: [{ definition: {} }] }, "POST")).status).toBe(403);
	const loaded = await call(mallory, "/symbols/types/manage/load", { types: [{ id }] });
	const body = await loaded.json();
	expect(body.types[0].success.metadata.displayName).toBe("Guarded");
	expect(body.types[0].success.createdBy).toBeUndefined();
	expect((await call(alice, "/symbols/types/manage/update", { id, metadata: { displayName: "renamed" } })).status).toBe(200);
});
