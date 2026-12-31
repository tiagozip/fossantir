export class ExprError extends Error {}

export type Kind = "scalar" | "aggregate" | "window" | "generator";

export type ExprInput = unknown;

export type WindowBound =
	| "unboundedPreceding"
	| "currentRow"
	| "unboundedFollowing"
	| { preceding: number }
	| { following: number };

export type WindowSpec = {
	partitionBy?: ExprInput[];
	orderBy?: {
		expression: ExprInput;
		direction?: "asc" | "desc";
		nulls?: "first" | "last";
	}[];
	frame?: { unit?: "rows" | "range"; start?: WindowBound; end?: WindowBound };
};

export type Compiled = { sql: string; type: string; kind: Kind };

export type ColumnTypes =
	| Record<string, string>
	| { name: string; type: string }[];

export type CatalogArg = {
	name: string;
	type: string;
	optional: boolean;
	variadic: boolean;
	literal: boolean;
};

export type CatalogEntry = {
	name: string;
	category: string;
	kind: Kind;
	args: CatalogArg[];
	returns: string;
	deterministic: boolean;
	aliasOf?: string;
};

type Node = {
	type: string;
	columnName?: string;
	value?: unknown;
	dataType?: string;
	expressionId?: string;
	arguments?: unknown;
	window?: WindowSpec;
	branches?: { when: ExprInput; result: ExprInput }[];
	else?: ExprInput;
};

type Piece = { sql: string; type: string; kind: Kind; literal?: unknown };

type ArgSpec = CatalogArg;

type Builder = (
	a: string[],
	t: string[],
	l: unknown[],
	over: string,
) => string;

type Def = {
	category: string;
	name: string;
	kind: Kind;
	args: ArgSpec[];
	ret: string;
	sql: Builder;
	deterministic: boolean;
	frame?: "running";
	needsOrder?: boolean;
	overInside?: boolean;
	aliasOf?: string;
};

export const col = (columnName: string) => ({ type: "column", columnName });

export const lit = (value: unknown, dataType?: string) => ({
	type: "literal",
	value,
	dataType,
});

export const call = (
	expressionId: string,
	args: unknown = [],
	window?: WindowSpec,
) => ({ type: "columnExpression", expressionId, arguments: args, window });

const typeAliases: Record<string, string> = {
	int: "integer",
	bigint: "long",
	smallint: "short",
	tinyint: "byte",
	str: "string",
	varchar: "string",
	text: "string",
	bool: "boolean",
	real: "float",
	datetime: "timestamp",
	bytes: "binary",
	blob: "binary",
};

const baseTypes = new Set([
	"string",
	"byte",
	"short",
	"integer",
	"long",
	"float",
	"double",
	"decimal",
	"boolean",
	"date",
	"timestamp",
	"binary",
	"null",
	"any",
]);

const baseOf = (t: string) => t.split(/[<(]/)[0] as string;

const splitTop = (s: string) => {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (ch === "<" || ch === "(") depth++;
		if (ch === ">" || ch === ")") depth--;
		if (ch === "," && depth === 0) {
			parts.push(s.slice(start, i).trim());
			start = i + 1;
		}
	}
	parts.push(s.slice(start).trim());
	return parts.filter((p) => p.length > 0);
};

const inner = (t: string) => t.slice(t.indexOf("<") + 1, t.lastIndexOf(">"));

export const normalizeType = (raw: string): string => {
	const t = raw.trim().toLowerCase().replaceAll(/\s+/g, "");
	const base = baseOf(t);
	if (base === "array") return `array<${normalizeType(inner(t))}>`;
	if (base === "map") {
		const [k, v] = splitTop(inner(t));
		if (!k || !v) throw new ExprError(`invalid map type ${raw}`);
		return `map<${normalizeType(k)},${normalizeType(v)}>`;
	}
	if (base === "struct") {
		const fields = splitTop(inner(t)).map((f) => {
			const at = f.indexOf(":");
			if (at < 1) throw new ExprError(`invalid struct field ${f}`);
			return `${f.slice(0, at)}:${normalizeType(f.slice(at + 1))}`;
		});
		return `struct<${fields.join(",")}>`;
	}
	const aliased = typeAliases[base] ?? base;
	if (!baseTypes.has(aliased)) throw new ExprError(`unknown type ${raw}`);
	if (aliased === "decimal" && t.includes("(")) {
		const match = /^decimal\((\d{1,2}),(\d{1,2})\)$/.exec(t);
		const precision = Number(match?.[1]);
		const scale = Number(match?.[2]);
		if (!match || precision < 1 || precision > 38 || scale > precision)
			throw new ExprError(`invalid decimal type ${raw}`);
		return `decimal(${precision},${scale})`;
	}
	return aliased;
};

const numRank: Record<string, number> = {
	byte: 1,
	short: 2,
	integer: 3,
	long: 4,
	decimal: 5,
	float: 6,
	double: 7,
};

const isNum = (t: string) => baseOf(t) in numRank;
const isInt = (t: string) => (numRank[baseOf(t)] ?? 99) <= 4;
const isArray = (t: string) => baseOf(t) === "array";
const isMap = (t: string) => baseOf(t) === "map";
const isStruct = (t: string) => baseOf(t) === "struct";
const isComplex = (t: string) => isArray(t) || isMap(t) || isStruct(t);

const promote = (a: string, b: string) =>
	(numRank[baseOf(a)] as number) >= (numRank[baseOf(b)] as number) ? a : b;

const commonType = (types: string[]): string => {
	const known = types.filter((t) => t !== "null");
	const first = known[0];
	if (first === undefined) return "null";
	let acc = first;
	for (const t of known.slice(1)) {
		if (t === acc) continue;
		if (isNum(acc) && isNum(t)) acc = promote(acc, t);
		else if (
			(acc === "date" || acc === "timestamp") &&
			(t === "date" || t === "timestamp")
		)
			acc = "timestamp";
		else if (acc === "any" || t === "any") acc = "any";
		else throw new ExprError(`incompatible types ${acc} and ${t}`);
	}
	return acc;
};

const elementOf = (t: string) => {
	if (!isArray(t)) return "any";
	return inner(t);
};

const mapParts = (t: string): [string, string] => {
	if (!isMap(t)) return ["any", "any"];
	const [k, v] = splitTop(inner(t));
	return [k ?? "any", v ?? "any"];
};

const structFields = (t: string) =>
	isStruct(t)
		? splitTop(inner(t)).map((f) => {
				const at = f.indexOf(":");
				return [f.slice(0, at), f.slice(at + 1)] as [string, string];
			})
		: [];

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

const quoteString = (value: string) => {
	if (value.includes("\0")) throw new ExprError("string contains a NUL byte");
	return `'${value.replaceAll("'", "''")}'`;
};

const toDuck = (t: string): string => {
	const base = baseOf(t);
	switch (base) {
		case "string":
			return "VARCHAR";
		case "byte":
			return "TINYINT";
		case "short":
			return "SMALLINT";
		case "integer":
			return "INTEGER";
		case "long":
			return "BIGINT";
		case "float":
			return "FLOAT";
		case "double":
			return "DOUBLE";
		case "decimal":
			return t.includes("(") ? t.toUpperCase() : "DECIMAL(38,18)";
		case "boolean":
			return "BOOLEAN";
		case "date":
			return "DATE";
		case "timestamp":
			return "TIMESTAMP";
		case "binary":
			return "BLOB";
		case "array":
			return `${toDuck(inner(t))}[]`;
		case "map": {
			const [k, v] = mapParts(t);
			return `MAP(${toDuck(k)}, ${toDuck(v)})`;
		}
		case "struct":
			return `STRUCT(${structFields(t)
				.map(([n, ft]) => `${quoteIdent(n)} ${toDuck(ft)}`)
				.join(", ")})`;
		default:
			throw new ExprError(`type ${t} has no sql equivalent`);
	}
};

export const duckType = toDuck;

