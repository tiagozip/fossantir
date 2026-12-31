import { expect, test } from "bun:test";
import {
	completeField,
	operationFields,
	scopeSynthIds,
	skipSynthesizedField,
	synthesizeField,
} from "../lib/gql-synth";
import { lazyFields } from "../lib/lazy-fields";

const fieldOf = (query: string) => {
	const [field] = operationFields(query);
	if (!field) throw new Error("query has no field");
	return field;
};

const synthId = (scope: string, sequence: number) =>
	Buffer.from(`fossantir:synth:${scope}:${sequence}`).toString("base64");

test("skipped and discarded objects still use up their ids", () => {
	const field = fieldOf(
		"query A { thing { _id name part { _id label } } }",
	);
	scopeSynthIds("a");
	expect(synthesizeField(field)).toEqual({
		__typename: "Thing",
		_id: synthId("a", 0),
		name: null,
		part: { __typename: "Part", _id: synthId("a", 1), label: null },
	});
	skipSynthesizedField(field);
	expect(completeField(field, { name: "x", part: { label: "y" } })).toEqual({
		__typename: "Thing",
		_id: synthId("a", 4),
		name: "x",
		part: { __typename: "Part", _id: synthId("a", 6), label: "y" },
	});
	expect(completeField(field, { name: "x" })).toMatchObject({
		_id: synthId("a", 7),
		part: { _id: synthId("a", 9) },
	});
});

test("completing the same document twice does not share objects", () => {
	const field = fieldOf("query B { thing { owner { label } } }");
	const first = synthesizeField(field) as { owner: { label: unknown } };
	first.owner.label = "changed";
	expect(synthesizeField(field)).toMatchObject({ owner: { label: null } });
});

test("repeated selections of one field are merged", () => {
	const field = fieldOf(
		"query C { thing { owner { label } } thing { owner { size } } }",
	);
	expect(
		completeField(field, { owner: { label: "a", size: 2 } }),
	).toMatchObject({ owner: { label: "a", size: 2 } });
});

test("lazy fields are built only when selected, once, and can be replaced", () => {
	const built: string[] = [];
	const build = (name: string) => () => {
		built.push(name);
		return { label: name };
	};
	const source = lazyFields(
		{ __typename: "Thing" },
		{ owner: build("owner"), parent: build("parent"), other: build("other") },
	);
	Object.assign(source, { other: { label: "replaced" } });
	const field = fieldOf("query D { thing { owner { label } other { label } } }");
	expect(completeField(field, source)).toMatchObject({
		owner: { label: "owner" },
		other: { label: "replaced" },
	});
	completeField(field, source);
	expect(built).toEqual(["owner"]);
});
