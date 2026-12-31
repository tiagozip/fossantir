type Tok = {
	k: "str" | "ident" | "qident" | "bident" | "num" | "ws" | "comment" | "punct" | "raw";
	t: string;
	v?: string;
};

export type Compiled =
	| { kind: "query"; sql: string }
	| { kind: "empty"; columns: string[]; target?: string }
	| { kind: "showColumns"; target: string }
	| {
			kind: "write";
			mode: WriteMode;
			target: string;
			columns?: string[];
			sql: string;
	  };

export type WriteMode = "create" | "replace" | "ignore" | "append" | "overwrite";

const punctuation = ["<=>", "::", "<=", ">=", "<>", "!=", "==", "||"];

const decodeEscapes = (body: string) => {
	let out = "";
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (c === "'" && body[i + 1] === "'") {
			out += "'";
			i++;
			continue;
		}
		if (c !== "\\" || i === body.length - 1) {
			out += c;
			continue;
		}
		const next = body[++i];
		if (next === "n") out += "\n";
		else if (next === "t") out += "\t";
		else if (next === "r") out += "\r";
		else if (next === "0") out += "\0";
		else out += next;
	}
	return out;
};

const emitString = (value: string) => {
	if (!/[\\\n\r\t\0]/.test(value)) return `'${value.replaceAll("'", "''")}'`;
	const escaped = value
		.replaceAll("\\", "\\\\")
		.replaceAll("'", "''")
		.replaceAll("\n", "\\n")
		.replaceAll("\r", "\\r")
		.replaceAll("\t", "\\t")
		.replaceAll("\0", "");
	return `E'${escaped}'`;
};

const tokenize = (sql: string) => {
	const tokens: Tok[] = [];
	let i = 0;
	while (i < sql.length) {
		const c = sql[i];
		const rest = sql.slice(i);
		if (/\s/.test(c)) {
			const m = /^\s+/.exec(rest) as RegExpExecArray;
			tokens.push({ k: "ws", t: m[0] });
			i += m[0].length;
			continue;
		}
		if (rest.startsWith("--")) {
			const end = sql.indexOf("\n", i);
			const stop = end === -1 ? sql.length : end;
			tokens.push({ k: "comment", t: sql.slice(i, stop) });
			i = stop;
			continue;
		}
		if (rest.startsWith("/*")) {
			const end = sql.indexOf("*/", i + 2);
			const stop = end === -1 ? sql.length : end + 2;
			tokens.push({ k: "comment", t: sql.slice(i, stop) });
			i = stop;
			continue;
		}
		if (c === "'") {
			let j = i + 1;
			while (j < sql.length) {
				if (sql[j] === "\\") {
					j += 2;
					continue;
				}
				if (sql[j] === "'") {
					if (sql[j + 1] === "'") {
						j += 2;
						continue;
					}
					break;
				}
				j++;
			}
			const raw = sql.slice(i, Math.min(j + 1, sql.length));
			tokens.push({ k: "str", t: raw, v: decodeEscapes(raw.slice(1, -1)) });
			i += raw.length;
			continue;
		}
		if (c === "`" || c === '"') {
			let j = i + 1;
			while (j < sql.length) {
				if (sql[j] === c) {
					if (sql[j + 1] === c) {
						j += 2;
						continue;
					}
					break;
				}
				j++;
			}
			const raw = sql.slice(i, Math.min(j + 1, sql.length));
			tokens.push({
				k: c === "`" ? "bident" : "qident",
				t: raw,
				v: raw.slice(1, -1).replaceAll(c + c, c),
			});
			i += raw.length;
			continue;
		}
		const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:BD|[LSYDF])?(?![A-Za-z0-9_])/.exec(
			rest,
		);
		if (num) {
			tokens.push({ k: "num", t: num[0].replace(/(?:BD|[LSYDF])$/, "") });
			i += num[0].length;
			continue;
		}
		const ident = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(rest);
		if (ident) {
			tokens.push({ k: "ident", t: ident[0] });
			i += ident[0].length;
			continue;
		}
		const multi = punctuation.find((p) => rest.startsWith(p));
		tokens.push({ k: "punct", t: multi ?? c });
		i += multi?.length ?? 1;
	}
	return tokens;
};

const stringify = (tokens: Tok[]) =>
	tokens
		.map((tok) => {
			if (tok.k === "str") return emitString(tok.v ?? "");
			if (tok.k === "bident")
				return `"${(tok.v ?? "").replaceAll('"', '""')}"`;
			return tok.t;
		})
		.join("");

