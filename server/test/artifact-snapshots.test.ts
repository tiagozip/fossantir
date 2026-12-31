import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = (path: string, body?: object) => {
	const url = new URL(`http://localhost/quiver/api${path}`);
	return dispatch(new Request(url, { method: body ? "POST" : "GET", body: body && JSON.stringify(body) }), url, url.pathname).then(response => {
		if (!response) throw new Error(`Unhandled ${path}`);
		return response;
	});
};

test("a Quiver snapshot preserves its serialized card until expiration", async () => {
	const sourceAnalysisRid = `ri.quiver.main.analysis.${crypto.randomUUID()}`;
	const value = { type: "cardValue", cardValue: { serializedMap: { chart: "sales" } } };
	const created = await call("/artifacts/v1/snapshots", { sourceAnalysisRid, value, timeToLive: "ONE_HOUR" });
	expect(created?.status).toBe(200);
	const { artifactSnapshotRid } = await created.json();
	const path = `/artifacts/v1/snapshots/snapshot/${artifactSnapshotRid}`;
	const loaded = await call(path);
	expect(loaded?.status).toBe(200);
	expect(await loaded?.json()).toEqual({ artifactSnapshotRid, sourceAnalysisRid, value });
	const otherValue = { type: "manualEntryData", manualEntryData: { rows: [["other", 2]] } };
	const other = await call("/artifacts/v1/snapshots", { sourceAnalysisRid, value: otherValue });
	expect(other?.status).toBe(200);
	const otherRid = (await other.json()).artifactSnapshotRid;
	expect(otherRid).not.toBe(artifactSnapshotRid);
	expect(await (await call(`/artifacts/v1/snapshots/snapshot/${otherRid}`))?.json()).toEqual({ artifactSnapshotRid: otherRid, sourceAnalysisRid, value: otherValue });
	const row = await kvGet<{ expiresAt: number; sourceAnalysisRid: string; securityRid: string; value: object }>("quiver-artifact-snapshots", artifactSnapshotRid);
	expect(row).toMatchObject({ sourceAnalysisRid, securityRid: sourceAnalysisRid, value });
	expect(await kvGet("quiver-artifact-snapshots", otherRid)).toEqual({ sourceAnalysisRid, securityRid: sourceAnalysisRid, value: otherValue, expiresAt: null });
	expect(row?.expiresAt).toBeGreaterThan(Date.now());
	expect(row?.expiresAt).toBeLessThanOrEqual(Date.now() + 3600000);
	const securityRid = `ri.quiver.main.analysis.${crypto.randomUUID()}`;
	const beforeDay = Date.now();
	const daily = await call("/artifacts/v1/snapshots", { sourceAnalysisRid, securityRid, value, timeToLive: "ONE_DAY" });
	expect(daily.status).toBe(200);
	const dailyRid = (await daily.json()).artifactSnapshotRid;
	const dailySnapshot = await kvGet<{ expiresAt: number; securityRid: string }>("quiver-artifact-snapshots", dailyRid);
	expect(dailySnapshot?.securityRid).toBe(securityRid);
	expect(dailySnapshot?.expiresAt).toBeGreaterThanOrEqual(beforeDay + 86400000);
	expect(dailySnapshot?.expiresAt).toBeLessThanOrEqual(Date.now() + 86400000);
	expect(await (await call(`/artifacts/v1/snapshots/snapshot/${dailyRid}`)).json()).toEqual({ artifactSnapshotRid: dailyRid, sourceAnalysisRid, value });
	await kvSet("quiver-artifact-snapshots", artifactSnapshotRid, { ...row, expiresAt: 0 });
	expect((await call(path))?.status).toBe(404);
	expect((await call(`/artifacts/v1/snapshots/snapshot/${otherRid}`))?.status).toBe(200);
	expect((await call("/artifacts/v1/snapshots", { sourceAnalysisRid, value, timeToLive: "INVALID" }))?.status).toBe(400);
	for (const invalid of [{ sourceAnalysisRid: " " }, { securityRid: "" }, { value: { type: "" } }, { value: { type: "cardValue" } }, { value: { type: "cardValue", cardValue: null } }]) {
		expect((await call("/artifacts/v1/snapshots", { sourceAnalysisRid, value, ...invalid })).status).toBe(400);
	}
	const missing = await call(`/artifacts/v1/snapshots/snapshot/ri.quiver.main.artifact-snapshot.${crypto.randomUUID()}`);
	expect(missing.status).toBe(404);
	expect(await missing.json()).toMatchObject({ errorName: "Quiver:ArtifactSnapshotNotFound" });
});
