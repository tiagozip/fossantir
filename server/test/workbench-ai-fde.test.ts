import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const paths: Record<string, string> = {
	"/get-service-metadata": "/ai-fde/api/get-service-metadata",
	"/create-boards": "/ai-fde/api/create-boards",
	"/load-boards": "/ai-fde/api/load-boards",
	"/apply-operations": "/ai-fde/api/apply-operations",
	"/execute-checklist-outcome": "/ai-fde/api/execute-checklist-outcome",
	"/copy-board": "/ai-fde/api/copy-board",
	"/set-board-configuration": "/ai-fde/api/set-board-configuration",
	"/load-board-membership": "/ai-fde/api/load-board-membership",
};
const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${paths[path]}`);
	const result = await aiFde.handle({ url, method, path: url.pathname, req: new Request(url, { method }), body: async () => value });
	if (!result) throw new Error(`unhandled: ${path}`);
	return result;
};

test("a configured checklist outcome transitions only its target item", async () => {
	const created = await (await call("PUT", "/create-boards", { requests: [{ operation: { itemStates: { a: "OPEN", b: "OPEN" } } }] })).json();
	const boardGid = created.boards[0].id;
	await call("PUT", "/set-board-configuration", { boardGid, states: { OPEN: {}, CLOSED: {} }, outcomes: { resolve: { sourceState: "OPEN", targetState: "CLOSED" } } });
	const input = { boardGid, outcomeId: "resolve", itemId: "a" };
	await userContext.run({ ...fallbackUser, id: "other-user", isAdmin: false }, async () => {
		expect((await call("PUT", "/execute-checklist-outcome", input)).status).toBe(403);
	});
	const response = await call("PUT", "/execute-checklist-outcome", input);
	expect(response.status).toBe(200);
	const updated = await response.json();
	expect(updated.board.itemStates).toEqual({ a: "CLOSED", b: "OPEN" });
	expect(updated.revisionId).toBe(2);
	expect((await call("PUT", "/execute-checklist-outcome", input)).status).toBe(409);
	expect((await call("PUT", "/execute-checklist-outcome", { ...input, outcomeId: "unknown" })).status).toBe(409);
	const loaded = await (await call("PUT", "/load-boards", { boards: [boardGid] })).json();
	expect(loaded.boards[boardGid]).toEqual(updated);
});

test("workbench boards persist operations, configuration, copies and membership", async () => {
	const before = await (await call("GET", "/get-service-metadata")).json();
	expect((await call("PUT", "/create-boards", { requests: [] })).status).toBe(400);
	const created = await (await call("PUT", "/create-boards", { requests: [{ operation: { title: "Orders" }, security: {} }] })).json();
	const id = created.boards[0].id;
	expect((await (await call("GET", "/get-service-metadata")).json()).boardCount).toBe(before.boardCount + 1);
	const source = { objectType: { objectType: "ri.ontology.main.object-type.order", stateSource: { type: "ontology", ontology: { statePropertyRid: "status", transitionActionTypeRid: "transition" } } }, type: "objectType" };
	expect((await call("PUT", "/apply-operations", { id, operations: [{ type: "unknown" }] })).status).toBe(400);
	const updated = await (await call("PUT", "/apply-operations", { id, baseRevisionId: 0, operations: [{ type: "setBoardSource", setBoardSource: { boardSource: source } }] })).json();
	expect(updated.revisionId).toBe(1);
	expect((await call("PUT", "/apply-operations", { id, baseRevisionId: 0, operations: [{ type: "setTitle", setTitle: { title: "Stale" } }] })).status).toBe(409);
	const configured = await (await call("PUT", "/set-board-configuration", { boardGid: id, stateOrder: ["OPEN", "CLOSED"], states: { OPEN: { label: "Open" } }, checklistItems: {}, outcomes: {}, clauses: {}, requirements: {}, callsToAction: {}, conditionalStyling: {} })).json();
	expect(configured.revisionId).toBe(2);
	const loaded = await (await call("PUT", "/load-boards", { boards: [id, "missing"] })).json();
	expect(loaded.boards[id].board.boardSource).toEqual(source);
	expect(loaded.boards[id].configuration.stateOrder).toEqual(["OPEN", "CLOSED"]);
	expect(loaded.boards.missing).toBeUndefined();
	const copy = await (await call("PUT", "/copy-board", { boardGid: id })).json();
	expect(copy.id).not.toBe(id);
	expect(copy.revisionId).toBe(0);
	expect(copy.board.boardSource).toEqual(source);
	const membership = await (await call("PUT", "/load-board-membership", { boards: [id, "missing"] })).json();
	expect(membership.membership[id]).toEqual({ canView: true, canEdit: true, isOwner: true });
	expect(membership.membership.missing.canView).toBe(false);
	await userContext.run({ ...fallbackUser, id: "other-user", isAdmin: false }, async () => {
		expect((await call("PUT", "/set-board-configuration", { boardGid: id, stateOrder: [] })).status).toBe(403);
		expect((await (await call("PUT", "/load-board-membership", { boards: [id] })).json()).membership[id].canEdit).toBe(false);
	});
});