const raw = (t: string): Tok => ({ k: "raw", t });
const word = (tok: Tok | undefined, name: string) =>
	tok?.k === "ident" && tok.t.toLowerCase() === name;
const significant = (tokens: Tok[]) =>
	tokens.filter((tok) => tok.k !== "ws" && tok.k !== "comment");
const next = (tokens: Tok[], from: number) => {
	let i = from;
	while (i < tokens.length && ["ws", "comment"].includes(tokens[i].k)) i++;
	return i;
};

const matching = (tokens: Tok[], open: number) => {
	let depth = 0;
	for (let i = open; i < tokens.length; i++) {
		if (tokens[i].k !== "punct") continue;
		if (tokens[i].t === "(") depth++;
		if (tokens[i].t === ")" && --depth === 0) return i;
	}
	return -1;
};

const splitTop = (tokens: Tok[], separator: string) => {
	const parts: Tok[][] = [[]];
	let depth = 0;
	for (const tok of tokens) {
		if (tok.k === "punct" && (tok.t === "(" || tok.t === "[")) depth++;
		if (tok.k === "punct" && (tok.t === ")" || tok.t === "]")) depth--;
		if (depth === 0 && tok.k === "punct" && tok.t === separator) {
			parts.push([]);
			continue;
		}
		parts[parts.length - 1].push(tok);
	}
	return parts;
};

const trimWs = (tokens: Tok[]) => {
	let start = 0;
	let end = tokens.length;
	while (start < end && ["ws", "comment"].includes(tokens[start].k)) start++;
	while (end > start && ["ws", "comment"].includes(tokens[end - 1].k)) end--;
	return tokens.slice(start, end);
};

const literal = (arg: Tok[]) => {
	const sig = significant(arg);
	return sig.length === 1 && sig[0].k === "str" ? sig[0] : undefined;
};

const integerLiteral = (arg: Tok[]) => {
	const sig = significant(arg);
	if (sig.length === 1 && sig[0].k === "num" && /^\d+$/.test(sig[0].t))
		return Number(sig[0].t);
	if (
		sig.length === 2 &&
		sig[0].t === "-" &&
		sig[1].k === "num" &&
		/^\d+$/.test(sig[1].t)
	)
		return -Number(sig[1].t);
	return undefined;
};

const typeNames: Record<string, string> = {
	string: "VARCHAR",
	long: "BIGINT",
	short: "SMALLINT",
	byte: "TINYINT",
	binary: "BLOB",
};

const mapType = (tokens: Tok[]): string => {
	const out: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		if (word(tok, "array")) {
			const open = next(tokens, i + 1);
			if (tokens[open]?.t === "<") {
				let depth = 0;
				let close = open;
				for (; close < tokens.length; close++) {
					if (tokens[close].t === "<") depth++;
					if (tokens[close].t === ">" && --depth === 0) break;
				}
				out.push(`${mapType(tokens.slice(open + 1, close))}[]`);
				i = close;
				continue;
			}
		}
		out.push(
			tok.k === "ident" ? (typeNames[tok.t.toLowerCase()] ?? tok.t) : tok.t,
		);
	}
	return out.join("").trim();
};

const strftimeFormat = (pattern: string) => {
	let out = "";
	for (let i = 0; i < pattern.length; ) {
		const c = pattern[i];
		if (c === "'") {
			if (pattern[i + 1] === "'") {
				out += "'";
				i += 2;
				continue;
			}
			const end = pattern.indexOf("'", i + 1);
			const stop = end === -1 ? pattern.length : end;
			out += pattern.slice(i + 1, stop).replaceAll("%", "%%");
			i = stop + 1;
			continue;
		}
		if (!/[A-Za-z]/.test(c)) {
			out += c === "%" ? "%%" : c;
			i++;
			continue;
		}
		let n = 1;
		while (pattern[i + n] === c) n++;
		i += n;
		const pad = (one: string, two: string) => (n === 1 ? one : two);
		if (c === "y") out += n === 2 ? "%y" : "%Y";
		else if (c === "M") out += n === 1 ? "%-m" : n === 2 ? "%m" : n === 3 ? "%b" : "%B";
		else if (c === "d") out += pad("%-d", "%d");
		else if (c === "D") out += "%j";
		else if (c === "H") out += pad("%-H", "%H");
		else if (c === "h") out += pad("%-I", "%I");
		else if (c === "m") out += pad("%-M", "%M");
		else if (c === "s") out += pad("%-S", "%S");
		else if (c === "S") out += n <= 3 ? "%g" : "%f";
		else if (c === "a") out += "%p";
		else if (c === "E") out += n <= 3 ? "%a" : "%A";
		else if (c === "u") out += "%u";
		else if (c === "Z" || c === "z" || c === "X") out += "%z";
		else out += c.repeat(n);
	}
	return out;
};

