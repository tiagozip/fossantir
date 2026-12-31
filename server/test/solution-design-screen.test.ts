import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { login, startServer } from "./auth-server";

const database = "fossantir_r11_solution_design_test";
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

test("seeded comment nodes carry quill-normalized html", async () => {
	const response = await fetch(
		`${server.origin}/solution-design/api/diagram/ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000001`,
		{ headers: { cookie } },
	);
	expect(response.status).toBe(200);
	const { diagram } = await response.json();
	const comments = diagram.diagramMetadata.nodes.filter(
		(node: { nodeType: { type: string } }) => node.nodeType.type === "commentNodeType",
	);
	expect(comments.length).toBeGreaterThan(0);
	for (const node of comments) expect(node.nodeType.commentNodeType.description).toMatch(/^<p>.*<\/p>$/);
});

test("rebuilt shell chunks are served for the solution design runtime", async () => {
	const chunks = {
		"91423": "184f94129eaa458e9cddb7fd258deb1a3aa4fd288aaa55fdd1b1a3415a4206ba",
		"92582": "dfe8bc2e451ed4978b33287e23947b0f2596ef3695d86cda1359add7ff71daa0",
		"96855": "1dfe7be9f15b283a8b631a4e666dcdb408c483f8ce3fa93fcb60bbb77e93c6d4",
	};
	for (const [chunk, hash] of Object.entries(chunks)) {
		const response = await fetch(`${server.origin}/assets/content-addressable-storage/frontend/${hash}.js`, {
			headers: { cookie },
		});
		expect(response.status).toBe(200);
		const body = await response.text();
		expect(body).toContain(`self.foundrySolutionDesignAppJsonpFunction`);
		expect(body).toContain(`[["${chunk}"]`);
	}
});
