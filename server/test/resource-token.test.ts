import { beforeAll, expect, test } from "bun:test";
import { asCurrent, createUser, getToken, sha256 } from "../lib/accounts";
import { authenticate } from "../lib/auth";
import { userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (resource: string) => {
	const url = new URL(`http://localhost/multipass/api/tokens/resource/${encodeURIComponent(resource)}`);
	const response = await dispatch(new Request(url, { method: "POST" }), url, url.pathname);
	if (!response) throw new Error("unhandled");
	return response;
};

test("resource tokens are minted for governed resources and authenticate as the caller", async () => {
	const rid = `ri.compass.main.folder.token-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid, name: "token folder", type: "folder", parent: null, createdBy: "test", createdAt: now, updatedAt: now } as (typeof resources)[number]);
	const owner = await createUser({ username: `resource-token-${crypto.randomUUID()}` });
	await userContext.run(asCurrent(owner), async () => {
		const response = await call(rid);
		expect(response.status).toBe(200);
		const { token } = await response.json();
		const claim = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
		expect(claim.exp - claim.iat).toBe(300);
		expect(claim.exp * 1000).toBeGreaterThan(Date.now());
		const outside = await authenticate(new Request("http://localhost/multipass/api/whoami", { headers: { authorization: `Bearer ${token}` } }));
		expect(outside.kind).toBe("invalid");
		const write = await authenticate(new Request(`http://localhost/notepad/api/notepad/${rid}`, { method: "PUT", headers: { authorization: `Bearer ${token}` } }));
		expect(write.kind).toBe("invalid");
		const auth = await authenticate(new Request(`http://localhost/notepad/api/notepad/${rid}`, { headers: { authorization: `Bearer ${token}` } }));
		expect(auth.kind).toBe("token");
		if (auth.kind !== "token") throw new Error("token rejected");
		const saved = await getToken(auth.tokenId);
		expect(saved?.userId).toBe(owner.id);
		expect(saved?.name).toBe(`resource ${rid}`);
		expect(saved?.clientId).toBe(`resource:${rid}`);
		expect(saved?.hash).toBe(sha256(token));
		expect((await (await call(rid)).json()).token).not.toBe(token);
		expect((await call("ri.compass.main.folder.unknown-resource")).status).toBe(404);
	});
});
