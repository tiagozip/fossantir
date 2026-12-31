import { expect, test } from "bun:test";
import { byRid, transactions } from "../lib/store";
import gateway from "../services/graphql-gateway";
import usage from "../services/usage-aggregator";

const post = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	body: unknown,
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => body,
	} as never);
	return response;
};

test("top resources card ranks resources and resolves each name through the gateway", async () => {
	const ranked = await (
		await post(
			usage,
			"/usage-aggregator/api/usage/table/model/test/top-resources",
			{
				rankWindow: "LAST_30_DAYS",
				startDate: new Date(Math.min(...transactions.map((txn) => Date.parse(txn.startedAt))) - 86_400_000).toISOString(),
				fromResourceInclusive: 1,
				toResourceInclusive: 5,
			},
		)
	)?.json();
	const attributions = Object.values(ranked.granularAttributions) as {
		type: string;
		compassResource: string;
	}[];
	expect(attributions.length).toBeGreaterThan(1);
	expect(attributions.length).toBeLessThanOrEqual(5);
	for (const attribution of attributions) {
		expect(attribution.type).toBe("compassResource");
		const response = await post(gateway, "/graphql-gateway/api/bulk", {
			requests: [
				{
					name: "ResourceNameQuery",
					variables: { resourceRid: attribution.compassResource },
				},
			],
		});
		const event = (await response?.text())?.trim().replace(/^data:/, "");
		const name = JSON.parse(event ?? "{}").data.resourceMetadata.name;
		expect(name).toBe(byRid(attribution.compassResource)?.name);
		expect(name).toBeTruthy();
	}
});
