import { expect, test } from "bun:test";
import {
	byHash,
	indexPersistedQueries,
	manifest,
} from "../lib/persisted-queries";
import gateway from "../services/graphql-gateway";

const execute = async (payload: unknown) => {
	const url = new URL("http://localhost:5322/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
};

test("admin and ordinary fields share a batch with stable cache ids", async () => {
	const payload = {
		operations: {
			mixed:
				"query Mixed($rid: RID) { me { id } alias: enrollment(rid: $rid) { name permissions { canViewUsage _id } _id } billingEntities { rid _id } }",
		},
		requests: [
			{ hash: "mixed", variables: {} },
			{ hash: "mixed", variables: {} },
		],
	};
	const first = await execute(payload);
	const second = await execute(payload);
	expect(first).toEqual(second);
	expect(first.map((item) => item.extensions.requestIndex)).toEqual([0, 1]);
	expect(first[0].data.me.id).toBeString();
	expect(first[0].data.alias.name).toBeString();
	expect(first[0].data.billingEntities).toHaveLength(1);
});

test("new chunk hashes resolve immediately and distinguish same-name queries", async () => {
	const name = "RuntimeRegistryVerification";
	const first = `query ${name} { first: enrollment { name _id } }`;
	const second = `query ${name} { second: billingEntities { rid _id } }`;
	const hashA = "a".repeat(64);
	const hashB = "b".repeat(64);
	const previousA = byHash[hashA];
	const previousB = byHash[hashB];
	try {
		const missing = await execute({ requests: [{ hash: hashA }] });
		expect(missing[0].data?.first).toBeUndefined();
		indexPersistedQueries(
			`def:${JSON.stringify(first)},dependencies:[],hash:"${hashA}";def:"query Broken { \\q }";def:${JSON.stringify(second)},dependencies:[x.y],hash:"${hashB}"`,
		);
		const result = await execute({
			requests: [{ hash: hashA }, { hash: hashB }],
		});
		expect(result[0].data.first.name).toBeString();
		expect(result[1].data.second).toHaveLength(1);
		expect(manifest[name]).toBe(first);
	} finally {
		delete manifest[name];
		if (previousA === undefined) delete byHash[hashA];
		else byHash[hashA] = previousA;
		if (previousB === undefined) delete byHash[hashB];
		else byHash[hashB] = previousB;
	}
});

test("Vertex landing and favorites resolve their bundled fragment dependencies", async () => {
	const result = await execute({
		requests: [
			{
				hash: "20b2907d591c9d13b45eb50094549ce75276ae55f4a5d8c9ed72c87f8ed549ca",
				name: "LandingTabQuery",
			},
			{
				hash: "3b57a83e90dd770a42528fea23b68828a0526a996e553c02384b1d48d8976b15",
				name: "FavoritesQuickAccessResourceCardsQuery",
			},
		],
	});
	expect(Array.isArray(result[0].data.resourceAggregation.types)).toBe(true);
	expect(Array.isArray(result[1].data.favorites)).toBe(true);
});
