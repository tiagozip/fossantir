import { expect, test } from "bun:test";
import { pg } from "../db";
import { decodeRaster } from "../lib/raster";
import { me, resources } from "../lib/store";
import type { Ctx } from "../router";
import { resolveQuery } from "../services/graphql-gateway";
import mio, { mediaItems, mediaSets } from "../services/mio";

const rid = `ri.mio.main.media-set.${crypto.randomUUID()}`;
const itemRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const bodyText = payload === undefined ? undefined : JSON.stringify(payload);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method, body: bodyText }),
		body: async () => payload ?? {},
	};
	return await mio.handle(ctx);
};

test("mio document-set endpoints return extraction payloads for document intelligence", async () => {
	const stamp = new Date(0).toISOString();
	mediaSets.set(rid, {
		mediaSetRid: rid,
		defaultBranchName: "master",
		name: "document intelligence fixture",
		mediaSchema: {
			type: "document",
			document: { format: { type: "txt", txt: {} } },
		},
		transactionPolicy: {},
		additionalAllowedInputSchemas: [],
		accessPatterns: {},
		pathPolicy: {},
		mediaStoreConfig: {},
		parentRid: "ri.compass.main.folder.home",
	});
	resources.push({
		rid,
		name: "document intelligence fixture",
		type: "media-set",
		parent: "ri.compass.main.folder.home",
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	mediaItems.set(
		rid,
		new Map([
			[
				itemRid,
				{
					mediaItemRid: itemRid,
					path: "demo.txt",
					mimeType: "text/plain",
					createdAt: new Date(0).toISOString(),
					createdBy: "test",
					bytes: new TextEncoder().encode("Quarterly revenue increased\fOperating costs fell").buffer,
				},
			],
		]),
	);
	try {
		const query = `query($rid: RID!) {
			resourceMetadata(rid: $rid) {
				resource { __typename ... on MediaSet { schema { __typename } } }
			}
		}`;
		const data = resolveQuery(query, { rid }) as {
			resourceMetadata: {
				resource: { __typename: string; schema: { __typename: string } };
			};
		};
		expect(data.resourceMetadata.resource.__typename).toBe("MediaSet");
		expect(data.resourceMetadata.resource.schema.__typename).toBe(
			"MediaSetSchema_Document",
		);

		const preview = await call(`/mio/api/document-set/${rid}/items/${itemRid}/preview`);
		expect(preview?.status).toBe(200);
		expect(await preview?.text()).toBe("Quarterly revenue increased\fOperating costs fell");
		const thumbnail = await call(`/mio/api/document-set/${rid}/items/${itemRid}/thumbnail`);
		expect(thumbnail?.status).toBe(200);
		expect(decodeRaster(new Uint8Array(await thumbnail!.arrayBuffer()))).toMatchObject({ width: 192, height: 248 });
		const batch = await call(`/mio/api/document-set/${rid}/items/${itemRid}/ocr-on-pages/0/to/2`, "PUT");
		expect(batch?.status).toBe(204);
		const [cached] = await pg`select value from kv where namespace = 'mio-document-extractions' and key like ${`${rid}/${itemRid}/%`}`;
		expect(cached.value.pages[1].text).toBe("Operating costs fell");
		const extracted = await call(`/mio/api/document-set/${rid}/items/${itemRid}/page/1/layout-aware-extract`, "PUT");
		expect(extracted?.status).toBe(200);
		if (!extracted) throw new Error("missing layout extraction");
		expect((await extracted.json()).pages[0][0]).toMatchObject({ page: 1, text: { text: "Operating costs fell" } });
		const multiText = await call(`/mio/api/document-set/${rid}/items/${itemRid}/v2/text`, "PUT", { pageRange: { startPageInclusive: 0, endPageExclusive: 2 } });
		expect(multiText?.status).toBe(200);
		if (!multiText) throw new Error("missing multi-page text");
		expect((await multiText.json()).pages).toEqual([{ page: 0, text: { type: "text", text: "Quarterly revenue increased" } }, { page: 1, text: { type: "text", text: "Operating costs fell" } }]);

		expect((await call(`/mio/api/document-set/${rid}/items/${itemRid}/ocr-on-pages/2/to/2`, "PUT"))?.status).toBe(400);
		expect((await call(`/mio/api/document-set/${rid}/items/${itemRid}/v2/text`, "PUT", { pageRange: { startPageInclusive: -1, endPageExclusive: 2 } }))?.status).toBe(400);
		expect((await call(`/mio/api/document-set/${rid}/items/${itemRid}/page/2/text`))?.status).toBe(404);
		const item = mediaItems.get(rid)?.get(itemRid);
		if (!item) throw new Error("missing fixture item");
		item.bytes = new TextEncoder().encode("Revised quarterly revenue increased").buffer;
		expect(await (await call(`/mio/api/document-set/${rid}/items/${itemRid}/page/0/text`))?.text()).toBe("Revised quarterly revenue increased");
		item.bytes = new TextEncoder().encode("Quarterly revenue increased\fOperating costs fell").buffer;

		const text = await call(
			`/mio/api/document-set/${rid}/items/${itemRid}/page/0/text`,
		);
		expect(text?.status).toBe(200);
		expect(await text?.text()).toContain("Quarterly revenue increased");

		const ocr = await call(
			`/mio/api/document-set/${rid}/items/${itemRid}/page/0/ocr`,
			"PUT",
			{ outputFormat: { text: {}, type: "text" } },
		);
		expect(ocr?.status).toBe(200);
		expect(await ocr?.text()).toContain("Quarterly revenue increased");

		const layout = await call(
			`/mio/api/document-set/${rid}/items/${itemRid}/v2/layout`,
			"PUT",
			{ pageRange: { startPageInclusive: 0, endPageExclusive: 1 } },
		);
		expect(layout?.status).toBe(200);
		const layoutJson = await layout?.json();
		expect(layoutJson.pages[0][0].text.text).toContain(
			"Quarterly revenue increased",
		);

		const transform = await call(
			`/mio/api/media-set/${rid}/items/${itemRid}/transformV2`,
			"POST",
			{
				transformations: [
					{
						transformation: {
							documentToText: {
								operation: {
									extractVlmText: {
										pageRange: { startPageInclusive: 0, endPageExclusive: 1 },
									},
								},
							},
						},
					},
				],
			},
		);
		expect(transform?.status).toBe(200);
		const transformJson = await transform?.json();
		expect(transformJson.pages.type).toBe("textPages");
		expect(transformJson.pages.textPages[0].vlmEnhancedText).toContain(
			"Quarterly revenue increased",
		);
	} finally {
		mediaItems.delete(rid);
		mediaSets.delete(rid);
		resources.splice(
			resources.findIndex((resource) => resource.rid === rid),
			1,
		);
	}
});
