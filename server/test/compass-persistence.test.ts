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
			FOSSANTIR_ADMIN_USERNAME: "persistence",
			FOSSANTIR_ADMIN_PASSWORD: "persistence password",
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
				await login(origin, "persistence", "persistence password")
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

const call = async (path: string, body?: unknown) => {
	const response = await fetch(`${origin}/compass/api${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	expect(response.status).toBeLessThan(300);
	return response.json();
};

afterAll(stop);

test("compass tree survives a server restart", async () => {
	await start();
	const home = "ri.compass.main.folder.home";
	const project = "ri.compass.main.folder.proj-demo";
	const suffix = crypto.randomUUID().slice(0, 8);
	const first = await call("/folders", {
		parentId: home,
		name: `keep-${suffix}`,
	});
	const second = await call("/folders", {
		parentId: home,
		name: `trash-${suffix}`,
	});
	await call(`/resources/${first.rid}/name`, { name: `renamed-${suffix}` });
	await call(`/folders/${project}/children`, { children: [first.rid] });
	await call("/batch/trash/add", [second.rid]);
	await stop();
	await start();
	const moved = await call(`/resources/${first.rid}`);
	expect(moved.name).toBe(`renamed-${suffix}`);
	expect(moved.path).toBe(`/Home/Demo Project/renamed-${suffix}`);
	const trashed = await call(`/resources/${second.rid}`);
	expect(trashed.directlyTrashed).toBe(true);
}, 180000);