const formatArg = (arg: Tok[]) => {
	const lit = literal(arg);
	return lit ? emitString(strftimeFormat(lit.v ?? "")) : stringify(arg);
};

type Transform = (args: Tok[][]) => {
	out: string;
	filter?: Tok[];
} | undefined;

const text = (arg: Tok[]) => stringify(trimWs(arg));

const rename = (name: string): Transform => (args) => ({
	out: `${name}(${args.map(text).join(", ")})`,
});

const castFunction = (type: string): Transform => (args) =>
	args.length === 1 ? { out: `try_cast(${text(args[0])} AS ${type})` } : undefined;

const transforms: Record<string, Transform> = {
	nvl: rename("coalesce"),
	ifnull: rename("coalesce"),
	nvl2: (args) =>
		args.length === 3
			? {
					out: `(CASE WHEN ${text(args[0])} IS NOT NULL THEN ${text(args[1])} ELSE ${text(args[2])} END)`,
				}
			: undefined,
	isnull: (args) =>
		args.length === 1 ? { out: `(${text(args[0])} IS NULL)` } : undefined,
	isnotnull: (args) =>
		args.length === 1 ? { out: `(${text(args[0])} IS NOT NULL)` } : undefined,
	size: rename("len"),
	cardinality: rename("len"),
	array_contains: rename("list_contains"),
	array_distinct: rename("list_distinct"),
	sort_array: rename("list_sort"),
	array_join: rename("array_to_string"),
	array: rename("list_value"),
	split: rename("string_split_regex"),
	explode: rename("unnest"),
	explode_outer: rename("unnest"),
	rand: rename("random"),
	collect_list: (args) =>
		args.length === 1
			? { out: `list(${text(args[0])})`, filter: args[0] }
			: undefined,
	collect_set: (args) =>
		args.length === 1
			? { out: `list(DISTINCT ${text(args[0])})`, filter: args[0] }
			: undefined,
	percentile_approx: (args) =>
		args.length >= 2
			? { out: `quantile_disc(${text(args[0])}, ${text(args[1])})` }
			: undefined,
	approx_percentile: (args) =>
		args.length >= 2
			? { out: `quantile_disc(${text(args[0])}, ${text(args[1])})` }
			: undefined,
	date_format: (args) =>
		args.length === 2
			? {
					out: `strftime(try_cast(${text(args[0])} AS TIMESTAMP), ${formatArg(args[1])})`,
				}
			: undefined,
	to_date: (args) => {
		if (args.length === 1)
			return { out: `try_cast(${text(args[0])} AS DATE)` };
		if (args.length === 2)
			return {
				out: `try_cast(try_strptime(${text(args[0])}, ${formatArg(args[1])}) AS DATE)`,
			};
		return undefined;
	},
	to_timestamp: (args) => {
		if (args.length === 1)
			return { out: `try_cast(${text(args[0])} AS TIMESTAMP)` };
		if (args.length === 2)
			return {
				out: `try_strptime(${text(args[0])}, ${formatArg(args[1])})`,
			};
		return undefined;
	},
	datediff: (args) =>
		args.length === 2
			? {
					out: `date_diff('day', try_cast(${text(args[1])} AS DATE), try_cast(${text(args[0])} AS DATE))`,
				}
			: undefined,
	date_add: (args) =>
		args.length === 2
			? {
					out: `(try_cast(${text(args[0])} AS DATE) + CAST(${text(args[1])} AS INTEGER))`,
				}
			: undefined,
	date_sub: (args) =>
		args.length === 2
			? {
					out: `(try_cast(${text(args[0])} AS DATE) - CAST(${text(args[1])} AS INTEGER))`,
				}
			: undefined,
	regexp_extract: (args) =>
		args.length === 2
			? { out: `regexp_extract(${text(args[0])}, ${text(args[1])}, 1)` }
			: undefined,
	regexp_replace: (args) => {
		if (args.length !== 3) return undefined;
		const replacement = literal(args[2]);
		const rep = replacement
			? emitString((replacement.v ?? "").replace(/\$(\d+)/g, "\\$1"))
			: text(args[2]);
		return {
			out: `regexp_replace(${text(args[0])}, ${text(args[1])}, ${rep}, 'g')`,
		};
	},
	substring_index: (args) => {
		if (args.length !== 3) return undefined;
		const count = integerLiteral(args[2]);
		if (count === undefined) return undefined;
		const parts = `string_split(${text(args[0])}, ${text(args[1])})`;
		if (count === 0) return { out: "''" };
		const slice =
			count > 0
				? `list_slice(${parts}, 1, ${count})`
				: `list_slice(${parts}, ${count}, -1)`;
		return { out: `array_to_string(${slice}, ${text(args[1])})` };
	},
	map: (args) => {
		if (args.length % 2 !== 0) return undefined;
		const keys = args.filter((_, i) => i % 2 === 0).map(text);
		const values = args.filter((_, i) => i % 2 === 1).map(text);
		return { out: `map([${keys.join(", ")}], [${values.join(", ")}])` };
	},
	element_at: (args) =>
		args.length === 2
			? { out: `(${text(args[0])})[${text(args[1])}]` }
			: undefined,
	named_struct: (args) => {
		if (args.length === 0 || args.length % 2 !== 0) return undefined;
		const fields: string[] = [];
		for (let i = 0; i < args.length; i += 2) {
			const key = literal(args[i]);
			if (!key) return undefined;
			fields.push(
				`"${(key.v ?? "").replaceAll('"', '""')}" := ${text(args[i + 1])}`,
			);
		}
		return { out: `struct_pack(${fields.join(", ")})` };
	},
	struct: (args) => {
		const fields = args.map((arg, i) => {
			const body = trimWs(arg);
			const name =
				body.length === 1 && ["ident", "bident", "qident"].includes(body[0].k)
					? stringify(body)
					: `col${i + 1}`;
			return `${name} := ${text(arg)}`;
		});
		return fields.length
			? { out: `struct_pack(${fields.join(", ")})` }
			: undefined;
	},
	rlike: (args) =>
		args.length === 2
			? { out: `regexp_matches(${text(args[0])}, ${text(args[1])})` }
			: undefined,
	regexp_like: (args) =>
		args.length === 2
			? { out: `regexp_matches(${text(args[0])}, ${text(args[1])})` }
			: undefined,
	from_unixtime: (args) => {
		if (args.length < 1 || args.length > 2) return undefined;
		const format = args[1] ? formatArg(args[1]) : "'%Y-%m-%d %H:%M:%S'";
		return {
			out: `strftime(to_timestamp(try_cast(${text(args[0])} AS DOUBLE)), ${format})`,
		};
	},
	unix_timestamp: (args) => {
		if (args.length === 0)
			return { out: "CAST(epoch(current_timestamp) AS BIGINT)" };
		if (args.length === 1)
			return {
				out: `CAST(epoch(try_cast(${text(args[0])} AS TIMESTAMP)) AS BIGINT)`,
			};
		if (args.length === 2)
			return {
				out: `CAST(epoch(try_strptime(${text(args[0])}, ${formatArg(args[1])})) AS BIGINT)`,
			};
		return undefined;
	},
	add_months: (args) =>
		args.length === 2
			? {
					out: `CAST(try_cast(${text(args[0])} AS DATE) + to_months(CAST(${text(args[1])} AS INTEGER)) AS DATE)`,
				}
			: undefined,
	dayofweek: (args) =>
		args.length === 1
			? { out: `(dayofweek(try_cast(${text(args[0])} AS DATE)) + 1)` }
			: undefined,
	weekofyear: (args) =>
		args.length === 1
			? { out: `weekofyear(try_cast(${text(args[0])} AS DATE))` }
			: undefined,
	trunc: (args) => {
		if (args.length !== 2) return undefined;
		const unit = literal(args[1]);
		if (!unit) return undefined;
		const units: Record<string, string> = {
			year: "year",
			yyyy: "year",
			yy: "year",
			quarter: "quarter",
			month: "month",
			mon: "month",
			mm: "month",
			week: "week",
		};
		const mapped = units[(unit.v ?? "").toLowerCase()];
		if (!mapped) return { out: "NULL" };
		return {
			out: `CAST(date_trunc('${mapped}', try_cast(${text(args[0])} AS DATE)) AS DATE)`,
		};
	},
	locate: (args) =>
		args.length === 2
			? { out: `instr(${text(args[1])}, ${text(args[0])})` }
			: undefined,
	get_json_object: rename("json_extract_string"),
	nanvl: (args) =>
		args.length === 2
			? {
					out: `(CASE WHEN isnan(${text(args[0])}) THEN ${text(args[1])} ELSE ${text(args[0])} END)`,
				}
			: undefined,
	array_position: (args) =>
		args.length === 2
			? {
					out: `coalesce(list_position(${text(args[0])}, ${text(args[1])}), 0)`,
				}
			: undefined,
	array_union: (args) =>
		args.length === 2
			? {
					out: `list_distinct(list_concat(${text(args[0])}, ${text(args[1])}))`,
				}
			: undefined,
	array_intersect: rename("list_intersect"),
	array_except: (args) =>
		args.length === 2
			? {
					out: `list_distinct(list_filter(${text(args[0])}, lambda spark_x: NOT list_contains(${text(args[1])}, spark_x)))`,
				}
			: undefined,
	array_max: rename("list_max"),
	array_min: rename("list_min"),
	initcap: (args) =>
		args.length === 1
			? {
					out: `array_to_string(list_transform(string_split(lower(${text(args[0])}), ' '), lambda spark_w: upper(left(spark_w, 1)) || substr(spark_w, 2)), ' ')`,
				}
			: undefined,
	string: castFunction("VARCHAR"),
	long: castFunction("BIGINT"),
	bigint: castFunction("BIGINT"),
	int: castFunction("INTEGER"),
	double: castFunction("DOUBLE"),
	float: castFunction("FLOAT"),
	boolean: castFunction("BOOLEAN"),
};

