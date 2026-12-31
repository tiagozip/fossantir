import { expect, test } from "bun:test";
import { me, resources } from "../../server/lib/store";
import type { Ctx } from "../../server/router";
import compass from "../../server/services/compass";
import gateway from "../../server/services/graphql-gateway";

test("current user can create and edit in folders owned by another user", async () => {
	const containers = resources.filter((resource) =>
		["compass-folder", "compass-project"].includes(resource.type),
	);
	for (const container of containers) {
		const originalCreator = container.createdBy;
		container.createdBy = "another-user";
		try {
			const url = new URL(
				`http://localhost:5340/compass/api/resources/${container.rid}`,
			);
			const context: Ctx = {
				req: new Request(url),
				url,
				path: url.pathname,
				method: "GET",
				body: async () => ({}),
			};
			const response = await compass.handle(context);
			const decorated = await response?.json();
			expect(decorated.operations).toContain("compass:write-resource");
			expect(decorated.operations).toContain("compass:create-autosave");
			const payload = {
				query: `query Permissions($rid: RID!, $userId: String!) {
					resourceMetadata(rid: $rid) {
						permissions { canEditMetadata canCreateChildren }
						available: childNameValid(name: "permission regression unique name")
						duplicate: childNameValid(name: "${resources.find((resource) => resource.parent === container.rid)?.name ?? ""}")
						userRoles { operations { id } }
						principalAccess(principalId: $userId) { effectiveRoles { role { operations { id } } } }
					}
				}`,
				variables: { rid: container.rid, userId: me.id },
			};
			const result = await gateway.handle({
				...context,
				path: "/graphql-gateway/api",
				method: "POST",
				body: async () => payload,
			});
			const data = JSON.parse((await result?.text())?.slice(5).trim() ?? "{}")
				.data.resourceMetadata;
			expect(data.permissions.canEditMetadata).toBe(true);
			expect(data.permissions.canCreateChildren).toBe(true);
			expect(data.available).toBe(true);
			if (resources.some((resource) => resource.parent === container.rid))
				expect(data.duplicate).toBe(false);
			expect(
				data.userRoles[0].operations.map(
					(operation: { id: string }) => operation.id,
				),
			).toEqual(decorated.operations);
			expect(
				data.principalAccess.effectiveRoles[0].role.operations.map(
					(operation: { id: string }) => operation.id,
				),
			).toEqual(decorated.operations);
		} finally {
			container.createdBy = originalCreator;
		}
	}
});
