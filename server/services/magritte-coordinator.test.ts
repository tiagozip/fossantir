import { expect, test } from "bun:test";
import { kvGet } from "../db";
import magritte from "./magritte-coordinator";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	return magritte.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
};

test("data ingestion shell endpoints return empty collection shapes", async () => {
	const sourceTypes = await call("/source-store/sources/types");
	const types = (await sourceTypes?.json()) as Record<string, unknown>;
	expect(types.directory).toEqual({
		name: "Directory based source",
		description: "",
		capabilities: [],
		syncs: {},
		exports: {},
	});
	for (const type of Object.values(types) as { capabilities: unknown }[]) {
		expect(Array.isArray(type.capabilities)).toBe(true);
		expect(type).toMatchObject({ syncs: {}, exports: {} });
	}

	const extractsBySource = await call("/extract-store/extracts/source");
	expect(await extractsBySource?.json()).toEqual({});

	const preload = await call("/external-stack/front-end-preload-info");
	expect(await preload?.json()).toEqual({ externalStacks: expect.any(Array), stacks: expect.any(Array), canCreateExternalStacks: true, enabledAsSource: true, enabledAsDestination: true });
});

test("named credentials are persisted and removed from storage", async () => {
	const parentRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const response = await call("/named-credentials", "POST", {
		name: "warehouse",
		parentRid,
		credential: { secrets: { password: "x" } },
	});
	const credentialId = await response?.json();
	const info = await call(`/named-credentials/${credentialId}/info`, "GET");
	expect((await info?.json())?.secretNames).toEqual(["password"]);

	const stored = await kvGet<{ credentialId: string }[]>(
		"magritte-coordinator",
		"credentials",
	);
	expect(stored?.some((c) => c.credentialId === credentialId)).toBe(
		true,
	);

	await call(`/named-credentials/${credentialId}`, "DELETE");
	const after = await kvGet<{ credentialId: string }[]>(
		"magritte-coordinator",
		"credentials",
	);
	expect(after?.some((c) => c.credentialId === credentialId)).toBe(
		false,
	);
});
