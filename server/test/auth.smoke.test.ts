import { test, expect } from "bun:test";
import { resources } from "../lib/store";
import type { Ctx, Service } from "../router";
import gatekeeper from "../services/gatekeeper";
import granularPermissions from "../services/row-level-policy-service-api";
import markings from "../services/markings";
import multipass from "../services/multipass";
import people from "../services/people";
import resourcePolicyManager from "../services/resource-policy-manager";

const dataset = resources.find((resource) => resource.type === "dataset");
if (!dataset) throw new Error("auth smoke tests require a seed dataset");
const rid = encodeURIComponent(dataset.rid);
const errorKeys = ["errorCode", "errorName", "errorInstanceId", "parameters"];

const cases: {
	service: Service;
	path: string;
	method: string;
	status: number;
	keys: string[];
}[] = [
	{
		service: multipass,
		path: "/multipass/api/users/current",
		method: "GET",
		status: 200,
		keys: [
			"id",
			"username",
			"attributes",
			"organization",
			"realm",
			"email",
			"displayName",
		],
	},
	{
		service: multipass,
		path: "/multipass/api/sessions/selection",
		method: "GET",
		status: 200,
		keys: ["unscopedAccessAllowed", "scopedSessionDefinitions"],
	},
	{
		service: multipass,
		path: "/multipass/api/organizations/current",
		method: "GET",
		status: 200,
		keys: ["rid", "displayName", "name"],
	},
	{
		service: markings,
		path: "/multipass/api/authz/markings/usable",
		method: "GET",
		status: 200,
		keys: ["categories", "markingsUserCanUse", "userMarkings"],
	},
	{
		service: markings,
		path: "/multipass/api/authz/markings/categories",
		method: "GET",
		status: 200,
		keys: ["categories", "nextPageToken"],
	},
	{
		service: people,
		path: "/people/api/profile/current",
		method: "GET",
		status: 200,
		keys: [
			"id",
			"username",
			"realm",
			"givenName",
			"familyName",
			"displayName",
			"email",
			"type",
			"organization",
			"imageUrl",
		],
	},
	{
		service: people,
		path: "/people/api/profile/search-profiles",
		method: "POST",
		status: 200,
		keys: ["values", "nextPageStart"],
	},
	{
		service: people,
		path: "/people/api/profile/auth-smoke-missing-user",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: gatekeeper,
		path: "/multipass/api/authz/batch/operations",
		method: "POST",
		status: 200,
		keys: ["resourceToOperationsMap"],
	},
	{
		service: gatekeeper,
		path: `/multipass/api/authz/access/detailed/${rid}`,
		method: "GET",
		status: 200,
		keys: ["compass:view", "compass:edit", "compass:manage"],
	},
	{
		service: granularPermissions,
		path: `/row-level-policy-service/api/resources/${rid}/role-grants`,
		method: "GET",
		status: 200,
		keys: ["rid", "roleGrants"],
	},
	{
		service: granularPermissions,
		path: `/row-level-policy-service/api/datasets/${rid}`,
		method: "GET",
		status: 200,
		keys: [
			"aclGroup",
			"columnToPolicyMap",
			"defaultColumnPolicy",
			"nonRestrictedColumns",
			"showPolicyColumn",
		],
	},
	{
		service: granularPermissions,
		path: "/row-level-policy-service/api/datasets/auth-smoke-missing-dataset",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: resourcePolicyManager,
		path: `/resource-policy-manager/api/resource-queues/with-permissions/${rid}`,
		method: "GET",
		status: 200,
		keys: ["resourceQueue", "permissions", "roleGrants"],
	},
	{
		service: resourcePolicyManager,
		path: `/resource-policy-manager/api/resource-queues/${rid}`,
		method: "GET",
		status: 200,
		keys: [
			"rid",
			"displayName",
			"resourceRid",
			"scope",
			"createdBy",
			"createdAt",
			"updatedAt",
		],
	},
	{
		service: resourcePolicyManager,
		path: "/resource-policy-manager/api/resource-queues/auth-smoke-missing-resource",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
];

for (const { service, path, method, status, keys } of cases) {
	test(`${service.name} ${method} ${path}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const response = await service.handle(ctx);
		expect(response).toBeInstanceOf(Response);
		if (!response) throw new Error(`${service.name} did not handle ${path}`);
		expect(response.status).toBe(status);
		const data = await response.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(Array.isArray(data)).toBe(false);
		for (const key of keys) {
			expect(Object.hasOwn(data, key)).toBe(true);
		}
	});
}
