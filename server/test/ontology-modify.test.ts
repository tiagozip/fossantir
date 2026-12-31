import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";
import writeback from "../services/objects-writeback";
import ontologyMetadata from "../services/ontology-metadata";

const call = async (
	service: typeof ontologyMetadata,
	prefix: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await service.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

const meta = (path: string, payload?: unknown) =>
	call(ontologyMetadata, "/ontology-metadata/api", path, payload);

test("modify creates a link type and an action type and diff reports them", async () => {
	const before = (await meta("/ontology/v2/load")).data
		.currentOntologyVersion as string;
	const suffix = crypto.randomUUID().slice(0, 8);
	const linkId = `id-${suffix}`;
	const modified = await meta("/ontology/v2/modify", {
		linkTypes: {
			[linkId]: {
				type: "create",
				create: {
					linkType: {
						linkTypeId: linkId,
						definition: {
							type: "oneToMany",
							oneToMany: {
								cardinalityHint: "ONE_TO_MANY",
								oneSidePrimaryKeyToManySidePropertyMapping: { code: "dest" },
								objectTypeIdManySide: "flights",
								objectTypeIdOneSide: "airports",
								manyToOneLinkMetadata: {
									displayMetadata: {
										displayName: "Dest",
										pluralDisplayName: "Dests",
									},
									apiName: `dest${suffix}`,
								},
								oneToManyLinkMetadata: {
									displayMetadata: {
										displayName: "Arrival",
										pluralDisplayName: "Arrivals",
									},
									apiName: `arrivals${suffix}`,
								},
							},
						},
						status: { type: "experimental", experimental: {} },
					},
				},
			},
		},
		actionTypesToCreate: {
			clientAction: {
				apiName: `create-flight-${suffix}`,
				displayMetadata: { displayName: "Create flight" },
				logic: {
					rules: [
						{
							type: "addObjectRule",
							addObjectRule: {
								objectTypeId: "flights",
								propertyValues: {
									flight_id: { type: "parameterId", parameterId: "flight_id" },
								},
								logicRuleIdentifier: {
									type: "logicRuleIdInRequest",
									logicRuleIdInRequest: "r1",
								},
							},
						},
					],
				},
				parameters: {
					flight_id: {
						type: { type: "integer", integer: {} },
						displayMetadata: { displayName: "Flight id" },
						validation: { defaultValidation: {} },
					},
				},
				parameterOrdering: ["flight_id"],
			},
		},
	});
	expect(modified.status).toBe(200);
	const { createdLinkTypes, createdActionTypeRids, ontologyVersion } =
		modified.data;
	const linkRid = createdLinkTypes[linkId] as string;
	const actionRid = createdActionTypeRids.clientAction as string;
	expect(linkRid).toBe(`ri.ontology.main.link-type.${linkId}`);
	expect(ontologyVersion).not.toBe(before);
	expect(modified.data.createdActionTypes[0].metadata.rid).toBe(actionRid);

	const loaded = await meta("/ontology/ontology/bulkLoadEntities", {
		objectTypes: [],
		linkTypes: [{ rid: linkRid }],
		actionTypes: [{ rid: actionRid }],
	});
	expect(
		loaded.data.linkTypes.some(
			(l: { linkType: { rid: string } }) => l.linkType.rid === linkRid,
		),
	).toBe(true);
	expect(loaded.data.actionTypes).toHaveLength(1);
	expect(loaded.data.actionTypes[0].actionType.metadata.rid).toBe(actionRid);

	const diff = await meta(
		"/ontology/v2/ri.ontology.main.ontology.fossantir/diff",
		{ baseOntologyVersion: before, newOntologyVersion: ontologyVersion },
	);
	expect(diff.data.diff.affectedLinkTypes[linkRid]).toBe("CREATED");
	expect(diff.data.diff.affectedActionTypes[actionRid]).toBe("CREATED");

	const applied = await call(writeback, "/actions/api", "/actions", {
		actionTypeRid: actionRid,
		parameters: {
			flight_id: {
				type: "integer",
				integer: 880000 + Math.floor(Math.random() * 9999),
			},
		},
	});
	expect(applied.status).toBe(200);
	expect(applied.data.actionRid).toBeString();

	const removed = await meta("/ontology/v2/modify", {
		actionTypesToDelete: [actionRid],
		linkTypes: { [linkRid]: { type: "delete", rid: linkRid } },
	});
	expect(removed.status).toBe(200);
	const afterDiff = await meta(
		"/ontology/v2/ri.ontology.main.ontology.fossantir/diff",
		{
			baseOntologyVersion: ontologyVersion,
			newOntologyVersion: removed.data.ontologyVersion,
		},
	);
	expect(afterDiff.data.diff.affectedLinkTypes[linkRid]).toBe("DELETED");
	expect(afterDiff.data.diff.affectedActionTypes[actionRid]).toBe("DELETED");
});

const graphql = async (query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { op: query },
			requests: [{ hash: "op", variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return JSON.parse((await response.text()).trim().slice(5)).data;
};

test("graphql lists, filters and loads created action types", async () => {
	const apiName = `list-${crypto.randomUUID().slice(0, 8)}`;
	const modified = await meta("/ontology/v2/modify", {
		actionTypesToCreate: {
			listed: {
				apiName,
				displayMetadata: {
					displayName: `Listed ${apiName}`,
					description: "",
					typeClasses: [],
					icon: null,
				},
				parameters: {
					flight_id: {
						type: { type: "integer", integer: {} },
						displayMetadata: { displayName: "Flight id", typeClasses: [] },
					},
				},
				parameterOrdering: ["flight_id"],
				logic: {
					rules: [
						{
							type: "addObjectRule",
							addObjectRule: {
								objectTypeId: "flights",
								propertyValues: {},
							},
						},
					],
				},
			},
		},
	});
	const rid = modified.data.createdActionTypeRids.listed as string;
	const page = await graphql(
		"query q($filter: ActionTypeFilter) { actionTypes(pageSize: 10, filter: $filter) { totalNumberOfResults values { displayName actionType { rid } } } }",
		{ filter: { displayNameContains: apiName, type: "OR" } },
	);
	expect(page.actionTypes.totalNumberOfResults).toBe(1);
	expect(page.actionTypes.values[0].actionType.rid).toBe(rid);
	expect(page.actionTypes.values[0].displayName).toBe(`Listed ${apiName}`);

	const all = await graphql(
		"query q($rids: [RID!]) { actionTypes(pageSize: 50, filterToActionTypeRids: $rids) { totalNumberOfResults } }",
		{ rids: [rid] },
	);
	expect(all.actionTypes.totalNumberOfResults).toBe(1);

	const loaded = await graphql(
		"query q($rid: RID!) { actionType(rid: $rid) { latestVersion { displayName logic { rules { __typename } } } } }",
		{ rid },
	);
	expect(loaded.actionType.latestVersion.logic.rules[0].__typename).toBe(
		"ActionTypeRule_AddObject",
	);
	await meta("/ontology/v2/modify", { actionTypesToDelete: [rid] });
});
