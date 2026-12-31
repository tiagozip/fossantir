import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import gateway from "../services/graphql-gateway";
import interventions from "../services/interventions";

const handleInterventions = async (method: string, path = "/interventions/api") => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	return interventions.handle(ctx);
};

const gql = async (name: string, query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { [name]: query },
			requests: [{ hash: name, name, variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	const text = await response.text();
	return JSON.parse(text.trim().slice(5)).data;
};

test("GET /interventions/api lists the seeded upgrade interventions", async () => {
	const response = await handleInterventions("GET");
	expect(response).toBeDefined();
	if (!response) return;
	expect(response.status).toBe(200);
	const body = await response.json();
	expect(body.interventions.length).toBeGreaterThan(0);
});

test("interventions service does not implement writes", async () => {
	const response = await handleInterventions("POST");
	expect(response).toBeUndefined();
});

test("resource alert intervention GraphQL fields resolve to the empty local boundary", async () => {
	const data = await gql(
		"FileAlertSummaryQuery",
		`query FileAlertSummaryQuery($rid: RID!) {
  resourceMetadata(rid: $rid) {
    interventionResources {
      status
      ignored { time }
      assignees { _id }
      intervention {
        dueAt
        rid
        title
        description
        _id
      }
      _id
    }
    statusInfo { __typename }
    _id
  }
}`,
		{ rid: "ri.compass.main.folder.proj-demo" },
	);
	expect(data.resourceMetadata.interventionResources).toEqual([]);
	expect(data.resourceMetadata.statusInfo).toBeNull();
});
