import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { login, startServer } from "./auth-server";

const database = "fossantir_wf_recipes_shell";
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer(database, {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
	const admin = new SQL(server.pg.replace(/\/[^/]+$/, "/postgres"));
	await admin.unsafe(`drop database if exists ${database} with (force)`);
	await admin.close();
}, 30000);

const environment = async (app: string) => {
	const html = await (
		await fetch(`${server.origin}/workspace/${app}/`, { headers: { cookie } })
	).text();
	const meta = html.match(
		/name="x-workspace-page-environment-data" content="([^"]*)"/,
	);
	return JSON.parse(
		(meta?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
	);
};

test("helper shells expose recipesApi and the recipes workspace setting", async () => {
	for (const app of ["dataset", "contour-app", "notepad"]) {
		const env = await environment(app);
		expect(new URL(env.endpoints.recipesApi, server.origin).pathname).toBe(
			"/recipes/api",
		);
		expect(env.settings.recipes.maxRecipeDuration).toBe("1 year");
		expect(env.settings.recipes.featureFlags).toEqual({});
		expect(env.settings["usage-aggregator"]).toBeDefined();
	}
});
