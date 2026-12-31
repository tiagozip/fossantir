import { expect, test } from "bun:test";
import {
	changeMembers,
	createGroup,
	createUser,
	updateUser,
} from "../lib/accounts";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { compassExtras } from "../services/compass-extras";
import gatekeeper from "../services/gatekeeper";
import multipass from "../services/multipass";

const callGatekeeper = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5320/multipass/api/authz${path}`);
	const response = await gatekeeper.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return { status: response.status, data: await response.json() };
};

const callMultipass = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5320/multipass/api${path}`);
	const response = await multipass.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return { status: response.status, data: await response.json() };
};

test("admins receive data catalog collection root operations", async () => {
	const rid = "ri.compass.main.collection-root.0";
	const requested = [
		"compass:collections:create-collection",
		"compass:tags:create-category",
		"compass:tags:create-tag",
		"compass:tags:delete-category",
		"compass:tags:delete-tag",
		"compass:tags:edit-category",
		"compass:tags:edit-tag",
		"compass:tags:use-tag",
	];
	const admin = await callGatekeeper(
		`/batch/operations?${requested.map((op) => `operations=${encodeURIComponent(op)}`).join("&")}`,
		"POST",
		[rid],
	);
	expect(admin.data.resourceToOperationsMap[rid]).toEqual(requested);

	const user = await createUser({ username: "gk-catalog-user", isAdmin: false });
	const userCtx = {
		id: user.id,
		username: user.username,
		displayName: user.displayName,
		email: user.email,
		isAdmin: false,
	};
	const denied = await userContext.run(userCtx, () =>
		callGatekeeper(
			`/batch/operations?${requested.map((op) => `operations=${encodeURIComponent(op)}`).join("&")}`,
			"POST",
			[rid],
		),
	);
	expect(denied.data.resourceToOperationsMap[rid]).toEqual([]);
});

test("gatekeeper and multipass authz evaluate principal roles and group grants", async () => {
	const viewer = await createUser({ username: "gk-viewer", isAdmin: false });
	const editor = await createUser({ username: "gk-editor", isAdmin: false });
	const stranger = await createUser({
		username: "gk-stranger",
		isAdmin: false,
	});
	const disabled = await createUser({
		username: "gk-disabled",
		isAdmin: false,
	});
	await updateUser(disabled.id, { status: "disabled" });

	const editorsGroup = await createGroup("gk-editors", "Editors group");
	await changeMembers(editorsGroup.id, [editor.id], []);

	const dataset = resources.find((r) => r.type === "dataset");
	if (!dataset) throw new Error("Missing seed dataset");
	const rid = dataset.rid;

	const updateUrl = new URL(
		`http://localhost:5320/compass/api/roles/v2/${encodeURIComponent(rid)}`,
	);
	await compassExtras.handle({
		req: new Request(updateUrl, { method: "POST" }),
		url: updateUrl,
		path: updateUrl.pathname,
		method: "POST",
		body: async () => ({
			grantPatches: [
				{
					patchOperation: "ADD",
					roleGrant: {
						role: "compass:view",
						principal: { type: "USER", id: viewer.id },
					},
				},
				{
					patchOperation: "ADD",
					roleGrant: {
						role: "compass:edit",
						principal: { type: "GROUP", id: editorsGroup.id },
					},
				},
			],
		}),
	});

	try {
		const viewerCtx = {
			id: viewer.id,
			username: viewer.username,
			displayName: viewer.displayName,
			email: viewer.email,
			isAdmin: false,
		};
		const editorCtx = {
			id: editor.id,
			username: editor.username,
			displayName: editor.displayName,
			email: editor.email,
			isAdmin: false,
		};
		const strangerCtx = {
			id: stranger.id,
			username: stranger.username,
			displayName: stranger.displayName,
			email: stranger.email,
			isAdmin: false,
		};
		const disabledCtx = {
			id: disabled.id,
			username: disabled.username,
			displayName: disabled.displayName,
			email: disabled.email,
			isAdmin: false,
		};

		const viewerOps = await userContext.run(viewerCtx, () =>
			callMultipass("/authz/batch/operations", "POST", {
				requests: [{ resource: rid }],
			}),
		);
		expect(viewerOps.data.resourceToOperationsMap[rid]).toContain(
			"compass:view",
		);
		expect(viewerOps.data.resourceToOperationsMap[rid]).not.toContain(
			"compass:edit",
		);
		expect(viewerOps.data.resourceToOperationsMap[rid]).not.toContain(
			"compass:manage",
		);

		const viewerAccess = await userContext.run(viewerCtx, () =>
			callGatekeeper(
				`/access/detailed/${encodeURIComponent(rid)}?operations=compass:view&operations=compass:edit`,
				"GET",
			),
		);
		expect(viewerAccess.data).toEqual({
			"compass:view": true,
			"compass:edit": false,
		});

		const viewerHasEdit = await userContext.run(viewerCtx, () =>
			callMultipass(
				`/authz/access/${encodeURIComponent(rid)}?operations=compass:edit`,
				"GET",
			),
		);
		expect(viewerHasEdit.data).toBe(false);

		const editorOps = await userContext.run(editorCtx, () =>
			callGatekeeper("/batch/operations", "POST", [rid]),
		);
		expect(editorOps.data.resourceToOperationsMap[rid]).toContain(
			"compass:edit",
		);
		expect(editorOps.data.resourceToOperationsMap[rid]).toContain(
			"compass:write-resource",
		);
		expect(editorOps.data.resourceToOperationsMap[rid]).not.toContain(
			"compass:manage",
		);

		const strangerOps = await userContext.run(strangerCtx, () =>
			callGatekeeper("/batch/operations", "POST", [rid]),
		);
		expect(strangerOps.data.resourceToOperationsMap[rid]).toEqual([]);

		const strangerBatchAccess = await userContext.run(strangerCtx, () =>
			callGatekeeper("/batch/access?operations=compass:view", "POST", [rid]),
		);
		expect(strangerBatchAccess.data[rid]).toBe(false);

		const disabledOps = await userContext.run(disabledCtx, () =>
			callGatekeeper("/batch/operations", "POST", [rid]),
		);
		expect(disabledOps.data.resourceToOperationsMap[rid]).toEqual([]);

		const shared = await userContext.run(editorCtx, () =>
			callGatekeeper("/batch/getSharedOperations", "POST", {
				resources: [rid],
				otherUserIds: [viewer.id],
				operationMask: ["compass:view", "compass:edit"],
			}),
		);
		expect(shared.data[rid]).toEqual(["compass:view"]);
	} finally {
		delete state.roleGrants[rid];
	}
});

test("change-log returns empty array", async () => {
	const res = await callGatekeeper("/change-log", "GET");
	expect(res.data).toEqual([]);
});

test("detailed access shapes and shared operations are mocked", async () => {
	const rid = "ri.compass.main.folder.0";
	const res1 = await callGatekeeper(`/access/detailed/${rid}`, "GET");
	expect(res1.data).toEqual(expect.any(Object));

	const res2 = await callGatekeeper(`/shared/batch/${rid}/getSharedOperations`, "POST", { operations: ["compass:view"] });
	expect(res2.data).toEqual(expect.any(Object));
});
