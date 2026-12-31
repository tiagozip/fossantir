import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { org } from "../lib/store";
import artifacts, { externalArtifacts } from "../services/artifacts";

const request = async (service: typeof artifacts, method: string, suffix: string, value?: unknown, uploadToken?: string) => {
	const path = `${service === externalArtifacts ? "/ai-fde/api" : service.prefix}${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value), headers: uploadToken ? { "x-artifacts-token": uploadToken } : {} });
	const response = await service.handle({ req, url, path, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("external artifact deletion candidates come from actual repository contents", async () => {
	const created = await request(artifacts, "PUT", "/repositories", {
		name: `external-${crypto.randomUUID()}`,
		parentCompassRid: "ri.compass.main.folder.proj-demo",
	});
	expect(created.status).toBe(200);
	const { artifactsRepositoryRid: rid } = await created.json();
	const path = "noarch/example-1.0-0.tar.bz2";
	const { token } = await (await request(artifacts, "GET", `/repositories/${rid}/CONDA/token`)).json();
	expect((await request(artifacts, "PUT", `/repositories/${rid}/contents/release/conda/${path}`, "tiny", token)).status).toBe(200);
	const id = Buffer.from(`fossantir:Artifact:${rid}:conda:${path}`).toString("base64");
	const list = async () => (await request(externalArtifacts, "PUT", "/ids-to-delete", [id, "unknown"])).json();
	expect(await list()).toEqual({ artifactIds: [id], requested: [id, "unknown"] });
	expect((await request(artifacts, "DELETE", `/repositories/${rid}/contents/release/conda/${path}`, undefined, token)).status).toBe(200);
	expect((await list()).artifactIds).toEqual([]);
	expect((await request(externalArtifacts, "PUT", "/ids-to-delete", { invalid: true })).status).toBe(400);
	await request(artifacts, "DELETE", `/repositories/${rid}`);
});

test("external namespace config reflects namespace markings", async () => {
	const before = await (await request(externalArtifacts, "GET", "/experimental-namespace-config")).json();
	expect(before.rid).toMatch(/^ri\.artifacts\.main\.namespace\./);
	try {
		await kvSet("artifacts-namespace-security", org.rid, { markings: ["test-marking"], classificationString: "internal" });
		const after = await (await request(externalArtifacts, "GET", "/experimental-namespace-config")).json();
		expect(after.security.markings).toContain("test-marking");
	} finally {
		await kvSet("artifacts-namespace-security", org.rid, before.security);
	}
});
