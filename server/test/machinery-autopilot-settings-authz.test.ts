import { expect, test } from "bun:test";
import { type fallbackUser, userContext } from "../lib/current-user";
import machinery from "../services/machinery";

const member = (name: string) => ({
	id: crypto.randomUUID(),
	username: name,
	displayName: name,
	email: "",
	isAdmin: false,
	roles: [],
});
const alice = member("autopilot-alice");
const mallory = member("autopilot-mallory");

const call = (user: typeof fallbackUser, method: string, suffix: string, value?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/machinery/api${suffix}`);
		const response = await machinery.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => value ?? {},
		} as never);
		if (!response) throw new Error(`unhandled ${suffix}`);
		return response;
	});

test("autopilot user settings stay private to each user", async () => {
	const created = await call(alice, "POST", "/autopilot/create", {
		name: `autopilot ${crypto.randomUUID().slice(0, 8)}`,
		folderRid: "ri.compass.main.folder.home",
		definition: { nodes: [] },
	});
	expect(created.status).toBe(200);
	const rid = (await created.json()).rid as string;
	const path = `/autopilot/${encodeURIComponent(rid)}/userSettings`;
	expect((await call(alice, "POST", path, { pinnedFilter: "alice-only" })).status).toBe(200);
	const foreign = await call(mallory, "GET", path);
	expect(foreign.status).toBe(200);
	expect(await foreign.text()).not.toContain("alice-only");
	expect((await call(mallory, "POST", path, { pinnedFilter: "mallory" })).status).toBe(200);
	const own = await call(alice, "GET", path);
	expect((await own.json()).pinnedFilter).toBe("alice-only");
});
