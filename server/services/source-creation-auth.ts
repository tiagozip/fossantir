import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Service, json } from "../router";

const service = (name: string, prefix: string): Service => ({
	name,
	prefix,
	handle: async ({ path, method, body }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/source-creation-auth$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (method === "POST") {
			if (!currentUser().isAdmin) return permissionDenied();
			const input = await body();
			if (typeof input?.enableOrganizationScopedSourceCreation !== "boolean")
				return invalidArgument("enableOrganizationScopedSourceCreation must be boolean");
			const value = { organizationPermissionsEnabled: input.enableOrganizationScopedSourceCreation };
			await migrate();
			await kvSet("source-creation-auth", rid, value);
			return json(value);
		}
		if (method === "GET")
			return json((await kvGet<{ organizationPermissionsEnabled: boolean }>("source-creation-auth", rid)) ?? { organizationPermissionsEnabled: false });
		return undefined;
	},
});

export const magritteSourceCreationAuth = service(
	"magritte-source-creation-auth",
	"/magritte-coordinator/api/source-creation-auth/organizations",
);

export default service(
	"source-creation-auth",
	"/ai-fde/api/source-creation-auth/organizations",
);
