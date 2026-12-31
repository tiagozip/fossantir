import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commitToBranch } from "../lib/code-repo";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { runCodeTransform } from "../lib/transform-runner";
import { execute } from "../query/executor";
import { scan } from "../query/plan";

setDefaultTimeout(60000);
const hasPython = Bun.spawnSync(["python3", "--version"]).exitCode === 0;
const hasSandbox = process.platform === "linux" && Bun.which("bwrap") !== null;
const suffix = crypto.randomUUID().slice(0, 8);
const stamp = "2026-01-01T00:00:00.000Z";
const secretDir = mkdtempSync(join(process.cwd(), ".sandbox-canary-"));
const secretFile = join(secretDir, "secret.txt");
writeFileSync(secretFile, "tenant-secret-value");
process.env.FOSSANTIR_SANDBOX_CANARY = "env-secret-value";

afterAll(() => {
	rmSync(secretDir, { recursive: true, force: true });
	delete process.env.FOSSANTIR_SANDBOX_CANARY;
});

const dataset = (rid: string, csv?: string, fields: { name: string; type: string; nullable: boolean }[] = []) => {
	resources.push({ rid, name: rid.split(".").pop() as string, type: "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${rid}`, datasetRid: rid, parentBranchId: null, createdAt: stamp });
	schemas.push({ datasetRid: rid, branchId: "master", fields });
	if (!csv) return;
	const txn = `ri.foundry-catalog.main.transaction.${rid}`;
	transactions.push({ rid: txn, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	files.push({ path: "data.csv", datasetRid: rid, transactionRid: txn, sizeBytes: csv.length, content: csv });
};

const rowsOf = async (rid: string) => {
	const result = await execute(scan(rid), { maxRows: 0 });
	return result.rows.map((row) => Object.fromEntries(result.columns.map((c, i) => [c.name, (row as unknown[])[i]])));
};

const repo = `ri.stemma.main.repository.tsb-${suffix}`;
resources.push({ rid: repo, name: "tsb", type: "code-repository", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });

const leaker = (out: string, body: string) => `import os
import socket
from transforms.api import transform_df, Output


@transform_df(Output("${out}"))
def compute():
${body}
`;

const files_ = (name: string, source: string) => commitToBranch(repo, "master", name, new Map([[`transforms-python/src/app/${name}.py`, source]]));

test.skipIf(!hasPython || !hasSandbox)("repository python cannot read host files or the server environment", async () => {
	const out = `ri.foundry.main.dataset.tsb-leak-${suffix}`;
	dataset(out);
	await files_(
		"leak",
		leaker(
			out,
			`    try:
        host = open("${secretFile}").read()
    except OSError:
        host = "denied"
    try:
        env = os.environ.get("FOSSANTIR_PG", "") + os.environ.get("FOSSANTIR_SANDBOX_CANARY", "")
        env = env or "denied"
    except OSError:
        env = "denied"
    try:
        entries = ",".join(sorted(os.listdir("${secretDir}"))) or "denied"
    except OSError:
        entries = "denied"
    return [{"host": host, "env": env, "listing": entries}]`,
		),
	);
	await runCodeTransform(repo, "master", out);
	const [row] = await rowsOf(out);
	expect(row.host).toBe("denied");
	expect(row.env).toBe("denied");
	expect(row.listing).toBe("denied");
});

test.skipIf(!hasPython || !hasSandbox)("repository python cannot open network sockets", async () => {
	const out = `ri.foundry.main.dataset.tsb-net-${suffix}`;
	dataset(out);
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("hit") });
	try {
		await files_(
			"net",
			leaker(
				out,
				`    try:
        s = socket.create_connection(("127.0.0.1", ${server.port}), timeout=2)
        s.close()
        reached = "connected"
    except OSError:
        reached = "denied"
    return [{"reached": reached}]`,
			),
		);
		await runCodeTransform(repo, "master", out);
		const [row] = await rowsOf(out);
		expect(row.reached).toBe("denied");
	} finally {
		server.stop(true);
	}
});

test.skipIf(!hasPython)("a sandboxed transform still reads inputs and commits output", async () => {
	const input = `ri.foundry.main.dataset.tsb-in-${suffix}`;
	const out = `ri.foundry.main.dataset.tsb-out-${suffix}`;
	dataset(input, "n\n1\n2\n3\n", [{ name: "n", type: "INTEGER", nullable: false }]);
	dataset(out);
	await files_(
		"double",
		`from transforms.api import transform_df, Input, Output


@transform_df(Output("${out}"), src=Input("${input}"))
def compute(src):
    return src.withColumn("twice", src.n * 2)
`,
	);
	const result = await runCodeTransform(repo, "master", out);
	expect(result.columns).toEqual(["n", "twice"]);
	expect((await rowsOf(out)).map((r) => Number(r.twice))).toEqual([2, 4, 6]);
});
