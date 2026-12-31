import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import { taskOf } from "../services/approvals";

beforeAll(loadServices);

const call = async (method: string, path: string, payload: unknown, status = 200) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return response.json();
};

test("ontology access requests share approval storage and filter by tagged entity", async () => {
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const entityRid = { type: "objectTypeRid", objectTypeRid: rid };
	const created = await call("POST", "/ai-fde/api/ontology/access-request/request", {
		entityRid, title: "Need read access", description: "For analysis",
	});
	const other = await call("POST", "/ontology-metadata/api/ontology/access-request/request", {
		entityRid: { type: "linkTypeRid", linkTypeRid: rid }, title: "Need links",
	});
	expect(taskOf(created.rid)?.title).toBe("Need read access");
	const requests = await call("POST", "/ai-fde/api/ontology/access-request/getAccessRequestsForOntologyEntity", {
		objectTypeRids: [rid, "missing"], linkTypeRids: [rid],
	});
	expect(requests.objectTypeRids).toEqual({ [rid]: [created.rid], missing: [] });
	expect(requests.linkTypeRids).toEqual({ [rid]: [other.rid] });
	const update = await call("PUT", `/ai-fde/api/ontology/access-request/${created.rid}`, {
		title: "Updated request", description: "More detail", entityRid: { ...entityRid, objectTypeRid: "wrong" },
	});
	expect(update.accessRequest.entityRid).toEqual(entityRid);
	const loaded = await call("POST", "/ai-fde/api/ontology/access-request/loadAccessRequestDetails", {
		accessRequestRids: [created.rid, "missing"],
	});
	expect(loaded.accessRequests).toEqual({ [created.rid]: update.accessRequest });
	expect(loaded.accessRequests[created.rid].title).toBe("Updated request");
	const stored = await kvGet<Record<string, { request: { description: string } }>>("approvals", "tasks");
	expect(stored?.[created.rid].request.description).toBe("More detail");
	await call("PUT", "/ai-fde/api/ontology/access-request/missing", {}, 404);
	await call("POST", "/ai-fde/api/ontology/access-request/request", { entityRid: {} }, 400);
});
