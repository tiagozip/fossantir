import { expect, test } from "bun:test";
import { pg } from "../db";
import { decodeRaster, encodePng } from "../lib/raster";
import { call } from "./mio-binary-fixture";

const json = async (path: string, method = "GET", payload?: unknown) => {
	const response = await call(path, method, payload);
	expect(response.status).toBe(200);
	return response.json();
};

const create = async (staging = false) => {
	const result = await json("/media-set", "POST", {
		name: `verified-media-${crypto.randomUUID()}`,
		parentRid: "ri.compass.main.folder.root",
		mediaSchema: { type: "imagery", imagery: {} },
		staging,
	});
	return result.mediaSetRid as string;
};

const stored = async (namespace: string, key: string) => {
	const rows = await pg`select value from kv where namespace = ${namespace} and key = ${key}`;
	expect(rows).toHaveLength(1);
	return rows[0].value;
};

const png = encodePng(Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255]), 2, 1);
const ids = (page: { values: { mediaItemRid: string }[] }) => page.values.map((item) => item.mediaItemRid);

test("media set metadata, branch heads, provenance and retention survive writes", async () => {
	const rid = await create();
	const stagingRid = await create(true);
	expect(await json(`/media-set/${rid}/is-staging`)).toBe(false);
	expect(await json(`/media-set/${stagingRid}/is-staging`)).toBe(true);
	const metadata = await json(`/media-set/${rid}/metadata`);
	expect(metadata.mediaSetRid).toBe(rid);
	expect(metadata.name).toBe((await stored("mio", rid)).name);
	const initial = await json(`/media-set/${rid}/pinned-view?viewPointer=master`);
	expect(initial.mediaSetRid).toBe(rid);
	const viewRid = initial.viewRid;
	const dependencies = [{ resourceRid: stagingRid }];
	expect((await call(`/media-set/${rid}/${viewRid}/addProvenanceDependencies`, "PUT", dependencies)).status).toBe(204);
	expect((await json(`/media-set/${rid}/pinned-view?viewPointer=${viewRid}`)).provenanceDependencies).toEqual(dependencies);
	expect((await stored("mio", rid)).views.find((view: { viewRid: string }) => view.viewRid === viewRid).provenanceDependencies).toEqual(dependencies);

	const branch = await json(`/media-set/${rid}/branches`, "POST", { branchName: "review", viewRid });
	expect(branch).toMatchObject({ branchName: "review", mediaSetRid: rid, viewRid });
	const branchRid = branch.branchRid;
	expect(await json(`/media-set/${rid}/branches/${branchRid}`)).toEqual(branch);
	expect((await call(`/media-set/${rid}/branches`, "POST", { branchName: "review" })).status).toBe(409);
	const tx = await json(`/media-set/${rid}/transactions`, "POST");
	expect((await call(`/media-set/${rid}/transactions/${tx.transactionId}/commit`, "POST")).status).toBe(204);
	const head = await json(`/media-set/${rid}/pinned-view?viewPointer=master`);
	expect(head.viewRid).not.toBe(viewRid);
	const destinationViewRid = head.viewRid;
	const moved = await json(`/media-set/${rid}/move-branch/review/${destinationViewRid}`, "PUT");
	expect(moved.viewRid).toBe(destinationViewRid);
	expect((await json(`/media-set/${rid}/branches/${branchRid}`)).viewRid).toBe(destinationViewRid);
	expect((await stored("mio", rid)).branches.review.viewRid).toBe(destinationViewRid);
	expect((await call(`/media-set/${rid}/branches/review`, "DELETE")).status).toBe(204);
	expect((await call(`/media-set/${rid}/branches/${branchRid}`)).status).toBe(404);
	expect((await stored("mio", rid)).branches.review).toBeUndefined();

	expect(await json(`/media-set/${rid}/enable-retention`, "POST", { retentionPeriodDays: 12 })).toMatchObject({ enabled: true, retentionPeriodDays: 12 });
	expect((await json(`/media-set/${rid}/metadata`)).retention).toMatchObject({ enabled: true, retentionPeriodDays: 12 });
	expect((await stored("mio", rid)).retention.retentionPeriodDays).toBe(12);
});