const castTransform = (args: Tok[]) => {
	let depth = 0;
	let at = -1;
	for (let i = 0; i < args.length; i++) {
		const tok = args[i];
		if (tok.k === "punct" && tok.t === "(") depth++;
		if (tok.k === "punct" && tok.t === ")") depth--;
		if (depth === 0 && word(tok, "as")) at = i;
	}
	if (at === -1) return undefined;
	return `try_cast(${stringify(trimWs(args.slice(0, at)))} AS ${mapType(trimWs(args.slice(at + 1)))})`;
};

const rewriteCalls = (tokens: Tok[]): Tok[] => {
	const out: Tok[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		const prev = out.filter((t) => t.k !== "ws" && t.k !== "comment").at(-1);
		const open = next(tokens, i + 1);
		const callable =
			tok.k === "ident" &&
			tokens[open]?.t === "(" &&
			tokens[open].k === "punct" &&
			!(prev?.k === "punct" && prev.t === ".");
		if (!callable) {
			out.push(tok);
			continue;
		}
		const close = matching(tokens, open);
		if (close === -1) {
			out.push(tok);
			continue;
		}
		const inner = rewriteCalls(tokens.slice(open + 1, close));
		const name = tok.t.toLowerCase();
		if (name === "cast") {
			const rewritten = castTransform(inner);
			if (rewritten) {
				out.push(raw(rewritten));
				i = close;
				continue;
			}
		}
		const transform = transforms[name];
		const result = transform?.(splitTop(inner, ","));
		if (!result) {
			out.push(tok, ...tokens.slice(i + 1, open), tokens[open], ...inner, tokens[close]);
			i = close;
			continue;
		}
		out.push(raw(result.out));
		i = close;
		if (!result.filter) continue;
		const after = tokens[next(tokens, i + 1)];
		if (word(after, "filter")) continue;
		out.push(raw(` FILTER (WHERE (${text(result.filter)}) IS NOT NULL)`));
	}
	return out;
};