const kindOk = (kind: string, t: string) => {
	if (t === "null" || kind === "any") return true;
	switch (kind) {
		case "string":
			return t === "string";
		case "number":
			return isNum(t);
		case "integer":
			return isInt(t);
		case "boolean":
			return t === "boolean";
		case "date":
			return t === "date";
		case "timestamp":
			return t === "timestamp";
		case "datetime":
			return t === "date" || t === "timestamp";
		case "binary":
			return t === "binary";
		case "stringOrBinary":
			return t === "string" || t === "binary";
		case "array":
			return isArray(t);
		case "map":
			return isMap(t);
		case "struct":
			return isStruct(t);
		case "scalar":
			return !isComplex(t);
		default:
			return false;
	}
};

const javaTokens: Record<string, string> = {
	yyyy: "%Y",
	yy: "%y",
	MMMM: "%B",
	MMM: "%b",
	MM: "%m",
	M: "%-m",
	dd: "%d",
	d: "%-d",
	HH: "%H",
	H: "%-H",
	hh: "%I",
	h: "%-I",
	mm: "%M",
	m: "%-M",
	ss: "%S",
	s: "%-S",
	SSS: "%g",
	a: "%p",
	EEEE: "%A",
	EEE: "%a",
	E: "%a",
	D: "%-j",
	DDD: "%j",
};

export const javaPatternToStrftime = (pattern: string) => {
	let out = "";
	let i = 0;
	while (i < pattern.length) {
		const ch = pattern[i] as string;
		if (ch === "'") {
			const end = pattern.indexOf("'", i + 1);
			if (end < 0) throw new ExprError(`unterminated quote in ${pattern}`);
			out += pattern.slice(i + 1, end).replaceAll("%", "%%");
			i = end + 1;
			continue;
		}
		if (/[A-Za-z]/.test(ch)) {
			let run = 1;
			while (pattern[i + run] === ch) run++;
			const token = ch.repeat(run);
			const mapped = javaTokens[token];
			if (!mapped) throw new ExprError(`unsupported date pattern ${token}`);
			out += mapped;
			i += run;
			continue;
		}
		out += ch === "%" ? "%%" : ch;
		i++;
	}
	return out;
};

const parseSpec = (spec: string): ArgSpec[] =>
	spec
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0)
		.map((s) => {
			const m = /^(\w+):(\w+)(!)?([?*+])?$/.exec(s);
			if (!m) throw new Error(`bad arg spec ${s}`);
			return {
				name: m[1] as string,
				type: m[2] as string,
				literal: m[3] === "!",
				optional: m[4] === "?" || m[4] === "*",
				variadic: m[4] === "*" || m[4] === "+",
			};
		});

const defs = new Map<string, Def>();

type Opts = {
	kind?: Kind;
	deterministic?: boolean;
	frame?: "running";
	needsOrder?: boolean;
	overInside?: boolean;
};

const f = (
	category: string,
	name: string,
	spec: string,
	ret: string,
	sql: Builder,
	opts: Opts = {},
) => {
	if (defs.has(name)) throw new Error(`duplicate function ${name}`);
	defs.set(name, {
		category,
		name,
		kind: opts.kind ?? "scalar",
		args: parseSpec(spec),
		ret,
		sql,
		deterministic: opts.deterministic ?? true,
		frame: opts.frame,
		needsOrder: opts.needsOrder,
		overInside: opts.overInside,
	});
};

const alias = (name: string, target: string) => {
	const base = defs.get(target);
	if (!base) throw new Error(`unknown alias target ${target}`);
	defs.set(name, { ...base, name, aliasOf: target });
};

const fn = (duck: string) => (a: string[]) => `${duck}(${a.join(", ")})`;

const cast = (sql: string, t: string) => `CAST(${sql} AS ${toDuck(t)})`;

const _big = (sql: string, t: string) => (t === "long" ? sql : cast(sql, "long"));

const lambdaElem = "__e";
const lambdaIdx = "__i";

const distinctOf = (a: string) =>
	`list_filter(${a}, lambda ${lambdaElem}, ${lambdaIdx}: list_position(${a}, ${lambdaElem}) = ${lambdaIdx})`;

const unitOf = (value: unknown, allowed: string[]) => {
	const unit = String(value).toLowerCase();
	if (!allowed.includes(unit)) throw new ExprError(`unsupported unit ${unit}`);
	return quoteString(unit);
};

const dateUnits = [
	"year",
	"quarter",
	"month",
	"week",
	"day",
	"hour",
	"minute",
	"second",
	"millisecond",
	"microsecond",
	"decade",
	"century",
];

const S = "string";

f(S, "concat", "values:any+", "string", (a, t) =>
	a.length === 1
		? cast(a[0] as string, "string")
		: `(${a.map((x, i) => (t[i] === "string" ? x : cast(x, "string"))).join(" || ")})`,
);
f(S, "concatWs", "separator:string,values:any+", "string", (a) =>
	`concat_ws(${a.map((x, i) => (i === 0 ? x : cast(x, "string"))).join(", ")})`,
);
f(S, "length", "value:string", "long", fn("length"));
f(S, "upper", "value:string", "string", fn("upper"));
f(S, "lower", "value:string", "string", fn("lower"));
f(S, "initcap", "value:string", "string", (a) =>
	`array_to_string(list_transform(string_split(lower(${a[0]}), ' '), lambda __w: upper(__w[1:1]) || __w[2:]), ' ')`,
);
f(S, "trim", "value:string,characters:string?", "string", fn("trim"));
f(S, "ltrim", "value:string,characters:string?", "string", fn("ltrim"));
f(S, "rtrim", "value:string,characters:string?", "string", fn("rtrim"));
f(S, "lpad", "value:string,length:integer,pad:string", "string", fn("lpad"));
f(S, "rpad", "value:string,length:integer,pad:string", "string", fn("rpad"));
f(S, "substring", "value:string,start:integer,length:integer?", "string", fn("substring"));
f(S, "left", "value:string,count:integer", "string", fn("left"));
f(S, "right", "value:string,count:integer", "string", fn("right"));
f(S, "replace", "value:string,search:string,replacement:string", "string", fn("replace"));
f(S, "translate", "value:string,from:string,to:string", "string", fn("translate"));
f(S, "reverse", "value:string", "string", fn("reverse"));
f(S, "repeat", "value:string,count:integer", "string", fn("repeat"));
f(S, "ascii", "value:string", "integer", fn("ascii"));
f(S, "chr", "code:integer", "string", fn("chr"));
f(S, "startsWith", "value:string,prefix:string", "boolean", fn("starts_with"));
f(S, "endsWith", "value:string,suffix:string", "boolean", fn("ends_with"));
f(S, "contains", "value:string,search:string", "boolean", fn("contains"));
f(S, "position", "value:string,search:string", "long", (a) => `instr(${a[0]}, ${a[1]})`);
f(S, "like", "value:string,pattern:string", "boolean", (a) => `(${a[0]} LIKE ${a[1]})`);
f(S, "ilike", "value:string,pattern:string", "boolean", (a) => `(${a[0]} ILIKE ${a[1]})`);
f(S, "isEmpty", "value:string", "boolean", (a) => `(length(${a[0]}) = 0)`);
f(S, "isBlank", "value:string", "boolean", (a) => `(trim(${a[0]}) = '')`);
f(S, "normalizeWhitespace", "value:string", "string", (a) =>
	`regexp_replace(trim(${a[0]}), '\\s+', ' ', 'g')`,
);
f(S, "stripAccents", "value:string", "string", fn("strip_accents"));
f(S, "levenshtein", "left:string,right:string", "long", fn("levenshtein"));
f(S, "jaroWinkler", "left:string,right:string", "double", fn("jaro_winkler_similarity"));
f(S, "formatString", "format:string!,values:any*", "string", fn("printf"));
f(S, "countOccurrences", "value:string,search:string", "long", (a) =>
	`CAST((length(${a[0]}) - length(replace(${a[0]}, ${a[1]}, ''))) // NULLIF(length(${a[1]}), 0) AS BIGINT)`,
);
f(S, "stringToBinary", "value:string", "binary", fn("encode"));
f(S, "binaryToString", "value:binary", "string", (a) => `TRY(decode(${a[0]}))`);
f(S, "base64Encode", "value:stringOrBinary", "string", (a, t) =>
	`to_base64(${t[0] === "binary" ? a[0] : `encode(${a[0]})`})`,
);
f(S, "base64Decode", "value:string", "string", (a) => `TRY(decode(from_base64(${a[0]})))`);
f(S, "hexEncode", "value:stringOrBinary", "string", fn("hex"));
f(S, "hexDecode", "value:string", "binary", fn("unhex"));
f(S, "urlEncode", "value:string", "string", fn("url_encode"));
f(S, "urlDecode", "value:string", "string", fn("url_decode"));