test("media uploads, registration, paging and prior-version deletion use persisted bytes", async () => {
	const rid = await create();
	const upload = await json(`/media-set/${rid}/initiate-media-item-upload?mediaItemPath=folder%2Fa.png`, "POST");
	expect(await stored("mio-uploads", upload.uploadToken)).toMatchObject({ rid, path: "folder/a.png", itemRid: upload.mediaItemRid });
	const commitToken = upload.uploadToken;
	const committed = await json(`/media-set/${rid}/commit/${commitToken}`, "PUT", png);
	expect(committed.mediaItemRid).toBe(upload.mediaItemRid);
	expect(Buffer.from((await stored("mio-items", `${rid}/${committed.mediaItemRid}`)).data, "base64")).toEqual(Buffer.from(png));

	const atomic = await json(`/media-set/${rid}/items/atomic?mediaItemPath=folder%2Fb.png`, "PUT", png);
	const atomicRid = atomic.mediaItemRid;
	expect(await json(`/media-set/${rid}/items-by-path/folder%2Fb.png/rid`)).toBe(atomicRid);
	expect(Buffer.from((await stored("mio-items", `${rid}/${atomicRid}`)).data, "base64")).toEqual(Buffer.from(png));
	const temporary = await json("/media-set/upload-temporary-media-item?mediaItemPath=temp.png", "PUT", png);
	const registered = await json(`/media-set/${rid}/register-media-item`, "POST", { physicalItemName: temporary.mediaItemRid, mediaItemPath: "other/c.png" });
	expect(registered.mediaItemRid).not.toBe(temporary.mediaItemRid);
	expect(await json(`/media-set/${rid}/items-by-path/other%2Fc.png/rid`)).toBe(registered.mediaItemRid);
	expect(Buffer.from((await stored("mio-items", `${rid}/${registered.mediaItemRid}`)).data, "base64")).toEqual(Buffer.from(png));
	const first = await json(`/media-set/${rid}/paging`, "POST", { pageSize: 1 });
	expect(ids(first)).toEqual([committed.mediaItemRid]);
	expect(first.nextPageToken).toBe("1");
	const rest = await json(`/media-set/${rid}/paging`, "POST", { pageSize: 2, pageToken: first.nextPageToken });
	expect(ids(rest)).toEqual([atomicRid, registered.mediaItemRid]);
	expect(rest.nextPageToken).toBeNull();
	expect(ids(await json(`/media-set/${rid}/pagingWithPartialPathQuery`, "POST", { partialPath: "folder/" }))).toEqual([committed.mediaItemRid, atomicRid]);
	expect(ids(await json(`/media-set/${rid}/pagingWithPartialPathQuery`, "POST", { partialPath: "absent/" }))).toEqual([]);
	expect(ids(await json(`/media-set/${rid}/list-items/all`))).toEqual([committed.mediaItemRid, atomicRid, registered.mediaItemRid]);
	expect(ids(await json(`/media-set/${rid}/list-items-within-path-descending/folder%2F`))).toEqual([atomicRid, committed.mediaItemRid]);
	expect(ids(await json(`/media-set/${rid}/listing-snapshot?inclusiveStart=folder%2Fb&exclusiveEnd=other%2F`))).toEqual([atomicRid]);
	const reference = await json(`/media-set/${rid}/reference/${atomicRid}`);
	expect(reference.reference.mediaSetViewItem.mediaSetViewItem).toMatchObject({ mediaSetRid: rid, mediaItemRid: atomicRid });
	const replacement = await json(`/media-set/${rid}/items/atomic?mediaItemPath=folder%2Fb.png`, "PUT", png);
	expect(await json(`/media-set/${rid}/delete-prior-media-items-at-path`, "DELETE", { mediaItemPath: "folder/b.png" })).toEqual({ mediaItemRids: [atomicRid] });
	expect(await json(`/media-set/${rid}/items-by-path/folder%2Fb.png/rid`)).toBe(replacement.mediaItemRid);
	expect((await call(`/media-set/${rid}/items/${atomicRid}/metadata`)).status).toBe(404);
	expect(await pg`select key from kv where namespace = 'mio-items' and key = ${`${rid}/${atomicRid}`}`).toHaveLength(0);
	expect(ids(await json(`/media-set/${rid}/paging`, "POST", {}))).toEqual([committed.mediaItemRid, replacement.mediaItemRid, registered.mediaItemRid]);
});

