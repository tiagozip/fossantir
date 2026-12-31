import { afterAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { freePort } from "./free-port";

const port = freePort();
const origin = `http://localhost:${port}`;
const headers = { "content-type": "application/json", cookie: "" };
const server = Bun.spawn(["bun", "run", "server/index.ts"], {
	cwd: `${import.meta.dir}/../..`,
	env: {
		...process.env,
		PORT: port,
		FOSSANTIR_FETCH_HOST: "",
		FOSSANTIR_SOURCES: "0",
		FOSSANTIR_ADMIN_USERNAME: "vertexmove",
		FOSSANTIR_ADMIN_PASSWORD: "vertexmove password",
	},
	stdout: "ignore",
	stderr: "pipe",
});

afterAll(async () => {
	server.kill();
	await server.exited;
});

const call = async (path: string, body?: unknown) => {
	const response = await fetch(`${origin}${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? undefined : response.json();
};

test("vertex graphs move and trash through compass", async () => {
	for (let attempt = 0; attempt < 600 && !headers.cookie; attempt++) {
		try {
			await fetch(`${origin}/login/methods`);
			headers.cookie = (
				await login(origin, "vertexmove", "vertexmove password")
			).cookie;
		} catch {
			await Bun.sleep(100);
		}
	}
	const suffix = crypto.randomUUID().slice(0, 8);
	const folder = await call("/compass/api/folders", {
		parentId: "ri.compass.main.folder.proj-demo",
		name: `target-${suffix}`,
	});
	const created = await call("/opus-server/api/graph/v2/graph", {
		name: `graph-${suffix}`,
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		graphState: { notes: { notes: {}, componentRootIdToNotes: {} } },
		subGraphs: {
			root: { subGraphType: "GRAPH", displayName: "Root", components: {} },
		},
	});
	const rid = created.graphRid;
	await call(`/compass/api/folders/${folder.rid}/children`, {
		children: [rid],
	});
	const moved = await call(`/compass/api/resources/${rid}`);
	expect(moved.path).toBe(
		`/Home/Demo Project/target-${suffix}/graph-${suffix}`,
	);
	await call("/compass/api/batch/trash/add", [rid]);
	const trashed = await call(`/compass/api/resources/${rid}`);
	expect(trashed.directlyTrashed).toBe(true);
	await call("/compass/api/batch/trash/restore", [rid]);
	const restored = await call(`/compass/api/resources/${rid}`);
	expect(restored.directlyTrashed).toBe(false);
	const loaded = await call(`/opus-server/api/graph/v2/graph/${rid}`);
	expect(loaded.graph.metadata.graphRid).toBe(rid);
}, 180000);
