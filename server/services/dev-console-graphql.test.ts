import { expect, test } from "bun:test";
import gateway from "./graphql-gateway";
import thirdPartyApplications from "./third-party-applications";

const run = async (
	name: string,
	variables: Record<string, unknown>,
	hash?: string,
) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({
			requests: [{ name, variables, ...(hash ? { hash } : {}) }],
		}),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

test("create application button query grants third-party application permissions", async () => {
	const data = await run("CreateApplicationButtonQuery", {});
	const permissions = data.me.organization.permissions;
	expect(permissions.canCreateThirdPartyApplications).toBe(true);
	expect(permissions.canCreateClients).toBe(true);
	expect(permissions.canCreateThirdPartyApplicationClient).toBe(true);
	expect(permissions.canAllowClientCredentials).toBe(true);
});

test("developer console search and recents queries return pages and created applications", async () => {
	const branch = { type: "default", default: {} };
	const hash =
		"b7f613a5be1e25a4d22da751570029161c65173e4edab2a9ff128b46941269b5";
	const search = await run("SearchQuery", { branch }, hash);
	expect(Array.isArray(search.searchThirdPartyApplications.values)).toBe(true);
	expect(
		search.searchThirdPartyApplications.values.length,
	).toBeGreaterThanOrEqual(3);
	const first = search.searchThirdPartyApplications.values[0];
	expect(first.latestVersionV3?.created?.time).toBeDefined();
	expect(Array.isArray(first.metadata.markings)).toBe(true);

	const createUrl = new URL(
		"http://localhost/third-party-application-service/api/applications",
	);
	const createRes = await thirdPartyApplications.handle({
		req: new Request(createUrl, { method: "POST" }),
		url: createUrl,
		path: createUrl.pathname,
		method: "POST",
		body: async () => ({
			parentFolderRid: "ri.compass.main.folder.proj-demo",
			version: {
				displayName: "Unit Test Guided App",
				description: "Created from guided wizard",
				grantTypeConfigurations: {
					authorizationCodeGrant: { redirectUris: ["https://localhost:8080/callback"] },
					clientCredentialsGrant: null,
				},
			},
		}),
	});
	const created = await createRes?.json();
	expect(created.rid).toContain("ri.third-party-applications.main.application.");

	const searchAfter = await run("SearchQuery", { branch }, hash);
	expect(
		searchAfter.searchThirdPartyApplications.values.some(
			(v: { _id: string; metadata: { name: string } }) =>
				v.metadata.name === "Unit Test Guided App",
		),
	).toBe(true);

	const recents = await run("RecentsAndFavoritesQuery", { branch }, hash);
	expect(Array.isArray(recents.recents)).toBe(true);
	expect(Array.isArray(recents.favorites)).toBe(true);
});