const rewriteOperators = (tokens: Tok[]) =>
	tokens.map((tok, i) => {
		if (tok.k === "punct" && tok.t === "<=>") return raw(" IS NOT DISTINCT FROM ");
		if (tok.k === "punct" && tok.t === "::") return tok;
		if (word(tok, "div") && tokens[i - 1]?.k === "ws" && tokens[i + 1]?.k === "ws")
			return raw("//");
		if (
			(word(tok, "rlike") || word(tok, "regexp")) &&
			tokens[i - 1]?.k === "ws" &&
			tokens[i + 1]?.k === "ws"
		)
			return raw(word(tokens[i - 2], "not") ? "!~" : "~");
		if (
			word(tok, "not") &&
			tokens[i + 1]?.k === "ws" &&
			(word(tokens[i + 2], "rlike") || word(tokens[i + 2], "regexp"))
		)
			return raw("");
		return tok;
	});

const rewriteCastOperator = (tokens: Tok[]) => {
	const out: Tok[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		out.push(tok);
		if (tok.k !== "punct" || tok.t !== "::") continue;
		const target = tokens[next(tokens, i + 1)];
		if (target?.k !== "ident") continue;
		out.push(raw(typeNames[target.t.toLowerCase()] ?? target.t));
		i = next(tokens, i + 1);
	}
	return out;
};

