import { json, type Service } from "../router";

const prefix = "/multipass/api/roles/v2";

const svc: Service = {
	name: "multipassRoles",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);

		if (method === "GET" && rest === "/config") {
			return json({
				roleConfiguration: {
					roles: [],
					roleSets: [],
				},
			});
		}

		if (
			method === "GET" &&
			(rest === "/all" || rest === "/all-including-deleted")
		) {
			return json({ roles: [] });
		}

		if (method === "PUT" && rest === "/allRoleSets") {
			await body();
			return json({ roleSets: [] });
		}

		if (method === "PUT" && rest === "/roleSets") {
			await body();
			return json({ roleSets: [] });
		}

		if (method === "PUT" && rest === "/roles/roleSets") {
			await body();
			return json({ roleSets: [] });
		}

		if (method === "POST" && rest === "/resources") {
			await body();
			return json({
				rolesByResource: {},
			});
		}

		return undefined;
	},
};

export default svc;
