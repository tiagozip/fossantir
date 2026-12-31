import { expect, test } from "bun:test";
import { resources, now } from "../lib/store";
import { currentUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const data = async (method: string, path: string, value: unknown = {}) => {
	const response = await call(method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};

test("development spaces persist both connection types and enforce publishing authorization", async () => {
	const stamp = now();
	const spaceId = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const projectRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: spaceId, name: "Namespace", type: "compass-folder", parent: null, createdBy: currentUser().id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: projectRid, name: "Project", type: "compass-project", parent: spaceId, createdBy: currentUser().id, createdAt: stamp, updatedAt: stamp });
	const enrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const otherEnrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const target = { hostUri: "http://localhost:7536", spaceId, environmentId: "prod" };
	const old = `/spaces/connection/${enrollment}`;
	const modern = `/spaces/enrollments/${enrollment}/apollo-connections`;
	expect((await data("GET", `/spaces/status/namespace/${spaceId}`)).status).toBe("UNMANAGED");
	const saved = await data("PUT", old, target);
	expect(saved.environmentId).toBe("prod");
	expect((await data("POST", old, {})).connections).toHaveLength(1);
	expect((await data("POST", `/spaces/connection/${enrollment}/view`, target)).spaceId).toBe(spaceId);
	expect((await data("PUT", "/spaces/connection/all")).connections).toHaveLength(1);
	expect((await data("POST", "/spaces/connection/by-environment", { environmentId: "prod" })).enrollmentRids).toEqual([enrollment]);
	expect((await data("POST", `/spaces/connection/${enrollment}/environment-id`, { ...target, environmentId: "staging" })).environmentId).toBe("staging");
	expect((await data("POST", "/spaces/connection/by-environment", { environmentId: "prod" })).enrollmentRids).toEqual([]);
	expect((await data("GET", `/spaces/status/project/${projectRid}`)).status).toBe("CONNECTED");
	expect((await data("GET", `/spaces/status/namespace/${spaceId}`)).environmentId).toBe("staging");
	const auth = { ...target, enrollmentRid: enrollment, projectRid, marketplaceRid: "ri.marketplace.main.marketplace.local" };
	for (const path of ["/spaces/authorize-download", `/spaces/connection/${enrollment}/authorize-download`]) {
		expect((await data("POST", path, auth)).authorized).toBe(true);
		expect((await data("POST", path, { ...auth, spaceId: "missing" })).authorized).toBe(false);
	}
	for (const path of ["/spaces/authorize-project-release", "/spaces/authorize-project-release-v2"])
		expect((await data("POST", path, auth)).authorized).toBe(false);
	expect((await call("PUT", "/spaces/publish/whitelist", auth)).status).toBe(204);
	expect((await data("POST", "/spaces/publish/whitelist")).marketplaceRids).toEqual([auth.marketplaceRid]);
	for (const path of ["/spaces/authorize-project-release", "/spaces/authorize-project-release-v2"])
		expect((await data("POST", path, auth)).authorized).toBe(true);
	expect((await call("DELETE", "/spaces/publish/whitelist", auth)).status).toBe(204);
	expect((await data("POST", "/spaces/publish/whitelist")).marketplaceRids).toEqual([]);
	expect((await data("PUT", modern, { ...target, config: { downloadsEnabled: true } })).config.downloadsEnabled).toBe(true);
	const config = await data("PUT", `/spaces/enrollments/${enrollment}/apollo-connections/config`, { ...target, config: { downloadsEnabled: false, label: "local" } });
	expect(config.config.downloadsEnabled).toBe(false);
	expect((await data("POST", `/spaces/enrollments/${enrollment}/apollo-connections/list`)).connections).toEqual([config]);
	expect((await data("POST", `/spaces/enrollments/${otherEnrollment}/apollo-connections/list`)).connections).toEqual([]);
	expect(await data("POST", `/spaces/enrollments/${enrollment}/apollo-connections/view`, target)).toEqual(config);
	const disabled = { ...target, hostUri: "http://disabled.local", config: { downloadsEnabled: false } };
	await data("PUT", modern, disabled);
	expect((await data("POST", "/spaces/authorize-download", { ...disabled, enrollmentRid: enrollment })).reason).toBe("DOWNLOADS_DISABLED");
	expect((await call("DELETE", `${modern}?hostUri=${encodeURIComponent(disabled.hostUri)}&spaceId=${encodeURIComponent(spaceId)}`)).status).toBe(204);
	expect((await data("POST", "/spaces/apollo-connections/list")).connections[0].enrollmentRid).toBe(enrollment);
	const query = `?hostUri=${encodeURIComponent(target.hostUri)}&spaceId=${encodeURIComponent(spaceId)}`;
	expect((await call("DELETE", modern + query)).status).toBe(204);
	expect((await data("POST", `${modern}/list`)).connections).toEqual([]);
	expect((await call("DELETE", old, target)).status).toBe(204);
	expect((await data("POST", old)).connections).toEqual([]);
	expect((await data("GET", `/spaces/status/project/${projectRid}`)).status).toBe("UNMANAGED");
	expect((await call("POST", `${modern}/view`, target)).status).toBe(404);
	const user = { ...currentUser(), id: "nonadmin", isAdmin: false };
	const denied = await userContext.run(user, () => call("PUT", modern, target));
	expect(denied.status).toBe(403);
});