const R = "regex";

f(R, "regexReplace", "value:string,pattern:string,replacement:string", "string", (a) =>
	`regexp_replace(${a[0]}, ${a[1]}, ${a[2]}, 'g')`,
);
f(R, "regexReplaceFirst", "value:string,pattern:string,replacement:string", "string", fn("regexp_replace"));
f(R, "regexExtract", "value:string,pattern:string,group:integer!?", "string", (a, _t, l) => {
	const group = Number(l[2] ?? 0);
	if (!Number.isInteger(group) || group < 0)
		throw new ExprError("regexExtract group must be a non-negative integer");
	return `CASE WHEN regexp_matches(${a[0]}, ${a[1]}) THEN regexp_extract(${a[0]}, ${a[1]}, ${group}) END`;
});
f(R, "regexExtractAll", "value:string,pattern:string,group:integer!?", "array<string>", (a, _t, l) => {
	const group = Number(l[2] ?? 0);
	if (!Number.isInteger(group) || group < 0)
		throw new ExprError("regexExtractAll group must be a non-negative integer");
	return `regexp_extract_all(${a[0]}, ${a[1]}, ${group})`;
});
f(R, "regexMatch", "value:string,pattern:string", "boolean", fn("regexp_full_match"));
f(R, "regexFind", "value:string,pattern:string", "boolean", fn("regexp_matches"));
f(R, "regexCount", "value:string,pattern:string", "long", (a) =>
	`CAST(len(regexp_extract_all(${a[0]}, ${a[1]}, 0)) AS BIGINT)`,
);
f(R, "splitString", "value:string,delimiter:string", "array<string>", fn("string_split"));
f(R, "splitRegex", "value:string,pattern:string", "array<string>", fn("string_split_regex"));
f(R, "splitPart", "value:string,delimiter:string,index:integer", "string", fn("split_part"));

const M = "math";

const arith = (op: string) => (a: string[], t: string[]) =>
	isInt(t[0] as string) && isInt(t[1] as string)
		? `(${cast(a[0] as string, "long")} ${op} ${cast(a[1] as string, "long")})`
		: `(${a[0]} ${op} ${a[1]})`;

