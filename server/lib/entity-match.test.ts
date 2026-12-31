import { expect, test } from "bun:test";
import {
	autoAttributes,
	clusters,
	findDuplicates,
	jaroWinkler,
	normalize,
	similarity,
} from "./entity-match";
import service from "../services/fossantir-entity-resolution";

test("normalize strips accents, punctuation and phone formatting", () => {
	expect(normalize("text", "  José  O'Neil, Jr. ")).toBe("jose o neil jr");
	expect(normalize("phone", "+351 912-345-678")).toBe("912345678");
	expect(normalize("phone", "912 345 678")).toBe("912345678");
	expect(normalize("email", " A@B.com ")).toBe("a@b.com");
});

test("jaro winkler matches the textbook values", () => {
	expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 3);
	expect(jaroWinkler("dixon", "dicksonx")).toBeCloseTo(0.813, 3);
	expect(jaroWinkler("", "a")).toBe(0);
	expect(jaroWinkler("abc", "abc")).toBe(1);
});

test("text similarity tolerates reordered tokens", () => {
	expect(similarity("text", "smith john", "john smith")).toBeGreaterThan(0.95);
	expect(similarity("text", "john smith", "mary jones")).toBeLessThan(0.6);
	expect(similarity("exact", "123", "124")).toBe(0);
});

const people = [
	{ type: "customer", pk: "c1", values: { fullName: "John Smith", email: "john@x.io" } },
	{ type: "customer", pk: "c2", values: { fullName: "Mary Jones", email: "mary@x.io" } },
	{ type: "employee", pk: "e1", values: { name: "Smith, John", email: "JOHN@x.io" } },
	{ type: "employee", pk: "e2", values: { name: "Jon Smyth", email: "jon@y.io" } },
	{ type: "employee", pk: "e3", values: { name: "Peter Brown", email: "" } },
];

test("auto attributes map name and email across object types", () => {
	const attributes = autoAttributes([
		{ id: "customer", primaryKey: "id", fields: ["id", "fullName", "email"] },
		{ id: "employee", primaryKey: "id", fields: ["id", "name", "email", "salary"] },
	]);
	expect(attributes.map((attribute) => attribute.name).sort()).toEqual(["email", "name"]);
	expect(attributes.find((attribute) => attribute.name === "name")?.fields).toEqual({
		customer: "fullName",
		employee: "name",
	});
	expect(attributes.find((attribute) => attribute.name === "email")?.kind).toBe("email");
});

test("findDuplicates finds the cross type pair and skips unrelated records", () => {
	const attributes = autoAttributes([
		{ id: "customer", primaryKey: "", fields: ["fullName", "email"] },
		{ id: "employee", primaryKey: "", fields: ["name", "email"] },
	]);
	const pairs = findDuplicates(people, attributes, 0.85);
	expect(pairs.map((pair) => `${pair.left.pk}-${pair.right.pk}`)).toEqual(["c1-e1"]);
	expect(pairs[0].score).toBe(1);
	const names = attributes.filter((attribute) => attribute.name === "name");
	const loose = findDuplicates(people, names, 0.8);
	expect(loose.some((pair) => pair.right.pk === "e2")).toBe(true);
	expect(loose.some((pair) => [pair.left.pk, pair.right.pk].includes("e3"))).toBe(false);
});

test("clusters join transitive matches", () => {
	expect(
		clusters([
			["a", "b"],
			["c", "b"],
			["x", "y"],
		]),
	).toEqual([
		["a", "b", "c"],
		["x", "y"],
	]);
});

const call = async (path: string, method = "GET", body: unknown = {}) => {
	const url = new URL(`http://localhost/fossantir/api/entity-resolution${path}`);
	const response = (await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => body,
	})) as Response;
	return { status: response.status, body: await response.json() };
};

test("candidates, proposals and review build merged entities", async () => {
	const found = await call("/candidates", "POST", { records: people, threshold: 0.85 });
	expect(found.status).toBe(200);
	expect(found.body.pairs).toHaveLength(1);
	const [pair] = found.body.pairs;
	expect(pair.crossType).toBe(true);
	const created = await call("/proposals", "POST", pair);
	expect(created.status).toBe(201);
	expect(created.body.status).toBe("PENDING");
	const again = await call("/proposals", "POST", { left: pair.right, right: pair.left });
	expect(again.body.id).toBe(created.body.id);
	const id = encodeURIComponent(created.body.id);
	const bad = await call(`/proposals/${id}/accept`, "POST", {
		survivor: { type: "employee", pk: "e9" },
	});
	expect(bad.status).toBe(400);
	const accepted = await call(`/proposals/${id}/accept`, "POST", {
		survivor: { type: "employee", pk: "e1" },
	});
	expect(accepted.body.status).toBe("ACCEPTED");
	expect((await call(`/proposals/${id}/reject`, "POST")).status).toBe(409);
	const relisted = await call("/candidates", "POST", { records: people });
	expect(relisted.body.pairs[0].status).toBe("ACCEPTED");
	const entities = await call("/entities");
	expect(entities.body).toEqual([
		{
			id: "ri.entity-resolution.main.entity.customer/c1",
			canonical: "employee/e1",
			members: [
				{ type: "customer", pk: "c1" },
				{ type: "employee", pk: "e1" },
			],
		},
	]);
	const pending = await call("/proposals?status=pending");
	expect(pending.body).toEqual([]);
	expect((await call("/candidates", "POST", { records: people, threshold: 2 })).status).toBe(400);
});
