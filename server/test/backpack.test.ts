import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import backpack, { storedColorSchemes } from "../services/backpack";

const storedColorScheme = async () => (await storedColorSchemes()).crossApp;

await migrate();

const other: CurrentUser = { ...fallbackUser, id: "5ce4e992-0240-4e4b-acf6-5f7be32decca", username: "other" };

const call = async (path: string, method: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/backpack-rest/api${path}`);
	const response = await backpack.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

const put = (value: unknown) =>
	call("/user-preferences/overrides", "PUT", {
		crossApp: [{ preferenceId: "ca-dark-mode-id", value }],
		app: {},
	});

const evaluate = () =>
	call("/user-preferences/evaluate", "POST", {
		appId: "control-panel-app",
		preferenceIds: ["control-panel-dark-mode-id"],
	});

test("theme preference persists per user and resolves through the app preference", async () => {
	expect(await storedColorScheme()).toBeUndefined();
	expect((await evaluate()).values).toEqual({});

	await put({ type: "string", string: "dark" });
	expect(await storedColorScheme()).toBe("dark");
	expect((await evaluate()).values["control-panel-dark-mode-id"]).toEqual({ type: "string", string: "dark" });
	expect((await call("/user-preferences/overrides/cross-app", "POST")).overrides).toEqual([
		{ preferenceId: "ca-dark-mode-id", value: { type: "string", string: "dark" } },
	]);

	await userContext.run(other, async () => {
		expect(await storedColorScheme()).toBeUndefined();
		expect((await evaluate()).values).toEqual({});
	});

	await put({ type: "string", string: "sepia" });
	expect(await storedColorScheme()).toBe("dark");

	await put({ type: "string", string: "light" });
	expect(await storedColorScheme()).toBe("light");

	await put(null);
	expect(await storedColorScheme()).toBeUndefined();
});

test("app level overrides are stored and filtered by app", async () => {
	await call("/user-preferences/overrides", "PUT", {
		crossApp: [],
		app: { "control-panel-app": [{ preferenceId: "control-panel-dark-mode-id", value: { type: "string", string: "system" } }] },
	});
	const { overrides } = await call("/user-preferences/overrides/apps", "POST", {
		filters: [{ appId: "control-panel-app" }, { appId: "other-app" }],
	});
	expect(overrides["control-panel-app"]).toEqual([
		{ preferenceId: "control-panel-dark-mode-id", value: { type: "string", string: "system" } },
	]);
	expect(overrides["other-app"]).toEqual([]);
	expect((await evaluate()).values["control-panel-dark-mode-id"]).toEqual({ type: "string", string: "system" });
});

test("an organization administrator cannot write preferences for a user in another organization", async () => {
	const administrator: CurrentUser = { ...fallbackUser, id: `backpack-${crypto.randomUUID()}`, isAdmin: false, roles: ["organization-administrator"] };
	const colleague = `backpack-${crypto.randomUUID()}`;
	const outsider = `backpack-${crypto.randomUUID()}`;
	const mine = createOrganization(`Backpack ${crypto.randomUUID()}`);
	const theirs = createOrganization(`Backpack ${crypto.randomUUID()}`);
	setOrganizationMembers(mine.rid, [administrator.id, colleague]);
	setOrganizationMembers(theirs.rid, [outsider]);
	const write = (userId: string) =>
		userContext.run(administrator, () =>
			call("/user-preferences/overrides/on-behalf-of", "PUT", { userId, overrides: { crossApp: [{ preferenceId: "ca-hour-format-id", value: { type: "string", string: "24-hour" } }] } }),
		);
	const read = (id: string) => userContext.run({ ...other, id }, () => call("/user-preferences/overrides/cross-app", "POST"));
	try {
		expect(await write(colleague)).toEqual({});
		expect((await read(colleague)).overrides).toHaveLength(1);
		expect((await write(outsider)).errorCode).toBe("PERMISSION_DENIED");
		expect((await read(outsider)).overrides).toEqual([]);
		const evaluated = await userContext.run(administrator, () => call("/user-preferences/test-evaluate", "POST", { subject: { type: "userId", userId: outsider }, preferences: [] }));
		expect(evaluated.errorCode).toBe("PERMISSION_DENIED");
	} finally {
		deleteOrganization(mine.rid);
		deleteOrganization(theirs.rid);
	}
});
