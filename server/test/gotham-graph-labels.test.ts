import { expect, test } from "bun:test";
import type { ObjectType } from "../../web/gotham/api";
import { frequencyPercent, propertyDisplayName } from "../../web/gotham/graph";

const type = (apiName: string, key: string, displayName?: string): ObjectType => ({
	apiName,
	displayName: apiName,
	primaryKey: "id",
	properties: { [key]: { dataType: { type: "string" }, displayName } },
});

test("uses a shared ontology display name for histogram property buckets", () => {
	expect(propertyDisplayName([type("Person", "country", "Country"), type("Office", "country", "Country")], "country")).toBe("Country");
	expect(propertyDisplayName([type("Person", "country", "Nationality"), type("Office", "country", "Country")], "country")).toBe("country");
	expect(propertyDisplayName([type("Person", "country")], "country")).toBe("country");
	expect(propertyDisplayName([type("Person", "country", "Country")], "country")).toBe("Country");
});

test("keeps histogram frequency bars proportional for rare values", () => {
	expect(frequencyPercent(1, 1_000)).toBe(0.1);
	expect(frequencyPercent(50, 100)).toBe(50);
	expect(frequencyPercent(200, 100)).toBe(100);
	expect(frequencyPercent(1, 0)).toBe(0);
	expect(frequencyPercent(Number.NaN, 1)).toBe(0);
});
