import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import {
	branchesOf,
	byRid,
	type Field,
	schemaOf,
	txnsOf,
} from "./store";

const duckFieldTypes: Record<string, string> = {
	BIGINT: "LONG",
	INTEGER: "INTEGER",
	SMALLINT: "SHORT",
	TINYINT: "BYTE",
	DOUBLE: "DOUBLE",
	FLOAT: "FLOAT",
	BOOLEAN: "BOOLEAN",
	DATE: "DATE",
};

export const branchChain = (rid: string, branch: string): string[] => {
	const all = branchesOf(rid);
	const chain: string[] = [];
	let cursor = all.find((item) => item.id === branch);
	while (cursor && !chain.includes(cursor.id)) {
		chain.push(cursor.id);
		const parent: string | null = cursor.parentBranchId;
		cursor = parent ? all.find((item) => item.id === parent) : undefined;
	}
	return chain;
};

export const resolveBranch = (rid: string, branch: string) => {
	if (!branchesOf(rid).length) return branch;
	const chain = branchChain(rid, branch);
	if (!chain.length) return undefined;
	const txns = txnsOf(rid);
	return (
		chain.find((id) =>
			txns.some((t) => t.branchId === id && t.status === "COMMITTED"),
		) ?? chain[0]
	);
};

export const datasetFields = async (
	rid: string,
	branch = "master",
): Promise<Field[] | undefined> => {
	if (byRid(rid)?.type !== "dataset") return undefined;
	const effective = resolveBranch(rid, branch);
	if (!effective) return undefined;
	const schema =
		schemaOf(rid, effective) ??
		branchChain(rid, branch)
			.map((id) => schemaOf(rid, id))
			.find((item) => item) ??
		schemaOf(rid);
	if (schema) return schema.fields;
	const probe = await execute(limit(scan(rid, undefined, effective), 0));
	return probe.columns.map((column) => ({
		name: column.name,
		type: duckFieldTypes[column.type.toUpperCase()] ?? "STRING",
		nullable: true,
	}));
};

const numericTypes = [
	"INT",
	"LONG",
	"SHORT",
	"BYTE",
	"DOUBLE",
	"FLOAT",
	"DECIMAL",
];

export const isNumeric = (type: string) =>
	numericTypes.some((t) => type.toUpperCase().includes(t));

export const isTemporal = (type: string) =>
	["DATE", "TIMESTAMP"].includes(type.toUpperCase());

export const columnInfo = (field: Field) => {
	const numeric = isNumeric(field.type);
	const temporal = isTemporal(field.type);
	const boolean = field.type.toUpperCase() === "BOOLEAN";
	const attributes = ["selectable", "statsable", "comparable"];
	if (numeric) attributes.push("numeric", "summable");
	if (temporal) attributes.push("time");
	if (boolean) attributes.push("boolean");
	if (!numeric && !temporal && !boolean) attributes.push("low-cardinality");
	return {
		"@class": "latitude.api.column.basic.BasicColumnInfoV2",
		identifier: field.name,
		name: field.name,
		icon: "",
		attributes,
		fieldType: { foundryFieldType: field.type.toUpperCase() },
		dataType: field.type.toLowerCase(),
		type: field.type.toUpperCase(),
		joinMetadataList: [],
	};
};
