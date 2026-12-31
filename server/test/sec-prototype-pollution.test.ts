import { afterEach, expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import compass from "../services/compass";
import fusion, { fusionSocket } from "../services/fusion";
import gateway from "../services/graphql-gateway";
import { writebackDatasets } from "../services/objects-writeback";
import type { Service } from "../router";

const attacker: CurrentUser = {
	id: "5b1f3c9e-0d2a-4c7e-9a41-2f6b8d0e7a13",
	username: "mallory",
	displayName: "Mallory",
	email: "mallory@example.com",
	isAdmin: false,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
};

const proto = Object.prototype as Record<string, unknown>;
const marker = "pollutedByMallory";

afterEach(() => {
	delete proto[attacker.id];
	delete proto[marker];
});

const call = (service: Service, method: string, path: string, payload: unknown) =>
	userContext.run(attacker, async () => {
		const url = new URL(`http://localhost${path}`);
		return service.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		});
	});

const polluted = (key: string) => Object.hasOwn(proto, key) || ({} as Record<string, unknown>)[key] !== undefined;

test("walkthrough metric update cannot pollute Object.prototype via walkthroughRid", async () => {
	expect(polluted(attacker.id)).toBe(false);
	const response = await call(gateway, "POST", "/graphql-gateway/api/bulk", {
		operations: {
			op: `mutation M($request: AipAssistWalkthroughMetricUpdate!) {
				updateAipAssistWalkthroughMetric(request: $request) { _id }
			}`,
		},
		requests: [
			{
				hash: "op",
				variables: {
					request: {
						walkthroughRid: "__proto__",
						status: { inProgress: { currentStepId: "x" } },
						hasAcknowledgedMetricsCompliance: true,
					},
				},
			},
		],
	});
	expect(response).toBeDefined();
	expect(polluted(attacker.id)).toBe(false);
});

test("writeback build cannot pollute Object.prototype via the dataset rid", async () => {
	expect(polluted(marker)).toBe(false);
	await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/datasets/__proto__/build", {
		ontologyBranchRid: marker,
	}).catch(() => undefined);
	expect(polluted(marker)).toBe(false);
});

test("compass branches-by-name cannot pollute Object.prototype via the rid", async () => {
	expect(polluted(marker)).toBe(false);
	await call(compass, "POST", "/compass/api/resources/batch/branches-by-name/v2", {
		ridAndBranchNames: [{ rid: "__proto__", branchName: marker }],
	}).catch(() => undefined);
	expect(polluted(marker)).toBe(false);
});

test("fusion getResult cannot pollute Object.prototype through row keys", async () => {
	const created = await call(fusion, "POST", "/fusion/api/documents/create/v3", { name: "Pollution probe" });
	const rid = await created?.json();
	expect(typeof rid).toBe("string");
	expect(polluted(marker)).toBe(false);
	const sent: string[] = [];
	const socket = { data: { fusionRid: rid }, send: (message: string) => sent.push(message) };
	await userContext.run(attacker, () =>
		fusionSocket.message(
			socket as never,
			`{"type":"getResult","getResult":{"rows":["r"],"cols":["c"],"viewportVersions":[{"versions":{"sheet1":{"__proto__":{"${marker}":1}}}}],"otherVersions":[]}}`,
		),
	);
	expect(polluted(marker)).toBe(false);
});