const reserved = new Set([
	"where",
	"group",
	"order",
	"limit",
	"lateral",
	"join",
	"left",
	"right",
	"inner",
	"cross",
	"full",
	"on",
	"having",
	"union",
	"except",
	"intersect",
	"sort",
	"cluster",
	"distribute",
	"window",
	"qualify",
]);

const rewriteLateralViews = (tokens: Tok[]) => {
	const out: Tok[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const view = next(tokens, i + 1);
		if (!word(tokens[i], "lateral") || !word(tokens[view], "view")) {
			out.push(tokens[i]);
			continue;
		}
		let at = next(tokens, view + 1);
		const outer = word(tokens[at], "outer");
		if (outer) at = next(tokens, at + 1);
		const fn = tokens[at];
		const open = next(tokens, at + 1);
		const close = tokens[open]?.t === "(" ? matching(tokens, open) : -1;
		const generator = fn?.t.toLowerCase();
		if (
			fn?.k !== "ident" ||
			close === -1 ||
			!["explode", "explode_outer", "posexplode", "posexplode_outer"].includes(
				generator,
			)
		) {
			out.push(tokens[i]);
			continue;
		}
		const aliasAt = next(tokens, close + 1);
		const alias = tokens[aliasAt];
		if (alias?.k !== "ident" && alias?.k !== "bident" && alias?.k !== "qident") {
			out.push(tokens[i]);
			continue;
		}
		let cursor = next(tokens, aliasAt + 1);
		const hasAs = word(tokens[cursor], "as");
		if (hasAs) cursor = next(tokens, cursor + 1);
		const positional = generator.startsWith("posexplode");
		const wanted = positional ? 2 : 1;
		const names: string[] = [];
		let end = aliasAt;
		while (names.length < wanted) {
			const col = tokens[cursor];
			const nameLike =
				col?.k === "bident" ||
				col?.k === "qident" ||
				(col?.k === "ident" && (hasAs || !reserved.has(col.t.toLowerCase())));
			if (!nameLike) break;
			names.push(stringify([col]));
			end = cursor;
			const comma = next(tokens, cursor + 1);
			if (tokens[comma]?.t !== "," || names.length === wanted) break;
			cursor = next(tokens, comma + 1);
		}
		const expr = rewriteCalls(
			rewriteCastOperator(trimWs(tokens.slice(open + 1, close))),
		);
		const cols = names.length === wanted ? names : positional ? ["pos", "col"] : ["col"];
		const select = positional
			? `SELECT unnest(range(len(${text(expr)}))) AS ${cols[0]}, unnest(${text(expr)}) AS ${cols[1]}`
			: `SELECT unnest(${text(expr)}) AS ${cols[0]}`;
		const left = outer || generator.endsWith("_outer");
		out.push(
			raw(
				`${left ? "LEFT" : "CROSS"} JOIN LATERAL (${select}) AS ${stringify([alias])}${left ? " ON TRUE" : ""} `,
			),
		);
		i = names.length === wanted ? end : aliasAt;
	}
	return out;
};

const rewriteClauses = (tokens: Tok[]) => {
	const out: Tok[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		const at = next(tokens, i + 1);
		const second = tokens[at];
		if (word(tok, "limit") && word(second, "all")) {
			i = at;
			continue;
		}
		if (
			(word(tok, "sort") || word(tok, "cluster")) &&
			word(second, "by")
		) {
			out.push(raw("ORDER BY"));
			i = at;
			continue;
		}
		if (word(tok, "distribute") && word(second, "by")) {
			let depth = 0;
			let j = at + 1;
			for (; j < tokens.length; j++) {
				const t = tokens[j];
				if (t.t === "(") depth++;
				if (t.t === ")") {
					if (depth === 0) break;
					depth--;
				}
				if (
					depth === 0 &&
					["sort", "order", "limit", "cluster", "union", "except", "intersect"].some(
						(w) => word(t, w),
					)
				)
					break;
			}
			i = j - 1;
			continue;
		}
		out.push(tok);
	}
	return out;
};