test("media access patterns, hints and signed transformation results use source pixels", async () => {
	const rid = await create();
	const item = await json(`/media-set/${rid}/items/atomic?mediaItemPath=source.png`, "PUT", png);
	const mediaItemRid = item.mediaItemRid;
	const transformation = { type: "image", image: { operations: [{ type: "crop", crop: { xOffset: 1, yOffset: 0, width: 1, height: 1 } }] } };
	const expected = encodePng(Uint8Array.from([0, 255, 0, 255]), 1, 1);
	const pattern = { accessPatternName: "green", transformation };
	expect(await json(`/media-set/${rid}/register-access-pattern`, "POST", pattern)).toMatchObject({ name: "green", accessPattern: pattern });
	expect((await stored("mio", rid)).accessPatterns.green).toEqual(pattern);
	const hinted = await json(`/media-set/${rid}/items/${mediaItemRid}/access-patterns-hint/green`, "POST");
	expect(hinted).toMatchObject({ accessPatternName: "green", mediaItemRid, mediaMetadata: { imagery: { dimensions: { width: 2, height: 1 } } } });
	expect((await call(`/media-set/${rid}/remove-access-pattern`, "POST", "green")).status).toBe(204);
	expect((await stored("mio", rid)).accessPatterns.green).toBeUndefined();
	expect((await call(`/media-set/${rid}/items/${mediaItemRid}/access-patterns-hint/green`, "POST")).status).toBe(404);

	const success = { type: "successful", successful: { outputMimeType: "image/png", sizeBytes: expected.byteLength } };
	expect(await json(`/media-set/${rid}/items/${mediaItemRid}/transformation-hint`, "POST", { transformation })).toEqual(success);
	expect(await json(`/media-set/${rid}/items/${mediaItemRid}/transformation-hint-v2`, "POST", { transformation })).toEqual(success);
	expect(await json(`/media-set/${rid}/items/${mediaItemRid}/tracked-transform`, "POST", { transformation })).toEqual(success);
	const signed = await json(`/media-set/${rid}/items/${mediaItemRid}/signed-url/transformation-result`, "POST", { transformation });
	const batch = await json(`/media-set/${rid}/items/${mediaItemRid}/signed-url/transformation-results`, "POST", [{ transformation }, { transformation: { type: "image", image: { operations: [] } } }]);
	expect(batch.results).toHaveLength(2);
	for (const [link, bytes] of [[signed, expected], [batch.results[0], expected], [batch.results[1], png]] as const) {
		const url = new URL(link.url);
		const response = await call(`${url.pathname.replace("/mio/api", "")}${url.search}`);
		expect(response.status).toBe(200);
		const actual = new Uint8Array(await response.arrayBuffer());
		expect(decodeRaster(actual)).toEqual(decodeRaster(bytes));
		const resultRid = url.pathname.split("/").at(-2) as string;
		expect(Buffer.from((await stored("mio-items", `${rid}/${resultRid}`)).data, "base64")).toEqual(Buffer.from(actual));
	}
	const writeToken = await json(`/media-set/${rid}/write-token`);
	expect(await json(`/media-set/${rid}/items/${mediaItemRid}/write-access?writeToken=${writeToken}`)).toBe(true);
	expect(await json(`/media-set/${rid}/items/${mediaItemRid}/write-access?writeToken=invalid`)).toBe(false);
});
