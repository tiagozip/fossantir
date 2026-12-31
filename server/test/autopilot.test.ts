import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import gateway from "../services/graphql-gateway";
import machinery from "../services/machinery";
import objectSets from "../services/object-set-service";

const call = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	base: string,
	method: string,
	suffix: string,
	value: unknown = {},
) => {
	const url = new URL(`http://localhost${base}${suffix}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	} as never);
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

const machineryCall = (method: string, suffix: string, value?: unknown) =>
	call(machinery, "/machinery/api", method, suffix, value);

const graphql = async (operations: Record<string, string>, request: object) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ operations, requests: [request] }),
	} as never);
	return JSON.parse(((await response?.text()) ?? "").trim().slice(5));
};

const definition = (name: string) => ({
	automations: [],
	dataEntitySets: [{ id: name, name, definition: { type: "objectSet" } }],
	context: {},
	contextV2: { objectTypeRids: ["ri.ontology.main.object-type.flights"] },
	excludedAutomations: [],
	associatedMonitorViewRids: [],
	display: {},
	objectSetFilters: [],
	humanTransitions: [],
	additionalOwningRids: [],
});

test("autopilot workbenches are created, versioned and registered in compass", async () => {
	const name = `Workbench ${crypto.randomUUID().slice(0, 8)}`;
	const created = await (
		await machineryCall("POST", "/autopilot/create", {
			folderRid: "ri.compass.main.folder.home",
			name,
			definition: definition("one"),
		})
	).json();
	expect(created.version).toBe(0);
	expect(created.rid).toStartWith("ri.machinery..autopilot.");
	expect(byRid(created.rid)).toMatchObject({
		name,
		type: "autopilot",
		parent: "ri.compass.main.folder.home",
	});

	const duplicate = await machineryCall("POST", "/autopilot/create", {
		folderRid: "ri.compass.main.folder.home",
		name,
		definition: definition("one"),
	});
	expect(duplicate.status).toBe(409);

	const updated = await (
		await machineryCall("POST", `/autopilot/${created.rid}/update`, {
			expectedVersion: 0,
			definition: definition("two"),
		})
	).json();
	expect(updated.version).toBe(1);
	expect(updated.createdAt).toBe(created.createdAt);

	const stale = await machineryCall(
		"POST",
		`/autopilot/${created.rid}/update`,
		{
			expectedVersion: 0,
			definition: definition("three"),
		},
	);
	expect(stale.status).toBe(409);

	const latest = await (
		await machineryCall("GET", `/autopilot/${created.rid}/latest`)
	).json();
	expect(latest.metadata.version).toBe(1);
	expect(latest.definition.dataEntitySets[0].id).toBe("two");
});

test("autopilot rejects bad folders, names and definitions", async () => {
	const base = { folderRid: "ri.compass.main.folder.home", name: "Bad" };
	expect(
		(
			await machineryCall("POST", "/autopilot/create", {
				...base,
				folderRid: "ri.compass.main.folder.missing",
				definition: definition("x"),
			})
		).status,
	).toBe(404);
	expect(
		(
			await machineryCall("POST", "/autopilot/create", {
				...base,
				name: " ",
				definition: definition("x"),
			})
		).status,
	).toBe(400);
	expect(
		(await machineryCall("POST", "/autopilot/create", { ...base })).status,
	).toBe(400);
	expect(
		(
			await machineryCall(
				"GET",
				"/autopilot/ri.machinery..autopilot.none/latest",
			)
		).status,
	).toBe(404);
});

test("autopilot user settings round trip and edits analysis answers empty", async () => {
	const created = await (
		await machineryCall("POST", "/autopilot/create", {
			folderRid: "ri.compass.main.folder.home",
			name: `Settings ${crypto.randomUUID().slice(0, 8)}`,
			definition: definition("settings"),
		})
	).json();
	expect(
		await (
			await machineryCall("GET", `/autopilot/${created.rid}/userSettings`)
		).json(),
	).toEqual({});
	await machineryCall("POST", `/autopilot/${created.rid}/userSettings`, {
		hideEmptyStates: true,
	});
	expect(
		await (
			await machineryCall("GET", `/autopilot/${created.rid}/userSettings`)
		).json(),
	).toEqual({ hideEmptyStates: true });
	expect(
		await (
			await machineryCall(
				"POST",
				"/autopilot-edits-history-analysis/get-analyzed-edits-history-for-object",
				{ objectRid: "x" },
			)
		).json(),
	).toEqual({ analyzedEdits: [], pageToken: null });
	expect(
		await (
			await machineryCall(
				"POST",
				"/autopilot-edits-history-analysis/get-transitions",
				{},
			)
		).json(),
	).toEqual({ discoveredTransitions: {} });
});

test("object set metadata and property types resolve for temporary object sets", async () => {
	const url = new URL(
		"http://localhost/object-set-service/api/objectSets/temporary",
	);
	const temporary = await (
		await objectSets.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => ({
				objectSet: {
					type: "filtered",
					filtered: {
						filter: {
							type: "exactMatch",
							exactMatch: { propertyId: "origin", terms: ["SFO"] },
						},
						objectSet: { type: "base", base: { objectTypeId: "flights" } },
					},
				},
				timeToLive: "ONE_HOUR",
			}),
		} as never)
	)?.json();
	const metadata = await graphql(
		{
			meta: "query GqlObjectSetMetadataQuery($objectSet: RID!) { objectSet(rid: $objectSet) { rid objectTypes { rid id _id } _id } }",
		},
		{ hash: "meta", variables: { objectSet: temporary.objectSetRid } },
	);
	expect(metadata.data.objectSet.objectTypes).toEqual([
		expect.objectContaining({
			rid: "ri.ontology.main.object-type.flights",
			id: "flights",
		}),
	]);
	const converted = await graphql(
		{
			convert:
				"query ObjectSetConvertorQuery($objectSetRid: RID!) { objectSetV2(rid: $objectSetRid, owningRid: $objectSetRid) { referencedObjectTypes { id latest { properties { id _id } _id } _id } referencedLinkTypes { id _id } _id } }",
		},
		{ hash: "convert", variables: { objectSetRid: temporary.objectSetRid } },
	);
	const [flights] = converted.data.objectSetV2.referencedObjectTypes;
	expect(flights.id).toBe("flights");
	expect(
		flights.latest.properties.map((property: { id: string }) => property.id),
	).toContain("origin");
	const properties = await graphql(
		{},
		{
			hash: "b8a6c7472f9275ef59629480a1b7b5b3d844212236c252735c50dace37d548a9",
			name: "ObjectTypePropertiesQuery",
			variables: { objectTypeId: "flights" },
		},
	);
	expect(
		properties.data.objectTypeById.branch.latest.properties.map(
			(property: { id: string; type: { __typename: string } }) => property.id,
		),
	).toContain("origin");
});

test("token subject decodes with atob for ids that need url unsafe characters", async () => {
	const { mintToken } = await import("../lib/auth");
	const id = "fbffbfff-ffff-ffff-ffff-fffffbffbfff";
	const token = mintToken({
		id,
		sessionId: "session",
	} as never);
	const payload = JSON.parse(atob(token.split(".")[1]));
	const bytes = [...atob(payload.sub)].map((char) =>
		char.charCodeAt(0).toString(16).padStart(2, "0"),
	);
	expect(bytes.join("")).toBe(id.replaceAll("-", ""));
});
