import { expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import metadata from "../services/magritte-output-metadata";
import coordinator from "../services/magritte-coordinator";

await migrate();

const key = crypto.randomUUID();
const member = {
	id: crypto.randomUUID(),
	username: "metadata-member",
	displayName: "Metadata member",
	email: "",
	isAdmin: false,
	roles: [],
};

const call = (user: typeof fallbackUser, service: typeof metadata | typeof coordinator, base: string, path: string, method: string, input: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${base}${path}`);
		const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

const store = (user: typeof fallbackUser, path: string, method: string, input: unknown) =>
	call(user, metadata, "/magritte-coordinator/api/output-metadata", path, method, { metadataKey: key, ...(input as object) });

test("output metadata of another user's source is neither writable nor readable", async () => {
	const created = await call(fallbackUser, coordinator, "/magritte-coordinator/api", "/source-store/source/v2", "POST", {
		name: "metadata source",
		source: { type: "postgres" },
	});
	const sourceId = (await created.json()) as string;
	const resource = `ri.foundry.main.dataset.om-${crypto.randomUUID().slice(0, 8)}`;
	expect((await store(fallbackUser, `/source/${sourceId}/resource/${resource}`, "PUT", { metadata: { offset: 7 } })).status).toBe(200);
	expect((await store(member, `/source/${sourceId}/resource/${resource}`, "PUT", { metadata: { offset: 99 } })).status).toBe(403);
	expect((await store(member, `/bulk/source/${sourceId}`, "PUT", { metadataByResourceIdentifier: { [resource]: { offset: 99 } } })).status).toBe(403);
	expect((await store(member, `/resource/${resource}`, "DELETE", {})).status).toBe(403);
	const hidden = await store(member, `/resource/${resource}`, "POST", {});
	expect(await hidden.json()).toBeNull();
	const owned = await store(fallbackUser, `/resource/${resource}`, "POST", {});
	expect((await owned.json()).metadata.metadata).toEqual({ offset: 7 });
});
