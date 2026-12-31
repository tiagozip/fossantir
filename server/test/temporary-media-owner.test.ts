import { beforeAll, expect, test } from "bun:test";
import { userContext } from "../lib/current-user";
import { loadServices } from "../router";
import mio from "../services/mio";
import { person, sendAs } from "./_as-user";

beforeAll(loadServices);

test("a temporary media item can only be replaced or read by its uploader", async () => {
	const owner = person("media-owner");
	const other = person("media-other");
	const upload = (user: typeof owner, content: string, rid?: string) => userContext.run(user, async () => {
		const url = new URL("http://localhost/mio/api/media-set/upload-temporary-media-item?mediaItemPath=temp.txt");
		if (rid) url.searchParams.set("mediaItemRid", rid);
		const req = new Request(url, { method: "PUT", body: content, headers: { "content-type": "text/plain" } });
		return (await mio.handle({ req, url, path: url.pathname, method: "PUT", body: async () => ({}) })) as Response;
	});
	const { mediaItemRid } = await (await upload(owner, "original")).json();
	expect((await upload(other, "replaced", mediaItemRid)).status).toBe(403);
	expect((await upload(owner, "updated", mediaItemRid)).status).toBe(200);
	const tokens = (user: typeof owner) => sendAs(user, "POST", "/mio/api/media-set/read-tokens", { mediaItems: [{ mediaSetRid: "temporary", mediaItemRid }] });
	expect((await tokens(other)).data.tokens).toEqual({});
	expect((await tokens(owner)).data.tokens.temporary[mediaItemRid]).toBeString();
});