f(M, "add", "left:number,right:number", "widen", arith("+"));
f(M, "subtract", "left:number,right:number", "widen", arith("-"));
f(M, "multiply", "left:number,right:number", "widen", arith("*"));
f(M, "divide", "dividend:number,divisor:number", "double", (a) =>
	`(CASE WHEN ${a[1]} = 0 THEN NULL ELSE CAST(${a[0]} AS DOUBLE) / CAST(${a[1]} AS DOUBLE) END)`,
);
f(M, "intDivide", "dividend:integer,divisor:integer", "long", (a) =>
	`TRY(${cast(a[0] as string, "long")} // ${cast(a[1] as string, "long")})`,
);
f(M, "mod", "dividend:number,divisor:number", "number", (a) => `TRY(${a[0]} % ${a[1]})`);
f(M, "negate", "value:number", "same", (a) => `(-${a[0]})`);
f(M, "abs", "value:number", "same", fn("abs"));
f(M, "ceil", "value:number", "same", (a, t) =>
	isInt(t[0] as string) ? (a[0] as string) : `ceil(${a[0]})`,
);
f(M, "floor", "value:number", "same", (a, t) =>
	isInt(t[0] as string) ? (a[0] as string) : `floor(${a[0]})`,
);
const roundBy = (duck: string) => (a: string[], t: string[]) => {
	const scale = a[1] ?? "0";
	if (isInt(t[0] as string) && a[1] === undefined) return a[0] as string;
	if (isInt(t[0] as string))
		return cast(`${duck}(CAST(${a[0]} AS DOUBLE), ${scale})`, t[0] as string);
	return `${duck}(${a[0]}, ${scale})`;
};
f(M, "round", "value:number,scale:integer?", "same", roundBy("round"));
f(M, "roundHalfEven", "value:number,scale:integer?", "same", roundBy("round_even"));
f(M, "truncate", "value:number", "same", (a, t) =>
	isInt(t[0] as string) ? (a[0] as string) : `trunc(${a[0]})`,
);
f(M, "sqrt", "value:number", "double", (a) => `sqrt(CAST(${a[0]} AS DOUBLE))`);
f(M, "cbrt", "value:number", "double", (a) => `cbrt(CAST(${a[0]} AS DOUBLE))`);
f(M, "power", "base:number,exponent:number", "double", (a) => `pow(CAST(${a[0]} AS DOUBLE), ${a[1]})`);
f(M, "exp", "value:number", "double", (a) => `exp(CAST(${a[0]} AS DOUBLE))`);
f(M, "ln", "value:number", "double", (a) => `ln(CAST(${a[0]} AS DOUBLE))`);
f(M, "log10", "value:number", "double", (a) => `log10(CAST(${a[0]} AS DOUBLE))`);
f(M, "log2", "value:number", "double", (a) => `log2(CAST(${a[0]} AS DOUBLE))`);
f(M, "log", "base:number,value:number", "double", (a) =>
	`(ln(CAST(${a[1]} AS DOUBLE)) / ln(CAST(${a[0]} AS DOUBLE)))`,
);
f(M, "sign", "value:number", "integer", (a) => `CAST(sign(${a[0]}) AS INTEGER)`);
for (const name of ["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "degrees", "radians"])
	f(M, name, "value:number", "double", (a) => `${name}(CAST(${a[0]} AS DOUBLE))`);
f(M, "atan2", "y:number,x:number", "double", (a) => `atan2(CAST(${a[0]} AS DOUBLE), CAST(${a[1]} AS DOUBLE))`);
f(M, "pi", "", "double", () => "pi()");
f(M, "factorial", "value:integer", "double", (a) => `CAST(factorial(${a[0]}) AS DOUBLE)`);
f(M, "gcd", "left:integer,right:integer", "long", (a) => `gcd(${cast(a[0] as string, "long")}, ${cast(a[1] as string, "long")})`);
f(M, "lcm", "left:integer,right:integer", "long", (a) => `lcm(${cast(a[0] as string, "long")}, ${cast(a[1] as string, "long")})`);
f(M, "greatest", "values:number+", "common", fn("greatest"));
f(M, "least", "values:number+", "common", fn("least"));
f(M, "clamp", "value:number,lower:number,upper:number", "common", (a) =>
	`(CASE WHEN ${a[0]} < ${a[1]} THEN ${a[1]} WHEN ${a[0]} > ${a[2]} THEN ${a[2]} ELSE ${a[0]} END)`,
);
f(M, "isNaN", "value:number", "boolean", (a) => `isnan(CAST(${a[0]} AS DOUBLE))`);
f(M, "isFinite", "value:number", "boolean", (a) => `isfinite(CAST(${a[0]} AS DOUBLE))`);
f(M, "bitAnd", "left:integer,right:integer", "long", (a) => `(${cast(a[0] as string, "long")} & ${cast(a[1] as string, "long")})`);
f(M, "bitOr", "left:integer,right:integer", "long", (a) => `(${cast(a[0] as string, "long")} | ${cast(a[1] as string, "long")})`);
f(M, "bitXor", "left:integer,right:integer", "long", (a) => `xor(${cast(a[0] as string, "long")}, ${cast(a[1] as string, "long")})`);
f(M, "bitNot", "value:integer", "long", (a) => `(~${cast(a[0] as string, "long")})`);
f(M, "shiftLeft", "value:integer,bits:integer", "long", (a) => `(${cast(a[0] as string, "long")} << ${a[1]})`);
f(M, "shiftRight", "value:integer,bits:integer", "long", (a) => `(${cast(a[0] as string, "long")} >> ${a[1]})`);
f(M, "bitCount", "value:integer", "long", (a) => `CAST(bit_count(${cast(a[0] as string, "long")}) AS BIGINT)`);
f(M, "random", "", "double", () => "random()", { deterministic: false });

const C = "comparison";

const compare = (op: string) => (a: string[], t: string[]) => {
	commonType([t[0] as string, t[1] as string]);
	return `(${a[0]} ${op} ${a[1]})`;
};

f(C, "equals", "left:any,right:any", "boolean", compare("="));
f(C, "notEquals", "left:any,right:any", "boolean", compare("<>"));
f(C, "greaterThan", "left:any,right:any", "boolean", compare(">"));
f(C, "greaterThanOrEquals", "left:any,right:any", "boolean", compare(">="));
f(C, "lessThan", "left:any,right:any", "boolean", compare("<"));
f(C, "lessThanOrEquals", "left:any,right:any", "boolean", compare("<="));
f(C, "eqNullSafe", "left:any,right:any", "boolean", compare("IS NOT DISTINCT FROM"));
f(C, "between", "value:scalar,lower:scalar,upper:scalar", "boolean", (a, t) => {
	commonType(t);
	return `(${a[0]} BETWEEN ${a[1]} AND ${a[2]})`;
});
f(C, "isIn", "value:scalar,candidates:scalar+", "boolean", (a, t) => {
	commonType(t);
	return `(${a[0]} IN (${a.slice(1).join(", ")}))`;
});
f(C, "isNotIn", "value:scalar,candidates:scalar+", "boolean", (a, t) => {
	commonType(t);
	return `(${a[0]} NOT IN (${a.slice(1).join(", ")}))`;
});

const B = "boolean";

f(B, "and", "values:boolean+", "boolean", (a) => `(${a.join(" AND ")})`);
f(B, "or", "values:boolean+", "boolean", (a) => `(${a.join(" OR ")})`);
f(B, "not", "value:boolean", "boolean", (a) => `(NOT ${a[0]})`);
f(B, "xor", "left:boolean,right:boolean", "boolean", (a) => `(${a[0]} <> ${a[1]})`);
f(B, "isTrue", "value:boolean", "boolean", (a) => `(${a[0]} IS TRUE)`);
f(B, "isFalse", "value:boolean", "boolean", (a) => `(${a[0]} IS FALSE)`);

const N = "null";

f(N, "coalesce", "values:any+", "common", fn("coalesce"));
f(N, "ifNull", "value:any,fallback:any", "common", fn("coalesce"));
f(N, "nullIf", "left:any,right:any", "same", (a, t) => {
	commonType([t[0] as string, t[1] as string]);
	return `nullif(${a[0]}, ${a[1]})`;
});
f(N, "nvl2", "value:any,whenPresent:any,whenNull:any", "common1", (a) =>
	`(CASE WHEN ${a[0]} IS NOT NULL THEN ${a[1]} ELSE ${a[2]} END)`,
);
f(N, "isNull", "value:any", "boolean", (a) => `(${a[0]} IS NULL)`);
f(N, "isNotNull", "value:any", "boolean", (a) => `(${a[0]} IS NOT NULL)`);
f(N, "isNullOrEmpty", "value:any", "boolean", (a, t) =>
	isArray(t[0] as string)
		? `(${a[0]} IS NULL OR len(${a[0]}) = 0)`
		: `(${a[0]} IS NULL OR ${cast(a[0] as string, "string")} = '')`,
);
f(N, "nullIfEmpty", "value:string", "string", (a) => `nullif(${a[0]}, '')`);
f(N, "emptyIfNull", "value:string", "string", (a) => `coalesce(${a[0]}, '')`);
f(N, "nanToNull", "value:number", "same", (a) =>
	`(CASE WHEN isnan(CAST(${a[0]} AS DOUBLE)) THEN NULL ELSE ${a[0]} END)`,
);

const K = "conditional";

f(K, "if", "condition:boolean,then:any,else:any", "common1", (a) =>
	`(CASE WHEN ${a[0]} THEN ${a[1]} ELSE ${a[2]} END)`,
);
f(K, "caseWhen", "cases:any+", "caseResult", (a, t) => {
	for (let i = 0; i + 1 < a.length; i += 2)
		if (t[i] !== "boolean" && t[i] !== "null")
			throw new ExprError("caseWhen conditions must be boolean");
	const pairs: string[] = [];
	for (let i = 0; i + 1 < a.length; i += 2)
		pairs.push(`WHEN ${a[i]} THEN ${a[i + 1]}`);
	const fallback = a.length % 2 === 1 ? ` ELSE ${a[a.length - 1]}` : "";
	return `(CASE ${pairs.join(" ")}${fallback} END)`;
});
f(K, "switch", "value:scalar,cases:any+", "switchResult", (a) => {
	const pairs: string[] = [];
	for (let i = 1; i + 1 < a.length; i += 2)
		pairs.push(`WHEN ${a[i]} THEN ${a[i + 1]}`);
	const fallback = a.length % 2 === 0 ? ` ELSE ${a[a.length - 1]}` : "";
	return `(CASE ${a[0]} ${pairs.join(" ")}${fallback} END)`;
});

const D = "datetime";

const fmtOf = (l: unknown) => quoteString(javaPatternToStrftime(String(l)));

f(D, "currentDate", "", "date", () => "current_date", { deterministic: false });
f(D, "currentTimestamp", "", "timestamp", () => "CAST(now() AS TIMESTAMP)", { deterministic: false });
f(D, "toDate", "value:any,format:string!?", "date", (a, t, l) => {
	if (t[0] === "date" || t[0] === "timestamp") return cast(a[0] as string, "date");
	if (l[1] === undefined) return `TRY_CAST(${a[0]} AS DATE)`;
	return `CAST(try_strptime(${a[0]}, ${fmtOf(l[1])}) AS DATE)`;
});
f(D, "toTimestamp", "value:any,format:string!?", "timestamp", (a, t, l) => {
	if (t[0] === "date" || t[0] === "timestamp") return cast(a[0] as string, "timestamp");
	if (l[1] === undefined) return `TRY_CAST(${a[0]} AS TIMESTAMP)`;
	return `try_strptime(${a[0]}, ${fmtOf(l[1])})`;
});
f(D, "fromUnixTime", "seconds:number", "timestamp", (a) => `epoch_ms(CAST(${a[0]} * 1000 AS BIGINT))`);
f(D, "unixTimestamp", "value:timestamp", "long", (a) => `CAST(floor(epoch(${a[0]})) AS BIGINT)`);
f(D, "epochMillis", "value:timestamp", "long", (a) => `CAST(epoch_ms(${a[0]}) AS BIGINT)`);
f(D, "formatDate", "value:datetime,format:string!", "string", (a, _t, l) => `strftime(${a[0]}, ${fmtOf(l[1])})`);
for (const [name, part] of [
	["year", "year"],
	["month", "month"],
	["dayOfMonth", "day"],
	["dayOfWeek", "isodow"],
	["dayOfYear", "dayofyear"],
	["weekOfYear", "week"],
	["quarter", "quarter"],
] as const)
	f(D, name, "value:datetime", "long", (a) => `${part}(${a[0]})`);
for (const part of ["hour", "minute", "second", "millisecond"])
	f(D, part, "value:timestamp", "long", (a) => `${part}(${a[0]})`);
f(D, "datePart", "unit:string!,value:datetime", "long", (a, _t, l) => `date_part(${unitOf(l[0], dateUnits)}, ${a[1]})`);
f(D, "dateAdd", "value:datetime,days:integer", "date", (a) => `(CAST(${a[0]} AS DATE) + CAST(${a[1]} AS INTEGER))`);
f(D, "dateSub", "value:datetime,days:integer", "date", (a) => `(CAST(${a[0]} AS DATE) - CAST(${a[1]} AS INTEGER))`);
const interval = (name: string, fnName: string) =>
	f(D, name, "value:datetime,amount:integer", "same", (a, t) => {
		const shifted = `(${a[0]} + ${fnName}(CAST(${a[1]} AS INTEGER)))`;
		return t[0] === "date" ? cast(shifted, "date") : shifted;
	});
interval("addDays", "to_days");
interval("addWeeks", "to_weeks");
interval("addMonths", "to_months");
interval("addYears", "to_years");
for (const [name, fnName] of [
	["addHours", "to_hours"],
	["addMinutes", "to_minutes"],
	["addSeconds", "to_seconds"],
] as const)
	f(D, name, "value:datetime,amount:integer", "timestamp", (a) =>
		`(CAST(${a[0]} AS TIMESTAMP) + ${fnName}(CAST(${a[1]} AS INTEGER)))`,
	);
f(D, "datediff", "end:datetime,start:datetime", "long", (a) => `date_diff('day', CAST(${a[1]} AS DATE), CAST(${a[0]} AS DATE))`);
f(D, "monthsBetween", "end:datetime,start:datetime", "long", (a) => `date_sub('month', CAST(${a[1]} AS DATE), CAST(${a[0]} AS DATE))`);
f(D, "timestampDiff", "unit:string!,start:timestamp,end:timestamp", "long", (a, _t, l) =>
	`date_diff(${unitOf(l[0], dateUnits)}, ${a[1]}, ${a[2]})`,
);
f(D, "truncDate", "value:datetime,unit:string!", "same", (a, t, l) =>
	cast(`date_trunc(${unitOf(l[1], dateUnits)}, ${a[0]})`, t[0] as string),
);
f(D, "lastDay", "value:datetime", "date", (a) => `last_day(CAST(${a[0]} AS DATE))`);
f(D, "makeDate", "year:integer,month:integer,day:integer", "date", fn("make_date"));
f(D, "makeTimestamp", "year:integer,month:integer,day:integer,hour:integer,minute:integer,second:number", "timestamp", fn("make_timestamp"));
f(D, "dayName", "value:datetime", "string", fn("dayname"));
f(D, "monthName", "value:datetime", "string", fn("monthname"));
f(D, "isWeekend", "value:datetime", "boolean", (a) => `(isodow(${a[0]}) >= 6)`);
f(D, "convertTimezone", "value:timestamp,from:string!,to:string!", "timestamp", (a, _t, l) =>
	`CAST(timezone(${quoteString(String(l[2]))}, timezone(${quoteString(String(l[1]))}, ${a[0]})) AS TIMESTAMP)`,
);

const A = "array";

f(A, "array", "values:any*", "arrayOfCommon", (a) => `[${a.join(", ")}]`);
f(A, "arrayLength", "value:array", "long", fn("len"));
f(A, "arrayContains", "value:array,element:any", "boolean", fn("list_contains"));
f(A, "arrayPosition", "value:array,element:any", "integer", (a) =>
	`(CASE WHEN ${a[0]} IS NULL THEN NULL ELSE coalesce(list_position(${a[0]}, ${a[1]}), 0) END)`,
);
f(A, "arrayElementAt", "value:array,index:integer", "element", fn("list_extract"));
f(A, "firstArrayElement", "value:array", "element", (a) => `list_extract(${a[0]}, 1)`);
f(A, "lastArrayElement", "value:array", "element", (a) => `list_extract(${a[0]}, -1)`);
f(A, "arraySlice", "value:array,start:integer,end:integer", "same", fn("list_slice"));
f(A, "arraySort", "value:array,descending:boolean!?", "same", (a, _t, l) =>
	l[1] === true ? `list_reverse_sort(${a[0]})` : `list_sort(${a[0]})`,
);
f(A, "arrayDistinct", "value:array", "same", (a) => distinctOf(a[0] as string));
f(A, "arrayReverse", "value:array", "same", fn("list_reverse"));
f(A, "arrayConcat", "values:array+", "same", (a) => a.reduce((acc, x) => `list_concat(${acc}, ${x})`));
f(A, "arrayAppend", "value:array,element:any", "same", fn("list_append"));
f(A, "arrayPrepend", "value:array,element:any", "same", (a) => `list_prepend(${a[1]}, ${a[0]})`);
f(A, "arrayMax", "value:array", "element", fn("list_max"));
f(A, "arrayMin", "value:array", "element", fn("list_min"));
f(A, "arraySum", "value:array", "sumElement", (a, t) =>
	isInt(elementOf(t[0] as string))
		? cast(`list_sum(${a[0]})`, "long")
		: `list_sum(${a[0]})`,
);
f(A, "arrayAvg", "value:array", "double", fn("list_avg"));
f(A, "arrayJoin", "value:array,delimiter:string", "string", fn("array_to_string"));
f(A, "arrayRemove", "value:array,element:any", "same", (a) =>
	`list_filter(${a[0]}, lambda ${lambdaElem}: ${lambdaElem} IS DISTINCT FROM ${a[1]})`,
);
f(A, "arrayCompact", "value:array", "same", (a) =>
	`list_filter(${a[0]}, lambda ${lambdaElem}: ${lambdaElem} IS NOT NULL)`,
);
f(A, "arrayIntersect", "left:array,right:array", "same", (a) =>
	`list_filter(${distinctOf(a[0] as string)}, lambda ${lambdaElem}: list_contains(${a[1]}, ${lambdaElem}))`,
);
f(A, "arrayExcept", "left:array,right:array", "same", (a) =>
	`list_filter(${distinctOf(a[0] as string)}, lambda ${lambdaElem}: NOT coalesce(list_contains(${a[1]}, ${lambdaElem}), false))`,
);
f(A, "arrayUnion", "left:array,right:array", "same", (a) =>
	distinctOf(`list_concat(${a[0]}, ${a[1]})`),
);
f(A, "arraysOverlap", "left:array,right:array", "boolean", fn("list_has_any"));
f(A, "arrayHasAll", "left:array,right:array", "boolean", fn("list_has_all"));
f(A, "arrayFlatten", "value:array", "element", fn("flatten"));
f(A, "arrayRange", "start:integer,end:integer", "array<long>", (a) =>
	`generate_series(${cast(a[0] as string, "long")}, ${cast(a[1] as string, "long")})`,
);
f(A, "arrayRepeat", "element:any,count:integer", "arrayOfSame", (a) =>
	`list_transform(range(CAST(${a[1]} AS BIGINT)), lambda ${lambdaIdx}: ${a[0]})`,
);
f(A, "arrayIsEmpty", "value:array", "boolean", (a) => `(len(${a[0]}) = 0)`);
f(A, "explode", "value:array", "element", (a) => `unnest(${a[0]})`, { kind: "generator" });
f(A, "explodeOuter", "value:array", "element", (a) =>
	`unnest(CASE WHEN ${a[0]} IS NULL OR len(${a[0]}) = 0 THEN [NULL] ELSE ${a[0]} END)`,
	{ kind: "generator" },
);

const T = "struct and map";

f(T, "createStruct", "fields:any+", "structOfPairs", (a, _t, l) => {
	if (a.length % 2 !== 0)
		throw new ExprError("createStruct takes name and value pairs");
	const parts: string[] = [];
	for (let i = 0; i < a.length; i += 2) {
		if (typeof l[i] !== "string")
			throw new ExprError("createStruct field names must be string literals");
		parts.push(`${quoteIdent(l[i] as string)} := ${a[i + 1]}`);
	}
	return `struct_pack(${parts.join(", ")})`;
});
f(T, "getStructField", "value:struct,field:string!", "structField", (a, _t, l) =>
	`struct_extract(${a[0]}, ${quoteString(String(l[1]))})`,
);
f(T, "createMap", "entries:any+", "mapOfPairs", (a) => {
	if (a.length % 2 !== 0)
		throw new ExprError("createMap takes key and value pairs");
	const keys = a.filter((_, i) => i % 2 === 0);
	const values = a.filter((_, i) => i % 2 === 1);
	return `MAP([${keys.join(", ")}], [${values.join(", ")}])`;
});
f(T, "mapFromArrays", "keys:array,values:array", "mapOfArrays", fn("MAP"));
f(T, "mapKeys", "value:map", "mapKeys", fn("map_keys"));
f(T, "mapValues", "value:map", "mapValues", fn("map_values"));
f(T, "mapGet", "value:map,key:any", "mapValue", (a) => `list_extract(map_extract(${a[0]}, ${a[1]}), 1)`);
f(T, "mapContainsKey", "value:map,key:any", "boolean", fn("map_contains"));
f(T, "mapSize", "value:map", "long", (a) => `CAST(cardinality(${a[0]}) AS BIGINT)`);
f(T, "mapEntries", "value:map", "mapEntries", fn("map_entries"));
f(T, "mapConcat", "values:map+", "same", fn("map_concat"));
f(T, "toJson", "value:any", "string", (a) => `CAST(to_json(${a[0]}) AS VARCHAR)`);
f(T, "jsonExtract", "value:string,path:string!", "string", (a, _t, l) =>
	`json_extract_string(${a[0]}, ${quoteString(String(l[1]))})`,
);
f(T, "isValidJson", "value:string", "boolean", fn("json_valid"));

const X = "casting";

const castTo = (strict: boolean) => (a: string[], t: string[], l: unknown[]) => {
	const target = toDuck(normalizeType(String(l[1])));
	if (isComplex(t[0] as string) && !strict)
		throw new ExprError("cast of complex types must use castStrict");
	return `${strict ? "CAST" : "TRY_CAST"}(${a[0]} AS ${target})`;
};
f(X, "cast", "value:any,type:string!", "castTarget", castTo(false));
f(X, "castStrict", "value:any,type:string!", "castTarget", castTo(true));
for (const [name, target] of [
	["toByte", "byte"],
	["toShort", "short"],
	["toInteger", "integer"],
	["toLong", "long"],
	["toFloat", "float"],
	["toDouble", "double"],
	["toBoolean", "boolean"],
	["toString", "string"],
] as const)
	f(X, name, "value:scalar", target, (a) => `TRY_CAST(${a[0]} AS ${toDuck(target)})`);
f(X, "toDecimal", "value:scalar,precision:integer!,scale:integer!", "decimal", (a, _t, l) => {
	const p = Number(l[1]);
	const s = Number(l[2]);
	if (!Number.isInteger(p) || !Number.isInteger(s) || p < 1 || p > 38 || s < 0 || s > p)
		throw new ExprError("invalid decimal precision or scale");
	return `TRY_CAST(${a[0]} AS DECIMAL(${p},${s}))`;
});
f(X, "typeOf", "value:any", "string", fn("typeof"));

const H = "hashing";

f(H, "md5", "value:stringOrBinary", "string", fn("md5"));
f(H, "sha1", "value:stringOrBinary", "string", fn("sha1"));
f(H, "sha256", "value:stringOrBinary", "string", fn("sha256"));
f(H, "hash64", "values:scalar+", "long", (a) =>
	`CAST(hash(${a.join(", ")}) >> 1 AS BIGINT)`,
);
f(H, "uuid", "", "string", () => "CAST(uuid() AS VARCHAR)", { deterministic: false });

const G = "aggregate";
const agg = { kind: "aggregate" } as const;

f(G, "count", "value:any", "long", fn("count"), agg);
f(G, "countAll", "", "long", () => "count(*)", agg);
f(G, "countDistinct", "value:any", "long", (a) => `count(DISTINCT ${a[0]})`, agg);
f(G, "countIf", "condition:boolean", "long", (a) => `count(*) FILTER (WHERE ${a[0]})`, agg);
f(G, "sum", "value:number", "sumType", (a, t, _l, over) =>
	isInt(t[0] as string) ? cast(`sum(${a[0]})${over}`, "long") : `sum(${a[0]})${over}`,
	{ ...agg, overInside: true },
);
f(G, "sumDistinct", "value:number", "sumType", (a, t, _l, over) =>
	isInt(t[0] as string) ? cast(`sum(DISTINCT ${a[0]})${over}`, "long") : `sum(DISTINCT ${a[0]})${over}`,
	{ ...agg, overInside: true },
);
f(G, "avg", "value:number", "double", fn("avg"), agg);
f(G, "min", "value:scalar", "same", fn("min"), agg);
f(G, "max", "value:scalar", "same", fn("max"), agg);
f(G, "first", "value:any", "same", fn("first"), agg);
f(G, "last", "value:any", "same", fn("last"), agg);
f(G, "anyValue", "value:any", "same", fn("any_value"), agg);
f(G, "collectList", "value:any", "arrayOfSame", (a) => `list(${a[0]}) FILTER (WHERE ${a[0]} IS NOT NULL)`, agg);
f(G, "collectSet", "value:any", "arrayOfSame", (a) => `list(DISTINCT ${a[0]}) FILTER (WHERE ${a[0]} IS NOT NULL)`, agg);
f(G, "stddev", "value:number", "double", fn("stddev_samp"), agg);
f(G, "stddevPop", "value:number", "double", fn("stddev_pop"), agg);
f(G, "variance", "value:number", "double", fn("var_samp"), agg);
f(G, "varPop", "value:number", "double", fn("var_pop"), agg);
f(G, "median", "value:number", "double", (a) => `median(CAST(${a[0]} AS DOUBLE))`, agg);
f(G, "mode", "value:scalar", "same", fn("mode"), agg);
f(G, "approxCountDistinct", "value:any", "long", fn("approx_count_distinct"), agg);
f(G, "boolAnd", "value:boolean", "boolean", fn("bool_and"), agg);
f(G, "boolOr", "value:boolean", "boolean", fn("bool_or"), agg);
f(G, "stringAgg", "value:string,separator:string!", "string", fn("string_agg"), agg);
f(G, "product", "value:number", "double", (a) => `product(CAST(${a[0]} AS DOUBLE))`, agg);
f(G, "corr", "left:number,right:number", "double", (a) => `corr(CAST(${a[0]} AS DOUBLE), CAST(${a[1]} AS DOUBLE))`, agg);
f(G, "covarSamp", "left:number,right:number", "double", (a) => `covar_samp(CAST(${a[0]} AS DOUBLE), CAST(${a[1]} AS DOUBLE))`, agg);
f(G, "covarPop", "left:number,right:number", "double", (a) => `covar_pop(CAST(${a[0]} AS DOUBLE), CAST(${a[1]} AS DOUBLE))`, agg);
f(G, "percentile", "value:number,fraction:number!", "double", (a, _t, l) => {
	const p = Number(l[1]);
	if (!(p >= 0 && p <= 1)) throw new ExprError("percentile fraction must be within 0 and 1");
	return `quantile_cont(CAST(${a[0]} AS DOUBLE), ${p})`;
}, agg);
f(G, "maxBy", "value:any,key:scalar", "same", fn("arg_max"), agg);
f(G, "minBy", "value:any,key:scalar", "same", fn("arg_min"), agg);

const W = "window";
const win = { kind: "window", needsOrder: true } as const;

f(W, "rowNumber", "", "long", () => "row_number()", win);
f(W, "rank", "", "long", () => "rank()", win);
f(W, "denseRank", "", "long", () => "dense_rank()", win);
f(W, "percentRank", "", "double", () => "percent_rank()", win);
f(W, "cumeDist", "", "double", () => "cume_dist()", win);
f(W, "ntile", "buckets:integer!", "long", (_a, _t, l) => {
	const n = Number(l[0]);
	if (!Number.isInteger(n) || n < 1) throw new ExprError("ntile buckets must be positive");
	return `ntile(${n})`;
}, win);
const offsetOf = (l: unknown) => {
	const n = Number(l ?? 1);
	if (!Number.isInteger(n) || n < 0) throw new ExprError("offset must be a non-negative integer");
	return n;
};
f(W, "lag", "value:any,offset:integer!?,default:any?", "same", (a, _t, l) =>
	`lag(${a[0]}, ${offsetOf(l[1])}${a[2] === undefined ? "" : `, ${a[2]}`})`,
	win,
);
f(W, "lead", "value:any,offset:integer!?,default:any?", "same", (a, _t, l) =>
	`lead(${a[0]}, ${offsetOf(l[1])}${a[2] === undefined ? "" : `, ${a[2]}`})`,
	win,
);
f(W, "firstValue", "value:any", "same", fn("first_value"), win);
f(W, "lastValue", "value:any", "same", fn("last_value"), win);
f(W, "nthValue", "value:any,position:integer!", "same", (a, _t, l) => {
	const n = Number(l[1]);
	if (!Number.isInteger(n) || n < 1) throw new ExprError("nthValue position must be positive");
	return `nth_value(${a[0]}, ${n})`;
}, win);
const running = { ...win, frame: "running" } as const;
f(W, "runningSum", "value:number", "sumType", (a, t, _l, over) =>
	isInt(t[0] as string) ? cast(`sum(${a[0]})${over}`, "long") : `sum(${a[0]})${over}`,
	{ ...running, overInside: true },
);
f(W, "runningCount", "value:any", "long", fn("count"), running);
f(W, "runningAvg", "value:number", "double", fn("avg"), running);
f(W, "runningMin", "value:scalar", "same", fn("min"), running);
f(W, "runningMax", "value:scalar", "same", fn("max"), running);

for (const [name, target] of [
	["concatenate", "concat"],
	["toLowerCase", "lower"],
	["toUpperCase", "upper"],
	["stringReplace", "replace"],
	["dateDiff", "datediff"],
	["getYear", "year"],
	["getMonth", "month"],
	["getDayOfMonth", "dayOfMonth"],
	["getDayOfWeek", "dayOfWeek"],
	["getDayOfYear", "dayOfYear"],
	["getHourOfDay", "hour"],
	["joinArray", "arrayJoin"],
	["sliceArray", "arraySlice"],
	["stringToDate", "toDate"],
	["stringToNumber", "toDouble"],
	["stringToBoolean", "toBoolean"],
	["numberToDate", "fromUnixTime"],
	["stringContains", "contains"],
	["regexpReplace", "regexReplace"],
	["stringLength", "length"],
	["sha2", "sha256"],
] as const)
	alias(name, target);

const tokenReturn = (ret: string, t: string[], l: unknown[]) => {
	switch (ret) {
		case "same":
			return t[0] as string;
		case "common":
			return commonType(t);
		case "common1":
			return commonType(t.slice(1));
		case "number":
			return commonType(t);
		case "widen":
			return t.every((x) => isInt(x) || x === "null") &&
				t.some((x) => x !== "null")
				? "long"
				: commonType(t);
		case "element":
			return elementOf(t[0] as string);
		case "arrayOfSame":
			return `array<${t[0]}>`;
		case "arrayOfCommon":
			return `array<${commonType(t)}>`;
		case "mapKeys":
			return `array<${mapParts(t[0] as string)[0]}>`;
		case "mapValues":
			return `array<${mapParts(t[0] as string)[1]}>`;
		case "mapValue":
			return mapParts(t[0] as string)[1];
		case "mapEntries": {
			const [k, v] = mapParts(t[0] as string);
			return `array<struct<key:${k},value:${v}>>`;
		}
		case "mapOfPairs": {
			const keys = t.filter((_, i) => i % 2 === 0);
			const values = t.filter((_, i) => i % 2 === 1);
			return `map<${commonType(keys)},${commonType(values)}>`;
		}
		case "mapOfArrays":
			return `map<${elementOf(t[0] as string)},${elementOf(t[1] as string)}>`;
		case "structOfPairs": {
			const fields: string[] = [];
			for (let i = 0; i + 1 < t.length; i += 2)
				fields.push(`${String(l[i])}:${t[i + 1]}`);
			return `struct<${fields.join(",")}>`;
		}
		case "structField": {
			const name = String(l[1]);
			const found = structFields(t[0] as string).find(([n]) => n === name);
			if (!found) throw new ExprError(`struct has no field ${name}`);
			return found[1];
		}
		case "castTarget":
			return normalizeType(String(l[1]));
		case "sumType":
			if (isInt(t[0] as string)) return "long";
			return baseOf(t[0] as string) === "decimal" ? "decimal" : "double";
		case "sumElement":
			return isInt(elementOf(t[0] as string)) ? "long" : "double";
		case "caseResult": {
			const results: string[] = [];
			for (let i = 1; i < t.length; i += 2) results.push(t[i] as string);
			if (t.length % 2 === 1) results.push(t[t.length - 1] as string);
			return commonType(results);
		}
		case "switchResult": {
			const results: string[] = [];
			for (let i = 2; i < t.length; i += 2) results.push(t[i] as string);
			if (t.length % 2 === 0) results.push(t[t.length - 1] as string);
			return commonType(results);
		}
		default:
			return ret;
	}
};

const asNode = (input: unknown): Node => {
	if (
		input !== null &&
		typeof input === "object" &&
		!Array.isArray(input) &&
		typeof (input as { type?: unknown }).type === "string"
	)
		return input as Node;
	return { type: "literal", value: input };
};

const columnMap = (columns: ColumnTypes) => {
	const map = new Map<string, string>();
	if (Array.isArray(columns))
		for (const c of columns) map.set(c.name, normalizeType(c.type));
	else for (const [name, type] of Object.entries(columns)) map.set(name, normalizeType(type));
	return map;
};

const literalType = (value: unknown): string => {
	if (value === null || value === undefined) return "null";
	if (typeof value === "string") return "string";
	if (typeof value === "boolean") return "boolean";
	if (typeof value === "bigint") return "long";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new ExprError("non-finite number literal");
		if (!Number.isInteger(value)) return "double";
		return Math.abs(value) <= 2147483647 ? "integer" : "long";
	}
	if (Array.isArray(value))
		return `array<${commonType(value.map(literalType))}>`;
	throw new ExprError("unsupported literal value");
};

const literalSql = (value: unknown, type: string): string => {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "string") return quoteString(value);
	if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
	if (typeof value === "bigint") return String(value);
	if (typeof value === "number")
		return type === "double" ? `CAST(${value} AS DOUBLE)` : String(value);
	if (Array.isArray(value)) {
		const itemType = elementOf(type);
		return `[${value.map((v) => literalSql(v, literalType(v) === "null" ? itemType : literalType(v))).join(", ")}]`;
	}
	throw new ExprError("unsupported literal value");
};

