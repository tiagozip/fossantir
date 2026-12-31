import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { grants } from "../services/multipass-oauth2";
import { person, sendAs } from "./_as-user";

beforeAll(loadServices);

test("consent entries show the client display name and drop deleted clients", async () => {
	const user = person("consenter");
	const { clientId } = (await sendAs(user, "POST", "/multipass/api/clients/personal", { displayName: "My notebook", clientType: "PUBLIC", grantTypes: ["AUTHORIZATION_CODE"], redirectUris: ["http://localhost/callback"] })).data;
	grants.set(`${user.id}:${clientId}`, ["api:read-data"]);
	const consents = async () => (await sendAs(user, "GET", "/multipass/api/consent")).data;
	expect((await consents())[0].client.displayName).toBe("My notebook");
	expect((await sendAs(person("other"), "GET", "/multipass/api/consent")).data).toEqual([]);
	expect((await sendAs(person("other"), "DELETE", `/multipass/api/clients/${clientId}`)).status).toBe(403);
	expect((await sendAs(user, "DELETE", `/multipass/api/clients/${clientId}`)).status).toBe(204);
	expect(await consents()).toEqual([]);
});
