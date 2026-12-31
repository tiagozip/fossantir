import { expect, test } from "bun:test";
import thirdPartyApps from "./third-party-applications";

const makeCtx = (method: string, path: string, body?: any) => {
	const url = new URL(`http://localhost${path}`);
	return {
		req: new Request(url, {
			method,
			body: body ? JSON.stringify(body) : undefined,
		}),
		url,
		path,
		method,
		body: async () => body,
	};
};

test("third-party-applications", async () => {
	const listResp = await thirdPartyApps.handle(
		makeCtx("GET", "/third-party-application-service/api/applications"),
	);
	expect(await listResp!.json()).toEqual({
		values: [],
		data: [],
		nextPageToken: null,
	});

	const createResp = await thirdPartyApps.handle(
		makeCtx("POST", "/third-party-application-service/api/applications", {
			name: "test-app",
		}),
	);
	const app = await createResp!.json();
	expect(app.name).toBe("test-app");
	expect(app.rid).toStartWith("ri.third-party-applications");

	const listResp2 = await thirdPartyApps.handle(
		makeCtx("GET", "/third-party-application-service/api/applications"),
	);
	expect((await listResp2!.json()).values).toHaveLength(1);

	const clientResp = await thirdPartyApps.handle(
		makeCtx(
			"POST",
			`/third-party-application-service/api/applications/${app.rid}/clients`,
			{ name: "test-client" },
		),
	);
	const client = await clientResp!.json();
	expect(client.applicationRid).toBe(app.rid);
	expect(client.clientId).toBeDefined();

	const listClients = await thirdPartyApps.handle(
		makeCtx(
			"GET",
			`/third-party-application-service/api/applications/${app.rid}/clients`,
		),
	);
	expect((await listClients!.json()).values).toHaveLength(1);

	const updateClient = await thirdPartyApps.handle(
		makeCtx("PUT", `/third-party-application-service/api/clients/${client.rid}`, {
			name: "updated-client",
		}),
	);
	expect((await updateClient!.json()).name).toBe("updated-client");
});
