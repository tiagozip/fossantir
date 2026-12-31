import { describe, expect, test } from "bun:test";
import { resources } from "../lib/store";
import type { Ctx } from "../router";
import svc from "./jigsaw";

describe("jigsaw", () => {
	const req = async (path: string, method = "GET", bodyPayload?: unknown) => {
		const request = new Request(`http://localhost${path}`, {
			method,
			body: bodyPayload ? JSON.stringify(bodyPayload) : undefined,
		});
		const ctx = {
			req: request,
			path,
			method,
			body: bodyPayload,
			url: new URL(request.url),
		};
		const res = await svc.handle(ctx as unknown as Ctx);
		if (res) return res.json();
		return null;
	};

	test("base endpoints", async () => {
		expect(await req("/jigsaw/api")).toEqual({
			values: [],
			nextPageToken: null,
		});
	});

	test("organization configuration cycle", async () => {
		const orgId = `ri.multipass..organization.${crypto.randomUUID()}`;
		const folder = resources.find((item) => item.type === "compass-project")?.rid;
		const repositoryName = `Homepage ${orgId}`;

		expect(
			await req(`/jigsaw/api/org-config/organizations/v2/${orgId}`),
		).toEqual({ v2SetupStatus: "NOT_ENABLED" });
		expect(
			await req(`/jigsaw/api/org-config/organizations/v2/${orgId}/repository`),
		).toEqual({});

		await req(`/jigsaw/api/org-config/organizations/v2/${orgId}`, "PUT", {
			v2SetupEnabled: true,
		});
		expect(
			await req(`/jigsaw/api/org-config/organizations/v2/${orgId}`),
		).toEqual({ v2SetupStatus: "ENABLED_THROUGH_CONTROL_PANEL" });

		await req(`/jigsaw/api/org-config/organizations/v2/${orgId}`, "PUT", {
			v2SetupEnabled: false,
		});
		expect(
			await req(`/jigsaw/api/org-config/organizations/v2/${orgId}`),
		).toEqual({ v2SetupStatus: "DISABLED" });

		await req(
			`/jigsaw/api/org-config/organizations/v2/${orgId}/repository`,
			"POST",
			{ repositoryLocation: folder, repositoryName },
		);
		const { repositoryId } = await req(
			`/jigsaw/api/org-config/organizations/v2/${orgId}/repository`,
		);
		expect(resources.find((item) => item.rid === repositoryId)).toMatchObject({
			name: repositoryName,
			parent: folder,
		});
		resources.splice(resources.findIndex((item) => item.rid === repositoryId), 1);

		expect(
			await req(`/jigsaw/api/org-config/organizations/${orgId}`, "PUT", {
				repositoryId: "ri.compass.main.folder.v1",
			}),
		).toEqual({ repositoryId: "ri.compass.main.folder.v1" });
		expect(
			await req(`/jigsaw/api/org-config/organizations/v2/${orgId}/repository`),
		).toEqual({ repositoryId: "ri.compass.main.folder.v1" });
	});

	test("unknown ri returns 404", async () => {
		const request = new Request(
			`http://localhost/jigsaw/api/some/unknown/ri.something.123`,
			{ method: "GET" },
		);
		const ctx = {
			req: request,
			path: "/jigsaw/api/some/unknown/ri.something.123",
			method: "GET",
			body: undefined,
			url: new URL(request.url),
		};
		const res = await svc.handle(ctx as unknown as Ctx);
		expect(res?.status).toBe(404);
		expect(await res?.json()).toEqual({
			errorCode: "NOT_FOUND",
			errorName: "JigsawService:ResourceNotFound",
			errorInstanceId: expect.any(String),
			parameters: {},
		});
	});

	test("other unknown endpoints fall through", async () => {
		const request = new Request(`http://localhost/jigsaw/api/something`, {
			method: "GET",
		});
		const ctx = {
			req: request,
			path: "/jigsaw/api/something",
			method: "GET",
			body: undefined,
			url: new URL(request.url),
		};
		const res = await svc.handle(ctx as unknown as Ctx);
		expect(res).toBeUndefined();
	});
});