const compileLiteral = (node: Node): Piece => {
	const natural = literalType(node.value);
	if (node.dataType === undefined)
		return {
			sql: literalSql(node.value, natural),
			type: natural,
			kind: "scalar",
			literal: node.value,
		};
	const target = normalizeType(node.dataType);
	const raw =
		node.value === null || node.value === undefined
			? "NULL"
			: typeof node.value === "string"
				? quoteString(node.value)
				: literalSql(node.value, natural);
	return {
		sql: `CAST(${raw} AS ${toDuck(target)})`,
		type: target,
		kind: "scalar",
		literal: node.value,
	};
};

type Ctx = { columns: Map<string, string> };

const compileScalar = (input: unknown, ctx: Ctx): Piece => {
	const piece = compileNode(input, ctx);
	if (piece.kind !== "scalar")
		throw new ExprError("aggregate, window and generator calls cannot be nested here");
	return piece;
};

const bindArguments = (def: Def, raw: unknown): unknown[] => {
	if (raw === undefined || raw === null) return bindArguments(def, []);
	if (Array.isArray(raw)) return raw;
	if (typeof raw !== "object") throw new ExprError("arguments must be an array or an object");
	const named = raw as Record<string, unknown>;
	const known = new Set(def.args.map((a) => a.name));
	for (const key of Object.keys(named))
		if (!known.has(key))
			throw new ExprError(`${def.name} has no argument ${key}`);
	const out: unknown[] = [];
	for (const spec of def.args) {
		const value = named[spec.name];
		if (value === undefined) {
			if (!spec.optional)
				throw new ExprError(`${def.name} is missing argument ${spec.name}`);
			out.push(undefined);
			continue;
		}
		if (spec.variadic) {
			if (!Array.isArray(value))
				throw new ExprError(`${def.name} argument ${spec.name} must be an array`);
			out.push(...value);
			continue;
		}
		out.push(value);
	}
	while (out.length > 0 && out[out.length - 1] === undefined) out.pop();
	return out;
};

