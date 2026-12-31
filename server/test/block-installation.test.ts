import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service, { registerBlockSetVersion } from "../services/marketplace-install";
import { resources } from "../lib/store";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("block installation v2 queries and immutability settings persist", async () => {
	const projectRid = resources.find((item) => item.type === "compass-project" || item.type === "compass-folder")?.rid ?? "ri.compass.main.folder.home";
	const locations = await call("GET", "/block-installation/install-location");
	expect(locations.installLocations.some((item: { compass: { compassFolderRid: string } }) => item.compass.compassFolderRid === projectRid)).toBe(true);
	const productId = `block-v2-${crypto.randomUUID()}`;
	registerBlockSetVersion(productId, { versionId: "1.0.0", inputs: {}, blocks: [{ id: "folder-a", spec: { kind: "folder", name: "installed-v2" } }] });
	const installed = await call("POST", "/block-set-installation/engine/install", { productId, versionId: "1.0.0", projectRid });
	expect(installed.ok).toBe(true);
	const rid = installed.installationRid as string;
	const list = await call("GET", `/block-installation/v2/block-set-installations?blockSetId=${productId}`);
	expect(list.blockSetInstallations.map((item: { rid: string }) => item.rid)).toEqual([rid]);
	expect((await call("GET", "/block-installation/v2/block-set-installations?blockSetId=missing-product")).blockSetInstallations).toEqual([]);
	const one = await call("GET", `/block-installation/v2/block-set-installations/${rid}`);
	expect(one.blockSetId).toBe(productId);
	expect(one.blockSetVersionId).toBe("1.0.0");
	const blockId = one.blockInstanceInstallationRids["folder-a"] as string;
	const blocks = await call("POST", `/block-installation/v2/block-set-installations/${rid}/block-installations/batch-get`, { blockInstallationRids: [blockId] });
	expect(blocks.blockInstallations[blockId].status).toBe("installed");
	expect(Object.keys(blocks.blockInstallations)).toEqual([blockId]);
	expect((await call("POST", `/block-installation/v2/block-set-installations/${rid}/block-installations/batch-get`, { blockInstallationRids: [] })).blockInstallations).toEqual({});
	expect((await call("GET", `/block-installation/v2/block-set-installations/${rid}/capabilities`)).canEditInstallation.type).toBe("allowed");
	await call("POST", `/block-installation/v2/block-set-installations/${rid}/set-immutability`, { immutability: "IMMUTABLE", rolesMap: {} });
	const url = new URL(`http://localhost/marketplace/api/block-installation/v2/block-set-installations/${rid}/set-immutability`);
	const invalid = await service.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ immutability: "SOMETIMES" }) });
	expect(invalid?.status).toBe(400);
	const persisted = await kvGet<Record<string, { immutability: string }>>("fossantir", "marketplace-installation-immutability");
	expect(persisted?.[rid].immutability).toBe("IMMUTABLE");
	expect((await call("GET", `/block-installation/v2/block-set-installations/${rid}`)).immutability).toBe("IMMUTABLE");
	expect((await call("GET", `/block-installation/v2/block-set-installations/${rid}/capabilities`)).canEditInstallation.type).toBe("denied");
	expect((await call("GET", `/block-installation/v2/block-set-installations/${installed.jobRid}/job-capabilities`)).canUninstall.type).toBe("denied");
	await call("POST", "/block-installation/v2/project-immutability", { projectRid, immutability: "IMMUTABLE", rolesMap: {} });
	expect((await call("GET", `/block-installation/v2/projects/${projectRid}/mutability-capabilities`)).mutability).toBe("IMMUTABLE");
});
