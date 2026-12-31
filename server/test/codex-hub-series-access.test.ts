import { afterAll, beforeAll, expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { pg } from "../db";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("series");
const { owner, other, call, suffix } = fixture;
const seriesId = `secret-${suffix}`;
const organizations = [createOrganization(`mine-${suffix}`), createOrganization(`theirs-${suffix}`)];
const instant = (epochSeconds: number) => ({ epochSeconds, offsetNanos: 0 });
const pointSet = {
	identifier: { id: "point-set", namespace: "com.palantir.codex.core.v2" },
	children: [],
	parameterizedConfig: { type: "numeric", numeric: { points: [{ timestamp: instant(1), value: 4711 }] } },
};
const catalogued = { identifier: { id: "time-series", namespace: "com.palantir.codex.core" }, children: [], parameterizedConfig: { seriesId } };
const stored = { identifier: { id: "read-series", namespace: "fossantir" }, children: [], parameterizedConfig: { seriesId } };
const summary = (child: unknown) => ({
	identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
	children: [child],
	parameterizedConfig: { startTimestamp: instant(0), endTimestamp: instant(10), windowSize: { seconds: 10, subsecondNanos: 0 } },
});
const parameter = { identifier: { id: "parameter", namespace: "com.palantir.codex.parameterization" }, children: [], parameterizedConfig: { name: "input" } };
const bases = ["/codex-hub/api/v1/computation", "/opus-server/api/proxy/codex-hub/v1/computation"];
const compute = (user: typeof owner, route: string, payload: unknown, base = bases[0]) => call(user, "POST", `${base}/${route}`, payload);

beforeAll(async () => {
	setOrganizationMembers(organizations[0].rid, [owner.id]);
	setOrganizationMembers(organizations[1].rid, [other.id]);
	await loadServices();
	expect((await call(owner, "POST", "/quiver/api/series/v1/derived", { name: "secret", seriesIdentifier: seriesId, node: pointSet })).status).toBe(200);
	await pg`insert into ts_points (series_id, t, num) values (${seriesId}, 1000, 4711)`;
});

afterAll(async () => {
	await pg`delete from ts_points where series_id = ${seriesId}`;
	for (const { rid } of organizations) deleteOrganization(rid);
	fixture.cleanup();
});

test("series of another organization cannot be resolved or computed", async () => {
	expect((await compute(owner, "resolve/series", { seriesId })).data.result.points[0].value).toBe(4711);
	expect((await compute(other, "resolve/series", { seriesId })).status).toBe(404);
	for (const node of [catalogued, stored])
		for (const base of bases)
			for (const [route, payload] of [
				["blob", summary(node)],
				["output", { node: summary(node) }],
				["deferrable-blob", summary(node)],
				["deferrable-blob-v2", { node: summary(node) }],
				["batch/blob", [summary(node)]],
				["batch/nested/blob", { initial: { nodes: { a: summary(node) } } }],
				["batch/parameterized/blob", { initial: { parameterizedNode: summary(parameter), parameterValues: { parameterSubstitutions: { a: { input: node } } } } }],
			] as const) {
				const allowed = await compute(owner, route, payload, base);
				expect(allowed.status).toBe(200);
				expect(JSON.stringify(allowed.data)).toContain("4711");
				expect(JSON.stringify((await compute(other, route, payload, base)).data)).not.toContain("4711");
			}
});

test("series of another organization cannot be streamed", async () => {
	for (const node of [catalogued, stored])
		for (const base of bases)
			for (const route of ["stream", "formatted-stream"]) {
				const url = new URL(`http://localhost${base}/${route}`);
				const stream = (user: typeof owner) =>
					userContext.run(user, () =>
						dispatch(
							new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ node }) }),
							url,
							url.pathname,
						),
					);
				const allowed = await stream(owner);
				expect(allowed?.status).toBe(200);
				expect(tableFromIPC(await allowed?.arrayBuffer()).getChild("value")?.toArray()).toEqual(new Float64Array([4711]));
				const hidden = await stream(other);
				const values = hidden?.status === 200 ? [...(tableFromIPC(await hidden.arrayBuffer()).getChild("value") ?? [])] : [];
				expect(values).toEqual([]);
			}
});