const rewriteExpression = (tokens: Tok[]) =>
	rewriteCalls(
		rewriteCastOperator(
			rewriteOperators(rewriteClauses(rewriteLateralViews(tokens))),
		),
	);

const splitStatements = (tokens: Tok[]) => {
	const statements: Tok[][] = [[]];
	let depth = 0;
	for (const tok of tokens) {
		if (tok.k === "punct" && tok.t === "(") depth++;
		if (tok.k === "punct" && tok.t === ")") depth--;
		if (depth === 0 && tok.k === "punct" && tok.t === ";") {
			statements.push([]);
			continue;
		}
		statements[statements.length - 1].push(tok);
	}
	return statements
		.map(trimWs)
		.filter((statement) => significant(statement).length > 0);
};

type View = { name: string; columns: string; body: string };

const parseView = (statement: Tok[]): View | undefined => {
	const sig = significant(statement);
	let i = 0;
	if (!word(sig[i++], "create")) return undefined;
	if (word(sig[i], "or") && word(sig[i + 1], "replace")) i += 2;
	if (word(sig[i], "global")) i++;
	if (!word(sig[i], "temp") && !word(sig[i], "temporary")) return undefined;
	i++;
	if (!word(sig[i++], "view")) return undefined;
	if (word(sig[i], "if") && word(sig[i + 1], "not") && word(sig[i + 2], "exists"))
		i += 3;
	const nameTok = sig[i++];
	if (!nameTok || !["ident", "bident", "qident"].includes(nameTok.k))
		throw new Error("create view needs a name");
	let columns = "";
	if (sig[i]?.t === "(") {
		const close = matching(sig, i);
		columns = stringify(sig.slice(i, close + 1));
		i = close + 1;
	}
	if (!word(sig[i], "as")) throw new Error("only CREATE TEMPORARY VIEW ... AS is supported");
	const bodyStart = statement.indexOf(sig[i]) + 1;
	return {
		name: stringify([nameTok.k === "ident" ? nameTok : { ...nameTok, k: "bident" }]),
		columns,
		body: stringify(rewriteExpression(trimWs(statement.slice(bodyStart)))),
	};
};

const tableTarget = (tokens: Tok[]) =>
	tokens
		.map((tok) => (tok.k === "str" || tok.k === "bident" || tok.k === "qident" ? (tok.v ?? "") : tok.t))
		.join("")
		.trim();

const specialStatement = (statement: Tok[]): Compiled | undefined => {
	const sig = significant(statement);
	const head = sig[0]?.t.toLowerCase();
	if (head === "analyze") {
		const target = tableTarget(
			sig.slice(sig.findIndex((t) => word(t, "table")) + 1).filter(
				(_, idx, all) => {
					const stop = all.findIndex((t) => word(t, "compute"));
					return stop === -1 || idx < stop;
				},
			),
		);
		return { kind: "empty", columns: [], target };
	}
	if (head === "refresh" || head === "cache" || head === "uncache")
		return { kind: "empty", columns: [] };
	if (head === "show" && word(sig[1], "columns")) {
		const from = sig.findIndex((t, idx) => idx > 1 && (word(t, "in") || word(t, "from")));
		if (from === -1) throw new Error("SHOW COLUMNS needs a table");
		return { kind: "showColumns", target: tableTarget([sig[from + 1]]) };
	}
	if (head === "show" && word(sig[1], "partitions"))
		return {
			kind: "empty",
			columns: ["partition"],
			target: tableTarget(sig.slice(2, 3)),
		};
	return undefined;
};

type Write = { mode: WriteMode; target: string; columns?: string[]; body: Tok[] };

const nameKinds = ["ident", "bident", "qident"];

const readName = (sig: Tok[], start: number) => {
	let i = start;
	const parts: Tok[] = [];
	while (nameKinds.includes(sig[i]?.k) || (sig[i]?.k === "punct" && sig[i].t === ".")) {
		if (parts.length && sig[i].k !== "punct" && parts.at(-1)?.k !== "punct") break;
		parts.push(sig[i++]);
	}
	if (!parts.length) throw new Error("the write statement needs a table name");
	return { target: tableTarget(parts), next: i };
};

