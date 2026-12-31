import { expect, test } from "bun:test";
import { documentPreview, objectPreview } from "../../web/gotham/browser-preview";

test("keeps generated object result properties structured and single-line", () => {
	const preview = objectPreview(
		{
			__apiName: "organization",
			__primaryKey: "1",
			name: "Sauer Real Estate GbR",
			address: "Theodor-Heuss-Ring 84,\nWiesbaden",
			organization: "sauer real estate gbr",
			notes: "Ignored third property",
		},
		{
			apiName: "organization",
			displayName: "Organization",
			primaryKey: "id",
			titleProperty: "name",
			properties: {
				name: { dataType: { type: "string" }, displayName: "Name" },
				address: { dataType: { type: "string" }, displayName: "Address" },
				organization: { dataType: { type: "string" }, displayName: "Organization" },
				notes: { dataType: { type: "string" }, displayName: "Notes" },
			},
		},
	);
	expect(preview).toEqual([
		["Address", "Theodor-Heuss-Ring 84, Wiesbaden"],
		["Organization", "sauer real estate gbr"],
	]);
});

test("keeps document text preview fallback separate from structured values", () => {
	expect(documentPreview("\n First paragraph\nSecond paragraph")).toEqual([["Text", "First paragraph"]]);
	const preview = [["Address", "One"]] as const;
	expect(documentPreview("serialized text", [...preview])).toEqual(preview);
});
