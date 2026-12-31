import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch } from "../router";

export const accessFixture = async (label: string) => {
	const suffix = `${label}-${crypto.randomUUID().slice(0, 8)}`;
	const person = async (role: string, isAdmin = false): Promise<CurrentUser> => {
		const { id, username } = await createUser({ username: `${role}-${suffix}`, isAdmin });
		return { id, username, displayName: username, email: "", isAdmin };
	};
	const owner = await person("owner");
	const other = await person("other");
	const admin = await person("admin", true);
	const added: string[] = [];
	const resource = (type: string, name: string, parent: string, createdBy: string) => {
		const kind = type === "dataset" ? "ri.foundry.main.dataset" : "ri.compass.main.folder";
		const rid = `${kind}.${name}-${suffix}`;
		const time = new Date().toISOString();
		resources.push({ rid, name: `${name}-${suffix}`, type: type as Resource["type"], parent, createdBy, createdAt: time, updatedAt: time });
		added.push(rid);
		return rid;
	};
	const project = (name: string, user: CurrentUser) => {
		const rid = resource("compass-project", name, "ri.compass.main.folder.0", user.id);
		state.roleGrants[rid] = [{ role: "compass:manage", principal: { type: "USER", id: user.id } }];
		return rid;
	};
	const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const request = new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		});
		const response = await userContext.run(user, () => dispatch(request, url, url.pathname));
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		const text = await response.text();
		return { status: response.status, data: text ? JSON.parse(text) : null };
	};
	const cleanup = () => {
		for (const rid of added) {
			delete state.roleGrants[rid];
			const index = resources.findIndex((item) => item.rid === rid);
			if (index >= 0) resources.splice(index, 1);
		}
	};
	return { suffix, owner, other, admin, project, resource, call, cleanup };
};
