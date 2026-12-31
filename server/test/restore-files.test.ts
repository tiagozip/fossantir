import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "./free-port";
import { capToken } from "../../scripts/cap-token.cjs";

const port = freePort();
const origin = `http://localhost:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "fossantir-restore-"));
const airports = join(
	dataDir,
	"datasets/ri.foundry.main.dataset.airports/master/ri.foundry-catalog.main.transaction.airports-1/data.csv",
);
let server: ReturnType<typeof Bun.spawn> | undefined;

const start = async () => {
	server = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: port,
			FOSSANTIR_DATA_DIR: dataDir,
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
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

afterAll(async () => {
	await stop();
	rmSync(dataDir, { recursive: true, force: true });
});

test("boot rewrites seeded dataset files that are missing on disk", async () => {
	await start();
	await stop();
	const original = readFileSync(airports, "utf8");
	rmSync(airports);
	expect(existsSync(airports)).toBe(false);
	await start();
	expect(existsSync(airports)).toBe(true);
	expect(readFileSync(airports, "utf8")).toBe(original);
}, 180000);

test("a second data directory materializes non-seed dataset files from postgres", async () => {
	await stop();
	await start();
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			username: "root",
			password: "root password 1",
		}),
	});
	const loginRes = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			capToken: await capToken(origin),
			username: "root",
			password: "root password 1",
		}),
	});
	const cookie =
		loginRes.headers
			.getSetCookie()
			.find((c) => c.startsWith("FOSSANTIR_SESSION="))
			?.split(";")[0] ?? "";
	const customRid = "ri.foundry.main.dataset.airports";
	const txnRid = "ri.foundry-catalog.main.transaction.airports-1";
	const putRes = await fetch(
		`${origin}/foundry-data-proxy/api/dataproxy/datasets/${customRid}/transactions/${txnRid}/putFile?logicalPath=extra.csv`,
		{
			method: "POST",
			headers: { "content-type": "text/csv", cookie },
			body: "id,label\n1,alpha\n2,beta\n",
		},
	);
	expect(putRes.status).toBe(204);
	await Bun.sleep(1200);
	await stop();

	const secondDir = mkdtempSync(join(tmpdir(), "fossantir-restore-second-"));
	try {
		server = Bun.spawn(["bun", "run", "server/index.ts"], {
			cwd: `${import.meta.dir}/../..`,
			env: {
				...process.env,
				PORT: port,
				FOSSANTIR_DATA_DIR: secondDir,
				FOSSANTIR_FETCH_HOST: "",
				FOSSANTIR_SOURCES: "0",
			},
			stdout: "ignore",
			stderr: "pipe",
		});
		for (let attempt = 0; attempt < 600; attempt++) {
			try {
				await fetch(`${origin}/login/methods`);
				break;
			} catch {
				await Bun.sleep(100);
			}
		}
		const customPath = join(
			secondDir,
			`datasets/${customRid}/master/${txnRid}/extra.csv`,
		);
		expect(existsSync(customPath)).toBe(true);
		expect(readFileSync(customPath, "utf8")).toBe(
			"id,label\n1,alpha\n2,beta\n",
		);
	} finally {
		await stop();
		rmSync(secondDir, { recursive: true, force: true });
	}
}, 180000);

test("a handler crash returns a conjure json error", async () => {
	await stop();
	await start();
	const response = await fetch(`${origin}/%E0%A4%A`);
	expect(response.status).toBe(500);
	expect(response.headers.get("content-type")).toContain("application/json");
	const body = await response.json();
	expect(body.errorCode).toBe("INTERNAL");
	expect(body.errorName).toBeString();
	expect(body.errorInstanceId).toBeString();
	expect(body.parameters).toBeObject();
}, 180000);
