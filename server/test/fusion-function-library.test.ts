import { expect, test } from "bun:test";
import { coreNamespace, namespaces } from "../lib/fusion-functions";

const core = namespaces.find((namespace) => namespace.identifier === coreNamespace);
const functions = core?.functions ?? [];
const names = functions.map((fn) => fn.name);
const byName = new Map(functions.map((fn) => [fn.name, fn]));

const required = [
	"VLOOKUP", "HLOOKUP", "XLOOKUP", "INDEX", "MATCH", "CHOOSE",
	"SUMIF", "SUMIFS", "COUNTIF", "COUNTIFS", "AVERAGEIF", "MAXIFS", "MINIFS",
	"IFS", "SWITCH", "IFERROR", "AND", "OR", "XOR",
	"LEFT", "RIGHT", "MID", "FIND", "SEARCH", "SUBSTITUTE", "REPLACE", "TEXTJOIN", "TEXT", "TRIM", "UPPER", "LOWER", "PROPER", "CONCAT",
	"DATE", "EDATE", "EOMONTH", "NETWORKDAYS", "WORKDAY", "DATEDIF", "WEEKNUM", "YEARFRAC",
	"ROUND", "ROUNDUP", "MOD", "POWER", "SUMPRODUCT", "MEDIAN", "STDEV", "VAR", "PERCENTILE", "QUARTILE", "RANK", "LARGE", "SMALL",
	"PMT", "FV", "PV", "NPV", "IRR", "RATE",
];

test("the core namespace registers every function the library lists", () => {
	for (const name of required) expect(byName.has(name)).toBe(true);
});

test("registered names are unique", () => {
	expect(new Set(names).size).toBe(names.length);
});

test("identifiers are the lowercased, hyphenated names the client writes", () => {
	for (const fn of functions)
		expect(fn.identifier).toBe(fn.name.toLowerCase().replaceAll("_", "-"));
});

test("every function declares a description, a return type and known argument types", () => {
	const types = new Set(["RANGE", "NUMBER", "STRING", "ANY"]);
	for (const fn of functions) {
		expect(fn.description.length).toBeGreaterThan(0);
		expect(fn.signature.returns.length).toBeGreaterThan(0);
		for (const arg of fn.signature.args) expect(types.has(arg.type)).toBe(true);
	}
});

test("the core namespace registers 76 functions", () => {
	expect(names.length).toBe(76);
});