const parseWrite = (statement: Tok[]): Write | undefined => {
	const sig = significant(statement);
	const bodyFrom = (at: number) => trimWs(statement.slice(statement.indexOf(sig[at])));
	if (word(sig[0], "insert")) {
		let i = 1;
		const overwrite = word(sig[i], "overwrite");
		if (!overwrite && !word(sig[i], "into")) throw new Error("INSERT needs INTO or OVERWRITE");
		i++;
		if (word(sig[i], "table")) i++;
		const { target, next } = readName(sig, i);
		i = next;
		if (word(sig[i], "partition") && sig[i + 1]?.t === "(") i = matching(sig, i + 1) + 1;
		let columns: string[] | undefined;
		if (sig[i]?.t === "(" && !word(sig[i + 1], "select") && !word(sig[i + 1], "with")) {
			const close = matching(sig, i);
			columns = splitTop(sig.slice(i + 1, close), ",").map((part) => tableTarget(significant(part)));
			i = close + 1;
		}
		if (!sig[i]) throw new Error("INSERT needs a query or VALUES");
		return { mode: overwrite ? "overwrite" : "append", target, columns, body: bodyFrom(i) };
	}
	if (word(sig[0], "delete")) {
		if (!word(sig[1], "from")) throw new Error("DELETE needs FROM");
		const { target, next } = readName(sig, 2);
		const nameText = stringify(sig.slice(2, next));
		if (sig[next] && !word(sig[next], "where"))
			throw new Error("DELETE only takes a WHERE clause");
		const condition = sig[next] ? stringify(trimWs(statement.slice(statement.indexOf(sig[next]) + 1))) : "true";
		return {
			mode: "overwrite",
			target,
			body: tokenize(`SELECT * FROM ${nameText} WHERE NOT coalesce((${condition}), false)`),
		};
	}
	if (!word(sig[0], "create")) return undefined;
	let i = 1;
	const replace = word(sig[i], "or") && word(sig[i + 1], "replace");
	if (replace) i += 2;
	if (!word(sig[i], "table")) return undefined;
	i++;
	const ignore = word(sig[i], "if") && word(sig[i + 1], "not") && word(sig[i + 2], "exists");
	if (ignore) i += 3;
	const { target, next } = readName(sig, i);
	i = next;
	while (sig[i] && !word(sig[i], "as")) {
		if (sig[i].t === "(") {
			i = matching(sig, i) + 1;
			continue;
		}
		i++;
	}
	if (!sig[i + 1]) throw new Error("only CREATE TABLE ... AS SELECT is supported");
	return { mode: replace ? "replace" : ignore ? "ignore" : "create", target, body: bodyFrom(i + 1) };
};

const withViews = (views: View[], body: Tok[]) => {
	if (views.length === 0) return stringify(body);
	const ctes = views
		.map((view) => `${view.name}${view.columns ? ` ${view.columns}` : ""} AS (${view.body})`)
		.join(", ");
	const sig = significant(body);
	if (word(sig[0], "with")) {
		const withAt = body.indexOf(sig[0]);
		const recursive = word(sig[1], "recursive");
		const afterWith = recursive ? body.indexOf(sig[1]) + 1 : withAt + 1;
		return `WITH ${recursive ? "RECURSIVE " : ""}${ctes}, ${stringify(body.slice(afterWith)).trimStart()}`;
	}
	return `WITH ${ctes} ${stringify(body)}`;
};

export const compileSpark = (input: string): Compiled => {
	const statements = splitStatements(tokenize(input));
	if (statements.length === 0) throw new Error("empty query");
	const views: View[] = [];
	for (const statement of statements.slice(0, -1)) {
		const view = parseView(statement);
		if (!view) throw new Error("only the last statement may return rows");
		views.push(view);
	}
	const last = statements.at(-1) as Tok[];
	const lastView = parseView(last);
	if (lastView) return { kind: "empty", columns: [] };
	const write = parseWrite(last);
	if (write) {
		return {
			kind: "write",
			mode: write.mode,
			target: write.target,
			columns: write.columns,
			sql: withViews(views, rewriteExpression(write.body)),
		};
	}
	const special = specialStatement(last);
	if (special) return special;
	return { kind: "query", sql: withViews(views, rewriteExpression(last)) };
};
