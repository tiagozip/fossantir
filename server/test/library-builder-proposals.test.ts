import { expect, test } from "bun:test";
import libraryService from "../services/library-builder";
import proposalsService from "../services/library-builder-proposals";
const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const service = path.includes("/v1/") ? libraryService : proposalsService;
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const read = async (method: string, path: string, input: unknown = {}) => {
	const response = await call(method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("proposal creation, lookup, review, events, filtering and closure", async () => {
	const created = await read("POST", "/library-builder/v1/create", { name: "Review library" });
	const rid = created.libraryDetails.rid;
	const source = (await read("POST", `/library-builder/v1/${rid}/sandboxes/create`, { name: "change" })).sandbox.id;
	const target = created.initialSandbox.id;
	const proposal = (await read("POST", `/library-builder/${rid}/proposals/create`, { details: { name: "Ship update", description: "First", sourceSandbox: source, targetSandbox: target } })).proposal;
	expect(proposal.status.type).toBe("open");
	expect((await read("GET", `/library-builder/${proposal.rid}`)).proposal.id).toBe(proposal.id);
	expect((await read("PUT", "/library-builder/proposals/getMany", { proposalRids: [proposal.rid, "missing"] })).proposals).toHaveLength(1);
	expect((await read("POST", `/library-builder/${rid}/proposals/by-created-at?limit=1`, { statusKind: "OPEN", sourceSandboxIds: [source] })).proposals[0].id).toBe(proposal.id);
	expect((await read("POST", `/library-builder/${rid}/proposals/by-created-at`, { statusKind: "OPEN", sourceSandboxIds: [target] })).proposals).toHaveLength(0);
	expect((await read("GET", `/library-builder/${rid}/proposals/${proposal.id}/check-status`)).canMerge).toBe(true);
	const update = (await read("POST", `/library-builder/${rid}/proposals/${proposal.id}`, { currentVersion: proposal.version, details: { name: "Ship v2", description: "Second" } })).proposal;
	expect(update.details.name).toBe("Ship v2");
	const reviewed = (await read("POST", `/library-builder/${rid}/proposals/${proposal.id}/review`, { decision: "APPROVE", comment: "OK" })).proposal;
	expect(reviewed.reviews).toBeDefined();
	expect((await read("GET", `/library-builder/${rid}/proposals/${proposal.id}/check-status`)).approvalCount).toBe(1);
	expect((await read("PUT", `/library-builder/${rid}/proposals/${proposal.id}/events?limit=2`, {})).events.map((e: { type: string }) => e.type)).toEqual(["reviewed", "updated"]);
	const closed = (await read("POST", `/library-builder/${rid}/proposals/${proposal.id}/close`, { reason: "completed" })).proposal;
	expect(closed.status.closed.reason).toBe("completed");
	expect((await read("GET", `/library-builder/${rid}/proposals/${proposal.id}/check-status`)).canMerge).toBe(false);
	expect((await read("POST", `/library-builder/${rid}/proposals/by-created-at`, { statusKind: "CLOSED" })).proposals).toHaveLength(1);
	expect((await call("POST", `/library-builder/${rid}/proposals/${proposal.id}/review`, { decision: "APPROVE" })).status).toBe(409);
});
