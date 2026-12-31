import { expect, test } from "bun:test";
import { pg } from "../db";
import type { Ctx } from "../router";
import flinkProfiles from "../services/flink-profiles";

await pg`delete from kv where namespace like 'flink-cluster-manager:%'`;

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/flink-cluster-manager/api${path}`);
	const response = await flinkProfiles.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const json = async (method: string, path: string, payload: unknown = {}) =>
	(await call(method, path, payload)).json();

test("profiles persist through postgres kv and support project lookups", async () => {
	const projectRid = "ri.compass.main.folder.proj-demo";
	const created = await json("POST", "/profiles", {
		name: "tiny streaming",
		projectRid,
		config: { taskSlots: 1, parallelism: 2 },
	});
	expect(created.rid).toStartWith("ri.flink-cluster-manager.main.profile.");
	expect(created.createdBy).toBeTruthy();
	expect(created.createdAt).toBeTruthy();

	const row = await pg`
		select value from kv
		where namespace = 'flink-cluster-manager:profiles' and key = ${created.rid}
	`;
	expect(row[0].value.name).toBe("tiny streaming");

	expect(
		await json("GET", `/profiles/${encodeURIComponent(created.rid)}`),
	).toEqual(created);
	expect(
		Object.values(await json("GET", "/profiles/all"))
			.flat()
			.map((profile) => (profile as { rid: string }).rid),
	).toContain(created.rid);
	const imported = await json("PUT", "/profiles/import", {
		projectRid,
		profileName: "tiny streaming",
	});
	expect(imported.importedProjectRids).toContain(projectRid);
	expect((await call("PUT", "/profiles/import", { projectRid, profileName: "missing" })).status).toBe(404);
	expect(
		(
			await json(
				"GET",
				`/profiles-for-project/${encodeURIComponent(projectRid)}`,
			)
		).values.map((profile: { rid: string }) => profile.rid),
	).toContain(created.rid);

	const updated = await json("POST", `/profiles/${created.rid}/config`, {
		parallelism: 4,
	});
	expect(updated.config).toEqual({ taskSlots: 1, parallelism: 4 });

	const versions = await json("POST", `/profile/${created.rid}/versions`);
	expect(versions.values.length).toBeGreaterThanOrEqual(2);
	expect(versions.values[0].profile.rid).toBe(created.rid);

	expect((await call("DELETE", `/profiles/${created.rid}`)).status).toBe(204);
	expect((await call("GET", `/profiles/${created.rid}`)).status).toBe(404);
});

test("enrollment profiles have a persisted default profile", async () => {
	const enrollmentRid = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const created = await json(
		"POST",
		`/enrollment-profiles/${encodeURIComponent(enrollmentRid)}`,
		{ name: "enrollment default" },
	);
	expect(created.enrollmentRid).toBe(enrollmentRid);

	expect(
		(
			await json(
				"GET",
				`/enrollment-profiles/${encodeURIComponent(enrollmentRid)}`,
			)
		).values.map((profile: { rid: string }) => profile.rid),
	).toEqual([created.rid]);

	expect(
		(
			await json(
				"PUT",
				`/enrollment-profiles/${encodeURIComponent(enrollmentRid)}/default-new-profile`,
				{ rid: created.rid },
			)
		).rid,
	).toBe(created.rid);
	expect(
		(
			await json(
				"GET",
				`/enrollment-profiles/${encodeURIComponent(enrollmentRid)}/default-new-profile`,
			)
		).rid,
	).toBe(created.rid);
});

test("invalid bodies and missing projects use conjure-style errors", async () => {
	expect((await call("POST", "/profiles", [])).status).toBe(400);
	const missing = await call("POST", "/profiles", {
		name: "bad project",
		projectRid: "ri.compass.main.folder.missing",
	});
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe(
		"FlinkProfiles:ProjectNotFound",
	);
});

test("local capability routes do not claim a running flink cluster", async () => {
	expect(await json("GET", "/required-backing-repos")).toEqual({
		values: [],
		nextPageToken: null,
	});
	expect(await json("GET", "/artifacts-backed-profiles-enabled")).toBe(false);
	expect(
		await json(
			"GET",
			"/access/ri.control-panel.main.enrollment.default/enrollment-profile-manager",
		),
	).toBe(true);
});
