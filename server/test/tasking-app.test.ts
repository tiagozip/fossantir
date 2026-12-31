import { expect, test } from "bun:test";
import { exampleAppsService } from "../services/example-apps";
import objectsWriteback from "../services/objects-writeback";
import { ontologyV2ActionsService } from "../services/ontology-v2-actions";
import objects from "../services/ontology-v2-objects";
import type { Service } from "../router";

const call = async (service: Service, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const ontology = "/api/v2/ontologies/default";
const apply = async (action: string, parameters: Record<string, unknown>) => {
	const response = await call(ontologyV2ActionsService, "POST", `${ontology}/actions/${action}/apply`, {
		parameters,
		options: { returnEdits: "ALL" },
	});
	return { status: response.status, data: await response.json() };
};
const search = async (type: string, where?: unknown) =>
	(await (await call(objects, "POST", `${ontology}/objects/${type}/search`, { where })).json()).data as Record<string, string>[];

test("the hosted app serves its files and seeds the tasking types", async () => {
	const redirect = await call(exampleAppsService, "GET", "/example-apps/tasking");
	expect(redirect.status).toBe(302);
	const page = await call(exampleAppsService, "GET", "/example-apps/tasking/");
	expect(page.headers.get("content-type")).toContain("text/html");
	expect(await page.text()).toContain("Tasking board");
	const script = await call(exampleAppsService, "GET", "/example-apps/tasking/app.js");
	expect(script.headers.get("content-type")).toContain("javascript");
	expect(await exampleAppsService.handle({
		req: new Request("http://localhost/example-apps/tasking/../x.js"),
		url: new URL("http://localhost/example-apps/tasking/x.ts"),
		path: "/example-apps/tasking/x.ts",
		method: "GET",
		body: async () => undefined,
	})).toBeUndefined();
	const seeded = await search("tasks");
	expect(seeded.map((task) => task.task_id)).toEqual(expect.arrayContaining(["T-1", "T-2", "T-3"]));
});

test("tasks are created, linked, reassigned, commented on and audited through actions", async () => {
	const id = `T-test-${Date.now().toString(36)}`;
	const created = await apply("create-tasks", {
		task_id: id,
		title: "Repaint markings",
		status: "todo",
		assignee: "alice",
		linked_type: "airports",
		linked_key: "JFK",
		created_at: "2026-11-26T23:00:00Z",
	});
	expect(created.status).toBe(200);
	expect(created.data.edits.edits).toEqual([{ type: "addObject", primaryKey: id, objectType: "tasks" }]);

	const moved = await apply("modify-tasks", { objectRid: id, status: "in_progress", assignee: "bob" });
	expect(moved.status).toBe(200);
	const [task] = await search("tasks", { type: "eq", field: "task_id", value: id });
	expect(task.status).toBe("in_progress");
	expect(task.assignee).toBe("bob");
	expect(task.title).toBe("Repaint markings");

	const commented = await apply("create-task_comments", {
		comment_id: `C-${id}`,
		task_id: id,
		author: "bob",
		body: "started",
		created_at: "2026-11-26T23:05:00Z",
	});
	expect(commented.status).toBe(200);
	const comments = await search("task_comments", { type: "eq", field: "task_id", value: id });
	expect(comments.map((comment) => comment.body)).toEqual(["started"]);

	const duplicate = await apply("create-tasks", { task_id: id, title: "again" });
	expect(duplicate.status).toBe(400);

	const log = await (
		await call(objectsWriteback, "POST", "/actions/api/actions/log/object/batch", {
			objects: [{ objectTypeId: "tasks", primaryKey: { task_id: id } }],
		})
	).json();
	const kinds = log.values.map((entry: { action: { actionTypeRid: string } }) => entry.action.actionTypeRid);
	expect(kinds.toSorted()).toEqual(["ri.actions.main.action-type.create-tasks", "ri.actions.main.action-type.modify-tasks"]);
	const modify = log.values.find((entry: { action: { actionTypeRid: string } }) => entry.action.actionTypeRid.endsWith("modify-tasks"));
	expect(modify.action.parameters.parameters.status).toBe("in_progress");
});
