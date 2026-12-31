import { expect, test } from "bun:test";
import { bellasoService } from "../services/bellaso";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const response = await bellasoService.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input });
	return { status: response.status, data: await response.json() };
};

test("getCipherLicense reads a created license by rid", async () => {
	const channel = await call("POST", "/cipher-registry/createCipherChannelWithKeys", {
		projectRid: "ri.compass.main.folder.datasets",
		cipherChannelName: `channel-${crypto.randomUUID()}`,
		cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION",
		cipherChannelType: "SHA_256_V1",
		encryptionKey: { type: "sha256KeyV1", sha256KeyV1: { pepperSecret: "a-long-enough-pepper" } },
	});
	expect(channel.status).toBe(200);
	const channelRid = channel.data.cipherChannel.cipherChannelRid;
	const permit = { type: "rateLimitedRequestPermit", rateLimitedRequestPermit: { requestType: "ENCRYPT", rateLimit: 17, rateLimitResetPeriod: null, allowedToBypassCheckpoint: false } };
	const created = await call("POST", "/license-registry/createCipherLicense", { cipherLicenseName: `license-${crypto.randomUUID()}`, cipherChannelRid: channelRid, permits: [permit], licenseEditorsCanMoveBtwnProjects: false });
	expect(created.status).toBe(200);
	const licenseRid = created.data;
	const fetched = await call("GET", `/license-registry/getCipherLicense?cipherLicenseRid=${licenseRid}`);
	expect(fetched.status).toBe(200);
	expect(fetched.data).toMatchObject({ cipherLicenseRid: licenseRid, cipherChannelRid: channelRid, permits: [permit] });
	const missing = await call("GET", `/license-registry/getCipherLicense?cipherLicenseRid=ri.bellaso.main.cipher-license.${crypto.randomUUID()}`);
	expect(missing.status).toBe(404);
});