const orderSql = (spec: NonNullable<WindowSpec["orderBy"]>, ctx: Ctx) =>
	spec
		.map((o) => {
			const p = compileScalar(o.expression, ctx);
			const dir = o.direction === "desc" ? " DESC" : " ASC";
			const nulls = o.nulls === "first" ? " NULLS FIRST" : o.nulls === "last" ? " NULLS LAST" : "";
			return `${p.sql}${dir}${nulls}`;
		})
		.join(", ");

const boundSql = (b: WindowBound | undefined, fallback: string) => {
	if (b === undefined) return fallback;
	if (b === "unboundedPreceding") return "UNBOUNDED PRECEDING";
	if (b === "unboundedFollowing") return "UNBOUNDED FOLLOWING";
	if (b === "currentRow") return "CURRENT ROW";
	if ("preceding" in b && Number.isInteger(b.preceding) && b.preceding >= 0)
		return `${b.preceding} PRECEDING`;
	if ("following" in b && Number.isInteger(b.following) && b.following >= 0)
		return `${b.following} FOLLOWING`;
	throw new ExprError("invalid window frame bound");
};

const windowSql = (def: Def, spec: WindowSpec, ctx: Ctx) => {
	const parts: string[] = [];
	if (spec.partitionBy?.length)
		parts.push(`PARTITION BY ${spec.partitionBy.map((e) => compileScalar(e, ctx).sql).join(", ")}`);
	const hasOrder = (spec.orderBy?.length ?? 0) > 0;
	if (def.needsOrder && !hasOrder)
		throw new ExprError(`${def.name} requires a window ordering`);
	if (hasOrder) parts.push(`ORDER BY ${orderSql(spec.orderBy as NonNullable<WindowSpec["orderBy"]>, ctx)}`);
	const frame = spec.frame;
	if (frame && (frame.start !== undefined || frame.end !== undefined || frame.unit !== undefined)) {
		const unit = frame.unit === "range" ? "RANGE" : "ROWS";
		parts.push(`${unit} BETWEEN ${boundSql(frame.start, "UNBOUNDED PRECEDING")} AND ${boundSql(frame.end, "CURRENT ROW")}`);
	} else if (def.frame === "running") {
		if (!hasOrder) throw new ExprError(`${def.name} requires a window ordering`);
		parts.push("ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW");
	}
	return `OVER (${parts.join(" ")})`;
};

