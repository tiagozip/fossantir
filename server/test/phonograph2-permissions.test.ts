import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { compassExtras } from "../services/compass-extras";
import phonograph2 from "../services/phonograph2";
import phonograph2Objects, {
	objectTypes,
} from "../services/phonograph2-objects";

const callPhonograph = async (
	service: typeof phonograph2 | typeof phonograph2Objects,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`http://localhost:5320${path}`);
	const res = await service.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => data,
	});
	if (!res) throw new Error(`No response for ${path}`);
	return { status: res.status, data: await res.json() };
};

test("phonograph2 and phonograph2-objects permission checks enforce dataset role grants", async () => {
	const types = objectTypes();
	const targetType = types[0];
	if (!targetType) throw new Error("No object types seeded");
	const datasetRid = targetType.datasetRid;

	const viewer = await createUser({ username: "pg-viewer", isAdmin: false });
	const editor = await createUser({ username: "pg-editor", isAdmin: false });
	const stranger = await createUser({
		username: "pg-stranger",
		isAdmin: false,
	});

	const updateUrl = new URL(
		`http://localhost:5320/compass/api/roles/v2/${encodeURIComponent(datasetRid)}`,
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
						principal: { type: "USER", id: editor.id },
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

		const viewerDataCheck = await userContext.run(viewerCtx, () =>
			callPhonograph(
				phonograph2Objects,
				"/phonograph2/api/objects/permission/data/check",
				{ objectTypeId: targetType.id },
			),
		);
		expect(viewerDataCheck.data).toEqual({
			hasPermission: true,
			allowed: true,
		});

		const strangerDataCheck = await userContext.run(strangerCtx, () =>
			callPhonograph(
				phonograph2Objects,
				"/phonograph2/api/objects/permission/data/check",
				{ objectTypeId: targetType.id },
			),
		);
		expect(strangerDataCheck.data).toEqual({
			hasPermission: false,
			allowed: false,
		});

		const bulkUsersCheck = await userContext.run(editorCtx, () =>
			callPhonograph(
				phonograph2,
				"/phonograph2/api/objects/permission/bulk/data",
				{
					objectTypeIds: [targetType.id],
					userIds: [viewer.id, stranger.id],
				},
			),
		);
		expect(bulkUsersCheck.data.permissions[targetType.id]).toBe(false);
		expect(bulkUsersCheck.data.userPermissions[viewer.id][targetType.id]).toBe(
			true,
		);
		expect(
			bulkUsersCheck.data.userPermissions[stranger.id][targetType.id],
		).toBe(false);

		const viewerEditCheck = await userContext.run(viewerCtx, () =>
			callPhonograph(
				phonograph2,
				"/phonograph2/api/objects/permission/bulk/check-edit",
				{
					objectTypeCheckEditPermissionRequests: {
						[targetType.id]: { objectPrimaryKeys: ["1"] },
					},
				},
			),
		);
		expect(
			viewerEditCheck.data.objectTypeCheckEditPermissionResponses[
				targetType.id
			],
		).toEqual({
			authorizedPropertiesForEditing: [],
			authorizedObjectTypeLevelOperations: [],
			objectCheckEditPermissionResponses: [
				{
					objectPrimaryKey: "1",
					authorizedObjectLevelOperations: [],
				},
			],
		});

		const editorEditCheck = await userContext.run(editorCtx, () =>
			callPhonograph(
				phonograph2,
				"/phonograph2/api/objects/permission/bulk/check-edit",
				{
					objectTypeCheckEditPermissionRequests: {
						[targetType.id]: { objectPrimaryKeys: ["1"] },
					},
				},
			),
		);
		const editorResp =
			editorEditCheck.data.objectTypeCheckEditPermissionResponses[
				targetType.id
			];
		expect(editorResp.authorizedObjectTypeLevelOperations).toEqual([
			"CREATE_OBJECT",
		]);
		expect(editorResp.authorizedPropertiesForEditing.length).toBeGreaterThan(0);
		expect(editorResp.objectCheckEditPermissionResponses[0]).toEqual({
			objectPrimaryKey: "1",
			authorizedObjectLevelOperations: ["EDIT_OBJECT", "DELETE_OBJECT"],
		});
	} finally {
		delete state.roleGrants[datasetRid];
	}
});
