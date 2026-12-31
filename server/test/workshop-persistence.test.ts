import { afterAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { freePort } from "./free-port";

const port = freePort();
const origin = `http://localhost:${port}`;
const headers = {
	"content-type": "application/json",
	cookie: "",
};
let server: ReturnType<typeof Bun.spawn> | undefined;

const start = async () => {
	server = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: port,
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
			FOSSANTIR_ADMIN_USERNAME: "workshop-persistence",
			FOSSANTIR_ADMIN_PASSWORD: "workshop workshop-persistence password",
		},
		stdout: "ignore",
		stderr: "pipe",
	});
	for (let attempt = 0; attempt < 600; attempt++) {
		if (server.exitCode !== null)
			throw new Error(
				await new Response(server.stderr as ReadableStream).text(),
			);
		try {
			await fetch(`${origin}/login/methods`);
			headers.cookie = (
				await login(
					origin,
					"workshop-persistence",
					"workshop workshop-persistence password",
				)
			).cookie;
			return;
		} catch {
			await Bun.sleep(100);
		}
	}
	throw new Error("server did not start");
};

const stop = async () => {
	server?.kill();
	await server?.exited;
};

const call = async (path: string, method: string, body?: unknown) => {
	const response = await fetch(`${origin}/carbon-server/api${path}`, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	expect(response.status).toBeLessThan(300);
	return response.json();
};

afterAll(stop);

test("workshop modules, versions, drafts and publish state survive a server restart", async () => {
	await start();
	const created = await call("/modules/v2", "POST", {
		defaultName: "Persisted module",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
	});
	const { module } = created;
	const saved = await call(`/modules/v4/${module.rid}`, "PUT", {
		definition: module.definition,
		metadata: {
			...module.metadata,
			title: { type: "static", static: "Persisted saved" },
		},
		expectedVersion: module.metadata.version,
	});
	expect(saved.success.moduleVersion).toBe("0.0.2");
	await call(`/modules/${module.rid}/versions/0.0.1/publish`, "POST", {});
	await call(`/module-draft/${module.rid}/update`, "PUT", {
		definition: module.definition,
		metadata: module.metadata,
	});
	await stop();
	await start();
	const latest = await call(
		`/modules/v2/${module.rid}/versions-latest`,
		"POST",
		{},
	);
	expect(latest.module.metadata.version).toBe("0.0.2");
	expect(latest.module.metadata.title.static).toBe("Persisted saved");
	expect(latest.module.publishedVersion).toBe("0.0.1");
	const published = await call(
		`/modules/v2/${module.rid}/versions-published`,
		"POST",
		{},
	);
	expect(published.module.metadata.version).toBe("0.0.1");
	const history = await call(`/modules/v2/${module.rid}/metadata`, "POST", {});
	expect(history.results.map((r: { version: string }) => r.version)).toEqual([
		"0.0.2",
		"0.0.1",
	]);
	const draft = await call(`/module-draft/${module.rid}`, "POST", {});
	expect(draft.moduleDraft.savedBy).toBeTruthy();
	const next = await call(`/modules/v4/${module.rid}`, "PUT", {
		definition: module.definition,
		metadata: latest.module.metadata,
		expectedVersion: "0.0.2",
	});
	expect(next.success.moduleVersion).toBe("0.0.3");
	const cleared = await call(`/module-draft/${module.rid}`, "POST", {});
	expect(cleared.moduleDraft).toBeUndefined();
}, 240000);

test("branch versions, branch descriptions and reverts survive a server restart", async () => {
	const { module } = await call("/modules/v2", "POST", {
		defaultName: "Branched module",
		parentFolderRid: "ri.compass.main.folder.proj-demo",
	});
	const branch = { type: "rid", rid: `ri.branch..branch.${crypto.randomUUID()}` };
	const titled = (title: string) => ({ ...module.metadata, title: { type: "static", static: title } });
	const save = (title: string, extra = {}) =>
		call(`/modules/v2/${module.rid}`, "PUT", { definition: module.definition, metadata: titled(title), ...extra });
	await save("Main edit");
	expect((await save("Branch edit", { branch })).success.moduleVersion).toBe("0.0.3");
	await call(`/modules/${module.rid}/version-description/0.0.2`, "PUT", { branch, description: { body: "on the branch" } });
	const reverted = await call(`/modules/v2/revert/${module.rid}`, "POST", { version: "0.0.1" });
	expect(reverted.module.metadata.version).toBe("0.0.3");
	await stop();
	await start();
	const latest = async (body: unknown) => (await call(`/modules/v2/${module.rid}/versions-latest`, "POST", body)).module;
	expect((await latest({ branch })).metadata.title.static).toBe("Branch edit");
	const main = await latest({});
	expect(main.metadata.version).toBe("0.0.3");
	expect(main.metadata.title.static).toBe("Branched module");
	const history = async (body: unknown) =>
		(await call(`/modules/v2/${module.rid}/metadata`, "POST", body)).results.map(
			(r: { versionDescription: { body: string } }) => r.versionDescription.body,
		);
	expect(await history({ branch })).toEqual(["", "on the branch", ""]);
	expect(await history({})).toEqual(["", "", ""]);
	await call(`/modules/delete-object-view-managed-module/${module.rid}`, "POST", {});
	await stop();
	await start();
	const gone = await fetch(`${origin}/carbon-server/api/modules/v2/${module.rid}/versions-latest`, { method: "POST", headers, body: "{}" });
	expect(gone.status).toBe(404);
}, 240000);