const compileCall = (node: Node, ctx: Ctx): Piece => {
	const id = node.expressionId;
	const def = id === undefined ? undefined : defs.get(id);
	if (!def) throw new ExprError(`unknown function ${id}`);
	const rawArgs = bindArguments(def, node.arguments);
	const required = def.args.filter((a) => !a.optional).length;
	const variadic = def.args.some((a) => a.variadic);
	if (rawArgs.length < required)
		throw new ExprError(`${def.name} needs at least ${required} arguments`);
	if (!variadic && rawArgs.length > def.args.length)
		throw new ExprError(`${def.name} takes at most ${def.args.length} arguments`);
	const pieces = rawArgs.map((raw, i) => {
		if (raw === undefined) return undefined;
		const last = def.args[def.args.length - 1] as ArgSpec;
		const spec = (def.args[i] ?? last) as ArgSpec;
		const piece = compileScalar(raw, ctx);
		if (spec.literal && piece.literal === undefined)
			throw new ExprError(`${def.name} argument ${spec.name} must be a literal`);
		if (!kindOk(spec.type, piece.type))
			throw new ExprError(`${def.name} argument ${spec.name} expects ${spec.type} but got ${piece.type}`);
		return piece;
	});
	const present = pieces.map((p, i) => ({ p, i })).filter((x) => x.p !== undefined);
	const sqls = present.map((x) => (x.p as Piece).sql);
	const types = present.map((x) => (x.p as Piece).type);
	const lits: unknown[] = [];
	for (const x of present) lits[x.i] = (x.p as Piece).literal;
	let over = "";
	let kind: Kind = def.kind;
	if (node.window !== undefined) {
		if (def.kind !== "aggregate" && def.kind !== "window")
			throw new ExprError(`${def.name} cannot be used with a window`);
		over = ` ${windowSql(def, node.window, ctx)}`;
		kind = "window";
	} else if (def.kind === "window") {
		throw new ExprError(`${def.name} requires a window`);
	}
	const built = def.sql(sqls, types, lits, over);
	const sql = def.overInside ? built : `${built}${over}`;
	const type = tokenReturn(def.ret, types, lits);
	return { sql, type, kind };
};

