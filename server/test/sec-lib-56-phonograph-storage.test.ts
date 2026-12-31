import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { compassExtras } from "../services/compass-extras";
import phonograph2 from "../services/phonograph2";
import { objectTypes } from "../services/phonograph2-objects";

await migrate();

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/phonograph2/api${path}`);
	const response = await phonograph2.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`no response for ${path}`);
	return response.json() as Promise<any>;
};

const contextOf = (user: Awaited<ReturnType<typeof createUser>>) => ({
	id: user.id,
	username: user.username,
	displayName: user.displayName,
	email: user.email,
	isAdmin: false,
});

test("object storage edit events need dataset permissions", async () => {
	const type = objectTypes()[0];
	if (!type) throw new Error("no object types seeded");
	const suffix = crypto.randomUUID().slice(0, 8);
	const editor = await createUser({ username: `store-editor-${suffix}`, isAdmin: false });
	const stranger = await createUser({ username: `store-stranger-${suffix}`, isAdmin: false });
	const rolesUrl = new URL(`http://localhost/compass/api/roles/v2/${encodeURIComponent(type.datasetRid)}`);
	await compassExtras.handle({
		req: new Request(rolesUrl, { method: "POST" }),
		url: rolesUrl,
		path: rolesUrl.pathname,
		method: "POST",
		body: async () => ({
			grantPatches: [
				{
					patchOperation: "ADD",
					roleGrant: { role: "compass:edit", principal: { type: "USER", id: editor.id } },
				},
			],
		}),
	});
	const field = type.fields.find((item) => item.name !== type.primaryKey)?.name ?? type.primaryKey;
	const objectRid = `ri.phonograph2-objects.main.object.${type.id}.${encodeURIComponent(`sec-${suffix}`)}`;
	const edit = (marker: string) => ({
		payload: {
			type: "objectAdded",
			objectAdded: { properties: { [type.primaryKey]: `sec-${suffix}`, [field]: marker } },
		},
		customMetadata: { marker },
	});

	const refused = await userContext.run(contextOf(stranger), () =>
		call("POST", `/storage/edits/events/objects/${encodeURIComponent(objectRid)}`, edit("stranger")),
	);
	expect(refused.error).toBe("permission denied");

	const written = await userContext.run(contextOf(editor), () =>
		call("POST", `/storage/edits/events/objects/${encodeURIComponent(objectRid)}`, edit("editor")),
	);
	expect(written.editLocator.id).toBeTruthy();

	const editorEvents = await userContext.run(contextOf(editor), () =>
		call("GET", `/storage/edits/events/objects/${encodeURIComponent(objectRid)}`),
	);
	expect(editorEvents.events.map((event: any) => event.customMetadata.marker)).toEqual(["editor"]);

	const strangerEvents = await userContext.run(contextOf(stranger), () =>
		call("GET", `/storage/edits/events/objects/${encodeURIComponent(objectRid)}`),
	);
	expect(strangerEvents.events).toEqual([]);

	const strangerPayloads = await userContext.run(contextOf(stranger), () =>
		call("POST", "/storage/edits/events/getEditPayloadsByEditLocators", [written.editLocator]),
	);
	expect(strangerPayloads).toEqual({});

	const editorPayloads = await userContext.run(contextOf(editor), () =>
		call("POST", "/storage/edits/events/getEditPayloadsByEditLocators", [written.editLocator]),
	);
	expect(Object.keys(editorPayloads)).toEqual([written.editLocator.id]);
});
