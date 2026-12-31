import { expect, test } from "bun:test";
import type { Service } from "../router";
import entityResolution from "../services/fossantir-entity-resolution";
import resolution from "../services/resolution";

const call = async (service: Service, suffix: string, body: unknown) => {
	const path = service === resolution
		? suffix === "/synonyms"
			? "/ai-fde/api/resolution/synonyms"
			: "/ai-fde/api/resolution/synonyms-page"
		: service.prefix + suffix;
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => body });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const rid = (pk: string) => `ri.phonograph2-objects.main.object.flights.${encodeURIComponent(pk)}`;

test("synonyms reflect accepted transitive entity decisions and page without duplicates", async () => {
	const key = crypto.randomUUID();
	const [a, b, c, d] = ["a", "b", "c", "d"].map((suffix) => `${key}-${suffix}`);
	const query = async (suffix: string, body: unknown) => {
		const response = await call(resolution, suffix, body);
		expect(response.status).toBe(200);
		return response.json();
	};
	const propose = async (left: string, right: string) => {
		const response = await call(entityResolution, "/proposals", { left: { type: "flights", pk: left }, right: { type: "flights", pk: right } });
		expect(response.status).toBe(201);
		return (await response.json()).id;
	};
	const decide = async (id: string, decision: string) => {
		expect((await call(entityResolution, `/proposals/${id}/${decision}`, {})).status).toBe(200);
	};
	const first = await propose(a, b);
	const request = { objectIdentifiers: [rid(a)] };
	expect((await query("/synonyms", request)).resolvedIdentifiers).toEqual([{ objectIdentifier: rid(a), synonymousIdentifiers: [rid(a)] }]);
	await decide(first, "accept");
	await decide(await propose(b, c), "accept");
	await decide(await propose(c, d), "reject");
	const result = await query("/synonyms", { objectIdentifiers: [rid(a), rid(d), rid(a)] });
	expect(result.resolvedIdentifiers).toHaveLength(2);
	expect(result.resolvedIdentifiers[0].synonymousIdentifiers.sort()).toEqual([rid(a), rid(b), rid(c)].sort());
	expect(result.resolvedIdentifiers[1].synonymousIdentifiers).toEqual([rid(d)]);
	const pageRequest = { objectIdentifiers: [rid(c), rid(a), rid(d)], pageSize: 2 };
	const page = await query("/synonyms-page", pageRequest);
	expect(page.resolvedIdentifiers.map((entry: { objectIdentifier: string }) => entry.objectIdentifier)).toEqual([rid(c), rid(a)]);
	expect(page.resolvedIdentifiers[0].synonymousIdentifiers.sort()).toEqual([rid(a), rid(b), rid(c)].sort());
	expect(page.resolvedIdentifiers[1].synonymousIdentifiers.sort()).toEqual([rid(a), rid(b), rid(c)].sort());
	expect(typeof page.nextPageToken).toBe("string");
	const last = await query("/synonyms-page", { ...pageRequest, pageToken: page.nextPageToken });
	expect(last).toEqual({ resolvedIdentifiers: [{ objectIdentifier: rid(d), synonymousIdentifiers: [rid(d)] }] });
	expect((await call(resolution, "/synonyms-page", { ...pageRequest, objectIdentifiers: [rid(a)], pageToken: page.nextPageToken })).status).toBe(400);
	const fifth = `${key}-e`;
	await decide(await propose(c, fifth), "accept");
	const expanded = [rid(a), rid(b), rid(c), rid(fifth)].sort();
	expect((await query("/synonyms", request)).resolvedIdentifiers[0].synonymousIdentifiers.sort()).toEqual(expanded);
	expect((await query("/synonyms-page", { objectIdentifiers: [rid(b)], pageSize: 1 })).resolvedIdentifiers[0].synonymousIdentifiers.sort()).toEqual(expanded);
});

test("resolution rejects malformed identifiers, page sizes and tokens", async () => {
	for (const body of [{}, { objectIdentifiers: [null] }, { objectIdentifiers: [""] }]) {
		expect((await call(resolution, "/synonyms", body)).status).toBe(400);
	}
	for (const body of [{ pageSize: 0 }, { pageSize: 1001 }, { pageSize: 1.5 }, { pageToken: "invalid" }]) {
		expect((await call(resolution, "/synonyms-page", { objectIdentifiers: [rid("unknown")], ...body })).status).toBe(400);
	}
});