const compileCase = (node: Node, ctx: Ctx): Piece => {
	const branches = node.branches ?? [];
	if (branches.length === 0) throw new ExprError("case needs at least one branch");
	const whens = branches.map((b) => {
		const when = compileScalar(b.when, ctx);
		if (when.type !== "boolean" && when.type !== "null")
			throw new ExprError("case conditions must be boolean");
		return { when, result: compileScalar(b.result, ctx) };
	});
	const fallback = node.else === undefined ? undefined : compileScalar(node.else, ctx);
	const type = commonType([...whens.map((w) => w.result.type), ...(fallback ? [fallback.type] : [])]);
	const body = whens.map((w) => `WHEN ${w.when.sql} THEN ${w.result.sql}`).join(" ");
	return {
		sql: `(CASE ${body}${fallback ? ` ELSE ${fallback.sql}` : ""} END)`,
		type,
		kind: "scalar",
	};
};

function compileNode(input: unknown, ctx: Ctx): Piece {
	const node = asNode(input);
	switch (node.type) {
		case "column": {
			const name = node.columnName;
			const type = name === undefined ? undefined : ctx.columns.get(name);
			if (name === undefined || type === undefined)
				throw new ExprError(`unknown column ${name}`);
			return { sql: quoteIdent(name), type, kind: "scalar" };
		}
		case "literal":
			return compileLiteral(node);
		case "case":
			return compileCase(node, ctx);
		case "columnExpression":
			return compileCall(node, ctx);
		default:
			throw new ExprError(`unknown expression type ${node.type}`);
	}
}

export const compileExpression = (
	expr: ExprInput,
	columns: ColumnTypes = {},
): Compiled => {
	const { sql, type, kind } = compileNode(expr, { columns: columnMap(columns) });
	return { sql, type, kind };
};

export const functionCatalog = (): CatalogEntry[] =>
	[...defs.values()]
		.map((d) => ({
			name: d.name,
			category: d.category,
			kind: d.kind,
			args: d.args.map((a) => ({ ...a })),
			returns: d.ret,
			deterministic: d.deterministic,
			...(d.aliasOf ? { aliasOf: d.aliasOf } : {}),
		}))
		.sort((a, b) =>
			a.category === b.category
				? a.name.localeCompare(b.name)
				: a.category.localeCompare(b.category),
		);
