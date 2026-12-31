import { expect, test } from "bun:test";
import discovery, { connectivityPolicyDiscovery } from "../services/discovered-network-policy";
import policies from "../services/network-policy";

const call = async (service: typeof discovery, method: string, path: string, value?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ url, path, method, req: new Request(url, { method }), body: async () => value });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("discovery lists only active approved policies for the enrollment", async () => {
	const enrollmentRid = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const path = `/ai-fde/api/network-policies/discovered/${enrollmentRid}`;
	const created = await call(policies, "POST", "/ai-fde/api/network-policies", { enrollmentRid, description: "local test policy" });
	const pending = await call(policies, "POST", "/ai-fde/api/network-policies/requests", { enrollmentRid });
	try {
		expect(await call(discovery, "GET", path)).toEqual([created]);
		expect(await call(connectivityPolicyDiscovery, "GET", `/connectivity-config/api/network-policies/discovered/${enrollmentRid}`)).toEqual([created]);
		expect(await call(discovery, "GET", "/ai-fde/api/network-policies/discovered/unknown")).toEqual([]);
		await call(policies, "POST", `/ai-fde/api/network-policies/${created.rid}/disapprove`);
		expect(await call(discovery, "GET", path)).toEqual([]);
	} finally {
		for (const { rid } of [created, pending]) await call(policies, "DELETE", `/ai-fde/api/network-policies/${rid}`);
	}
});
