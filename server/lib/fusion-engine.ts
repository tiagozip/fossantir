import { join } from "path";
import { coreNamespace } from "./fusion-functions";
import { rowsOfLookup, sourceIdentifierOfLookup } from "./fusion-sources";

const chunk = join(
	import.meta.dir,
	"..",
	"..",
	"bundles",
	"frontend",
	"ef28f9444ddd38214743f253769427c83327272397f7b4f2bf4b71d08da79316.js",
);

type Library = {
	DocumentStateOps: { fromJSON: (json: unknown) => LibraryState };
	DocumentStateOperationOps: {
		fromJSON: (json: unknown) => {
			apply: (state: LibraryState) => LibraryState;
		};
	};
};

export type LibraryState = {
	toJSON: () => StateJson;
	getSheetState: (id: string) => SheetState | undefined;
};

type LibraryCell = {
	typeName: string;
	value?: string;
	expression?: { toJSON: () => Expression };
};

type SheetState = {
	cells: {
		keys: string[];
		get: (
			row: string,
		) => { get: (col: string) => LibraryCell | undefined } | undefined;
	};
};

export type StateJson = {
	sheets: Record<
		string,
		{
			name: string;
			rows: Record<string, unknown>;
			columns: Record<string, unknown>;
		}
	>;
	sheetOrdering: Record<string, number>;
	[key: string]: unknown;
};

export type Expression = {
	type: string;
	[key: string]: unknown;
};

export type EvalResult = { type: string; [key: string]: unknown };

let library: Library | undefined;
let failed = false;

const cut = (text: string, id: string) => {
	const start = text.indexOf(`${id}:function(`);
	if (start < 0) return undefined;
	const length = text.slice(start + 10).search(/\},\d{4,7}:function\(/);
	return text.slice(start, start + 10 + length + 1);
};

export const loadLibrary = async () => {
	if (library) return library;
	if (failed) return undefined;
	try {
		const text = await Bun.file(chunk).text();
		const source = cut(text, "271620");
		if (!source) throw new Error("fusion model module not found");
		const factory = new Function(`return ({${source}})["271620"]`)();
		const module = { exports: {} as Record<string, unknown> };
		const require = Object.assign(() => ({}), {
			d: (target: object, defs: Record<string, () => unknown>) => {
				for (const key of Object.keys(defs))
					Object.defineProperty(target, key, {
						enumerable: true,
						get: defs[key],
					});
			},
			r: (target: object) =>
				Object.defineProperty(target, "__esModule", { value: true }),
			n: (value: unknown) => () => value,
			g: globalThis,
			o: (target: object, key: string) => Object.hasOwn(target, key),
		});
		factory(module, module.exports, require);
		library = module.exports as unknown as Library;
		return library;
	} catch (error) {
		failed = true;
		console.log(`[fusion] engine unavailable: ${(error as Error).message}`);
		return undefined;
	}
};

export const fromJson = (lib: Library, json: unknown) =>
	lib.DocumentStateOps.fromJSON(json);

export const applyOperations = (
	lib: Library,
	state: LibraryState,
	operations: unknown[],
) => {
	let next = state;
	for (const operation of operations)
		next = lib.DocumentStateOperationOps.fromJSON(operation).apply(next);
	return next;
};

export const errorText = (error: unknown) => {
	const raw = error as { SNa?: string; message?: string };
	return raw?.SNa ?? raw?.message ?? String(error);
};

class FormulaError extends Error {}

type Scalar = number | string | boolean | null;
type Matrix = { matrix: Value[][]; spill?: true };
type TaggedValue = { tagged: true; value: Scalar; tags: string[] };
type Value = Scalar | Matrix | TaggedValue;

const isTagged = (value: Value): value is TaggedValue =>
	typeof value === "object" && value !== null && "tagged" in value;

const isMatrix = (value: Value): value is Matrix =>
	typeof value === "object" && value !== null && "matrix" in value;

const numeric = /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*$/;

const clean = (n: number) => Number(n.toPrecision(15));

const first = (value: Value): Scalar =>
	isTagged(value)
		? value.value
		: isMatrix(value)
			? first((value.matrix[0]?.[0] as Value) ?? null)
			: value;

const toNumber = (input: Value) => {
	const value = first(input);
	if (value === null) return 0;
	if (typeof value === "number") return value;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (numeric.test(value)) return Number(value);
	throw new FormulaError("#VALUE! expected a number");
};

const toText = (input: Value) => {
	const value = first(input);
	if (value === null) return "";
	return String(value);
};

const toBoolean = (input: Value) => {
	const value = first(input);
	if (value === null) return false;
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	const lowered = value.trim().toLowerCase();
	return ["t", "true", "y", "yes", "1"].includes(lowered);
};

const flatten = (value: Value): Scalar[] =>
	isMatrix(value)
		? value.matrix.flat().map((cell) => first(cell))
		: [first(value)];

const numbersIn = (args: Value[]) =>
	args.flatMap((arg) =>
		isMatrix(arg)
			? flatten(arg).flatMap((value) =>
					typeof value === "number"
						? [value]
						: typeof value === "string" && numeric.test(value)
							? [Number(value)]
							: [],
				)
			: [toNumber(arg)],
	);

const compare = (left: Value, right: Value) => {
	const a = first(left);
	const b = first(right);
	if (a === null && b === null) return 0;
	const numberLike = (value: Exclude<Value, Matrix>) =>
		typeof value === "number" ||
		(typeof value === "string" && numeric.test(value));
	if (a !== null && b !== null && numberLike(a) && numberLike(b))
		return Math.sign(Number(a) - Number(b));
	if (typeof a === "boolean" && typeof b === "boolean")
		return Number(a) - Number(b);
	const x = toText(a).toLowerCase();
	const y = toText(b).toLowerCase();
	return x < y ? -1 : x > y ? 1 : 0;
};

const like = (value: string, pattern: string) =>
	new RegExp(
		`^${pattern
			.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
			.replace(/%/g, ".*")
			.replace(/_/g, ".")}$`,
		"i",
	).test(value);

type LookupRow = NonNullable<Awaited<ReturnType<typeof rowsOfLookup>>>[number];

type Context = {
	state: LibraryState;
	stack: Set<string>;
	memo: Map<string, Value>;
	order: Map<string, { rows: string[]; columns: string[] }>;
	lookups: Map<string, LookupRow[] | null>;
};

const ordering = (context: Context, sheetId: string) => {
	const existing = context.order.get(sheetId);
	if (existing) return existing;
	const sheet = context.state.toJSON().sheets[sheetId];
	const built = {
		rows: Object.keys(sheet?.rows ?? {}).sort(),
		columns: Object.keys(sheet?.columns ?? {}).sort(),
	};
	context.order.set(sheetId, built);
	return built;
};

const literalValue = (cell: LibraryCell): Value => {
	const raw = cell.value ?? "";
	if (raw === "") return null;
	if (numeric.test(raw)) return Number(raw);
	const lowered = raw.toLowerCase();
	if (lowered === "true") return true;
	if (lowered === "false") return false;
	return raw;
};

const cellValue = async (
	context: Context,
	sheetId: string,
	row: string,
	col: string,
): Promise<Value> => {
	const key = `${sheetId}|${row}|${col}`;
	if (context.memo.has(key)) return context.memo.get(key) as Value;
	const cell = context.state.getSheetState(sheetId)?.cells.get(row)?.get(col);
	if (!cell) return null;
	if (cell.typeName === "literal") return literalValue(cell);
	if (cell.typeName === "invalidExpression")
		throw new FormulaError("#ERROR! invalid formula");
	if (cell.typeName !== "expression" || !cell.expression) return null;
	if (context.stack.has(key))
		throw new FormulaError("#CIRCULAR! circular reference");
	context.stack.add(key);
	try {
		const value = await evaluateExpression(
			context,
			sheetId,
			cell.expression.toJSON(),
		);
		context.memo.set(key, value);
		return value;
	} finally {
		context.stack.delete(key);
	}
};

type Reference = { row: string; col: string };

const rangeValue = async (
	context: Context,
	sheetId: string,
	corners: Reference[],
): Promise<Matrix> => {
	const from = corners[0];
	const to = corners[corners.length - 1];
	const { rows, columns } = ordering(context, sheetId);
	const rowStart = rows.indexOf(from.row);
	const rowEnd = rows.indexOf(to.row);
	const colStart = columns.indexOf(from.col);
	const colEnd = columns.indexOf(to.col);
	if (rowStart < 0 || rowEnd < 0 || colStart < 0 || colEnd < 0)
		throw new FormulaError("#REF! range outside the sheet");
	const matrix: Value[][] = [];
	for (
		let r = Math.min(rowStart, rowEnd);
		r <= Math.max(rowStart, rowEnd);
		r++
	) {
		const line: Value[] = [];
		for (
			let c = Math.min(colStart, colEnd);
			c <= Math.max(colStart, colEnd);
			c++
		)
			line.push(await cellValue(context, sheetId, rows[r], columns[c]));
		matrix.push(line);
	}
	return { matrix };
};

const lookupRows = async (
	context: Context,
	name: string,
): Promise<LookupRow[] | null> => {
	if (context.lookups.has(name)) return context.lookups.get(name) ?? null;
	const rows = await rowsOfLookup(name);
	context.lookups.set(name, rows);
	return rows;
};

const matchingRows = async (
	context: Context,
	source: Value,
	filters: Value[],
): Promise<LookupRow[]> => {
	const rows = await lookupRows(context, String(source));
	if (!rows) throw new FormulaError("#REF! unknown source");
	const pairs = Array.from(
		{ length: Math.floor(filters.length / 2) },
		(_, index) => [String(filters[index * 2]), filters[index * 2 + 1]],
	);
	return rows.filter((row) =>
		pairs.every(
			([name, value]) => String(row[name] ?? "") === String(value ?? ""),
		),
	);
};

const spill = (values: Value[]): Matrix => ({
	matrix: values.map((value) => [value]),
	spill: true,
});

const dayMs = 86_400_000;
const epoch = Date.UTC(1899, 11, 30);

const toSerial = (input: Value) => {
	const value = first(input);
	if (typeof value === "string" && !numeric.test(value)) {
		const parsed = Date.parse(value);
		if (Number.isNaN(parsed)) throw new FormulaError("#VALUE! expected a date");
		return Math.floor((parsed - epoch) / dayMs);
	}
	return Math.floor(toNumber(input));
};

const fromSerial = (serial: number) => new Date(epoch + serial * dayMs);

const toSerialOf = (date: Date) =>
	Math.round((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - epoch) / dayMs);

const addMonths = (serial: number, months: number) => {
	const date = fromSerial(serial);
	const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
	const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
	target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
	return toSerialOf(target);
};

const isWeekday = (serial: number) => {
	const day = fromSerial(serial).getUTCDay();
	return day !== 0 && day !== 6;
};

const criterion = (criteria: Value) => {
	const raw = first(criteria);
	if (typeof raw !== "string") return (value: Scalar) => compare(value, raw) === 0;
	const match = raw.match(/^(<=|>=|<>|<|>|=)?(.*)$/s);
	const operator = match?.[1] ?? "=";
	const operand = match?.[2] ?? "";
	if ((operator === "=" || operator === "<>") && /[*?]/.test(operand)) {
		const pattern = new RegExp(
			`^${operand.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`,
			"i",
		);
		return (value: Scalar) => pattern.test(String(value ?? "")) === (operator === "=");
	}
	return (value: Scalar) => {
		const order =
			operator === "=" || operator === "<>"
				? typeof value === "string" && !numeric.test(value)
					? value.toLowerCase() === operand.toLowerCase()
						? 0
						: 1
					: compare(value, operand)
				: compare(value, operand);
		if (operator === "<") return order < 0;
		if (operator === "<=") return order <= 0;
		if (operator === ">") return order > 0;
		if (operator === ">=") return order >= 0;
		if (operator === "<>") return order !== 0;
		return order === 0;
	};
};

const criteriaMask = (pairs: Value[], size: number) => {
	const mask = Array.from({ length: size }, () => true);
	for (let i = 0; i + 1 < pairs.length; i += 2) {
		const cells = flatten(pairs[i]);
		const test = criterion(pairs[i + 1]);
		for (let k = 0; k < size; k++) mask[k] = mask[k] && test(cells[k] ?? null);
	}
	return mask;
};

const numberCells = (value: Value) =>
	flatten(value).flatMap((cell) =>
		typeof cell === "number"
			? [cell]
			: typeof cell === "string" && numeric.test(cell)
				? [Number(cell)]
				: [],
	);

const sortedNumbers = (value: Value) => numberCells(value).sort((a, b) => a - b);

const percentileOf = (values: number[], k: number) => {
	if (values.length === 0 || k < 0 || k > 1) throw new FormulaError("#NUM! percentile out of range");
	const position = (values.length - 1) * k;
	const low = Math.floor(position);
	const high = Math.ceil(position);
	return clean(values[low] + (values[high] - values[low]) * (position - low));
};

const variance = (values: number[]) => {
	if (values.length < 2) throw new FormulaError("#DIV/0! needs two numbers");
	const mean = values.reduce((total, n) => total + n, 0) / values.length;
	return values.reduce((total, n) => total + (n - mean) ** 2, 0) / (values.length - 1);
};

const optionalNumber = (value: Value | undefined, fallback: number) =>
	value === undefined || first(value) === null ? fallback : toNumber(value);

const futureValue = (rate: number, nper: number, pmt: number, pv: number, type: number) =>
	rate === 0
		? -(pv + pmt * nper)
		: -(pv * (1 + rate) ** nper + (pmt * (1 + rate * type) * ((1 + rate) ** nper - 1)) / rate);

const solve = (f: (x: number) => number, guess: number) => {
	let x = guess;
	for (let i = 0; i < 100; i++) {
		const y = f(x);
		if (Math.abs(y) < 1e-10) return clean(x);
		const step = 1e-7;
		const slope = (f(x + step) - y) / step;
		if (slope === 0 || !Number.isFinite(slope)) break;
		x -= y / slope;
	}
	throw new FormulaError("#NUM! did not converge");
};

const formatText = (value: Value, format: string) => {
	if (/[ymd]/i.test(format) && !/[#0]/.test(format)) {
		const date = fromSerial(toSerial(value));
		const pad = (n: number, width = 2) => String(n).padStart(width, "0");
		return format
			.replace(/yyyy/gi, String(date.getUTCFullYear()))
			.replace(/yy/gi, pad(date.getUTCFullYear() % 100))
			.replace(/mm/g, pad(date.getUTCMonth() + 1))
			.replace(/dd/gi, pad(date.getUTCDate()));
	}
	const n = toNumber(value);
	const percent = format.endsWith("%");
	const decimals = format.split(".")[1]?.replace(/[^0#]/g, "").length ?? 0;
	const scaled = percent ? n * 100 : n;
	const grouped = format.includes(",");
	const body = grouped
		? scaled.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
		: scaled.toFixed(decimals);
	return `${body}${percent ? "%" : ""}`;
};

const callFunction = async (
	context: Context,
	sheetId: string,
	identifier: string,
	expressions: Expression[],
): Promise<Value> => {
	if (identifier === "if") {
		const [condition, whenTrue, whenFalse] = expressions;
		if (!condition) throw new FormulaError("#ARGS! IF needs a condition");
		const chosen = toBoolean(
			await evaluateExpression(context, sheetId, condition),
		)
			? whenTrue
			: whenFalse;
		return chosen ? await evaluateExpression(context, sheetId, chosen) : null;
	}
	if (identifier === "ifs") {
		for (let i = 0; i + 1 < expressions.length; i += 2)
			if (toBoolean(await evaluateExpression(context, sheetId, expressions[i])))
				return evaluateExpression(context, sheetId, expressions[i + 1]);
		throw new FormulaError("#N/A no condition was true");
	}
	if (identifier === "switch") {
		const [subject, ...cases] = expressions;
		if (!subject) throw new FormulaError("#ARGS! SWITCH needs an expression");
		const value = await evaluateExpression(context, sheetId, subject);
		for (let i = 0; i + 1 < cases.length; i += 2)
			if (compare(value, await evaluateExpression(context, sheetId, cases[i])) === 0)
				return evaluateExpression(context, sheetId, cases[i + 1]);
		if (cases.length % 2 === 1)
			return evaluateExpression(context, sheetId, cases[cases.length - 1]);
		throw new FormulaError("#N/A no case matched");
	}
	if (identifier === "iferror") {
		const [value, fallback] = expressions;
		try {
			return value ? await evaluateExpression(context, sheetId, value) : null;
		} catch (error) {
			if (!(error instanceof FormulaError)) throw error;
			return fallback ? evaluateExpression(context, sheetId, fallback) : "";
		}
	}
	const args: Value[] = [];
	for (const expression of expressions)
		args.push(await evaluateExpression(context, sheetId, expression));
	switch (identifier) {
		case "sum":
			return clean(numbersIn(args).reduce((total, n) => total + n, 0));
		case "average": {
			const values = numbersIn(args);
			if (values.length === 0)
				throw new FormulaError("#DIV/0! no numbers to average");
			return clean(values.reduce((total, n) => total + n, 0) / values.length);
		}
		case "count":
			return numbersIn(args).length;
		case "counta":
			return args
				.flatMap(flatten)
				.filter((value) => value !== null && value !== "").length;
		case "min": {
			const values = numbersIn(args);
			return values.length === 0 ? 0 : Math.min(...values);
		}
		case "max": {
			const values = numbersIn(args);
			return values.length === 0 ? 0 : Math.max(...values);
		}
		case "concat":
			return args.flatMap(flatten).map(toText).join("");
		case "round": {
			const digits = args[1] === undefined ? 0 : toNumber(args[1]);
			const factor = 10 ** digits;
			return clean(Math.round(toNumber(args[0]) * factor) / factor);
		}
		case "abs":
			return Math.abs(toNumber(args[0]));
		case "len":
			return toText(args[0]).length;
		case "upper":
			return toText(args[0]).toUpperCase();
		case "lower":
			return toText(args[0]).toLowerCase();
		case "and":
			return args.flatMap(flatten).every(toBoolean);
		case "or":
			return args.flatMap(flatten).some(toBoolean);
		case "not":
			return !toBoolean(args[0]);
		case "vlookup": {
			const [key, table, column, approximate] = args;
			if (!isMatrix(table))
				throw new FormulaError("#VALUE! VLOOKUP needs a range");
			const index = toNumber(column) - 1;
			if (index < 0 || index >= (table.matrix[0]?.length ?? 0))
				throw new FormulaError("#REF! column outside the range");
			const exact = approximate === undefined ? true : !toBoolean(approximate);
			let match: Value[] | undefined;
			for (const line of table.matrix) {
				const order = compare(line[0], key);
				if (order === 0) {
					match = line;
					break;
				}
				if (!exact && order < 0) match = line;
			}
			if (!match) throw new FormulaError("#N/A no match");
			return match[index];
		}
		case "lookup": {
			const [source, column, ...filters] = args;
			const matches = await matchingRows(context, source, filters);
			if (matches.length === 0) throw new FormulaError("#N/A no match");
			if (matches.length > 1)
				throw new FormulaError("#VALUE! lookup matched more than one row");
			return matches[0][String(column)] ?? null;
		}
		case "lookup-array": {
			const [source, column, ...filters] = args;
			return spill(
				(await matchingRows(context, source, filters)).map(
					(row) => row[String(column)] ?? null,
				),
			);
		}
		case "lookup-distinct": {
			const [source, column, ...filters] = args;
			const values = new Map<string, Value>();
			for (const row of await matchingRows(context, source, filters)) {
				const value = row[String(column)] ?? null;
				if (value === null || value === "") continue;
				values.set(String(value), value);
			}
			return spill([...values.values()].sort((a, b) => compare(a, b)));
		}
		case "lookup-sorted": {
			const [source, column, sortColumn, order, ...filters] = args;
			const direction = toText(order).toUpperCase() === "DESC" ? -1 : 1;
			const key = String(sortColumn);
			return spill(
				(await matchingRows(context, source, filters))
					.sort((a, b) => direction * compare(a[key] ?? null, b[key] ?? null))
					.map((row) => row[String(column)] ?? null),
			);
		}
		case "lookup-dropdown": {
			const [source, column, selectedValue, ...filters] = args;
			const sourceId = await sourceIdentifierOfLookup(toText(source ?? null));
			if (!sourceId) throw new FormulaError("#REF! unknown source");
			const resultColumn = toText(column ?? null);
			const currentLabel =
				selectedValue === undefined || first(selectedValue) === null
					? ""
					: toText(selectedValue);
			const filterColumns: string[] = [];
			const filterValues: string[] = [];
			for (let i = 0; i + 1 < filters.length; i += 2) {
				filterColumns.push(toText(filters[i]));
				filterValues.push(toText(filters[i + 1]));
			}
			const tags = [
				"DROPDOWN:SUGGEST_SELECT",
				`SUGGEST:RESULT_COLUMN:${resultColumn}`,
				...(currentLabel ? [`SUGGEST:CURRENT_LABEL:${currentLabel}`] : []),
				`SUGGEST:SOURCE_ID:${JSON.stringify(sourceId)}`,
				`SUGGEST:FILTERS_COLUMNS:${JSON.stringify(filterColumns)}`,
				`SUGGEST:FILTERS_VALUES:${JSON.stringify(filterValues)}`,
			];
			return {
				tagged: true,
				value: currentLabel || null,
				tags,
			};
		}
		case "array-get-at": {
			const [array, position] = args;
			const index = toNumber(position) - 1;
			const values = flatten(array);
			if (index < 0 || index >= values.length)
				throw new FormulaError("#REF! index outside the array");
			return values[index];
		}
		case "hlookup": {
			const [key, table, row, approximate] = args;
			if (!isMatrix(table)) throw new FormulaError("#VALUE! HLOOKUP needs a range");
			const index = toNumber(row) - 1;
			if (index < 0 || index >= table.matrix.length)
				throw new FormulaError("#REF! row outside the range");
			const exact = approximate === undefined ? true : !toBoolean(approximate);
			const header = table.matrix[0] ?? [];
			let column = -1;
			for (let c = 0; c < header.length; c++) {
				const order = compare(header[c], key);
				if (order === 0) {
					column = c;
					break;
				}
				if (!exact && order < 0) column = c;
			}
			if (column < 0) throw new FormulaError("#N/A no match");
			return first(table.matrix[index][column] ?? null);
		}
		case "xlookup": {
			const [key, lookupArray, returnArray, notFound, matchMode, searchMode] = args;
			const keys = flatten(lookupArray);
			const values = flatten(returnArray);
			const mode = optionalNumber(matchMode, 0);
			const order = optionalNumber(searchMode, 1) < 0
				? keys.map((_, i) => keys.length - 1 - i)
				: keys.map((_, i) => i);
			const test = mode === 2 ? criterion(key) : (cell: Scalar) => compare(cell, key) === 0;
			let found = order.find((i) => test(keys[i]));
			if (found === undefined && (mode === -1 || mode === 1)) {
				let best: number | undefined;
				for (const i of order) {
					const diff = compare(keys[i], key);
					if (mode === -1 && diff < 0 && (best === undefined || compare(keys[i], keys[best]) > 0)) best = i;
					if (mode === 1 && diff > 0 && (best === undefined || compare(keys[i], keys[best]) < 0)) best = i;
				}
				found = best;
			}
			if (found === undefined) {
				if (notFound !== undefined) return first(notFound);
				throw new FormulaError("#N/A no match");
			}
			return values[found] ?? null;
		}
		case "index": {
			const [array, row, column] = args;
			if (!isMatrix(array)) return first(array);
			const r = Math.max(1, optionalNumber(row, 1)) - 1;
			const c = Math.max(1, optionalNumber(column, 1)) - 1;
			const singleRow = array.matrix.length === 1 && column === undefined;
			const cell = singleRow ? array.matrix[0]?.[r] : array.matrix[r]?.[c];
			if (cell === undefined) throw new FormulaError("#REF! index outside the range");
			return first(cell);
		}
		case "match": {
			const [key, array, matchType] = args;
			const cells = flatten(array);
			const type = optionalNumber(matchType, 1);
			if (type === 0) {
				const test = criterion(key);
				const index = cells.findIndex((cell) => typeof first(key) === "string" ? test(cell) : compare(cell, key) === 0);
				if (index < 0) throw new FormulaError("#N/A no match");
				return index + 1;
			}
			let position = -1;
			for (let i = 0; i < cells.length; i++) {
				const order = compare(cells[i], key);
				if (type > 0 ? order <= 0 : order >= 0) position = i;
				else break;
			}
			if (position < 0) throw new FormulaError("#N/A no match");
			return position + 1;
		}
		case "choose": {
			const [index, ...values] = args;
			const chosen = values[toNumber(index) - 1];
			if (chosen === undefined) throw new FormulaError("#VALUE! index outside the choices");
			return chosen;
		}
		case "sumif":
		case "averageif": {
			const [range, criteria, target] = args;
			const cells = flatten(range);
			const totals = flatten(target ?? range);
			const test = criterion(criteria);
			const picked = cells.flatMap((cell, i) => {
				const value = totals[i];
				return test(cell) && (typeof value === "number" || (typeof value === "string" && numeric.test(value)))
					? [Number(value)]
					: [];
			});
			const total = picked.reduce((sum, n) => sum + n, 0);
			if (identifier === "sumif") return clean(total);
			if (picked.length === 0) throw new FormulaError("#DIV/0! no matching numbers");
			return clean(total / picked.length);
		}
		case "countif":
		case "countifs": {
			const size = flatten(args[0]).length;
			return criteriaMask(args, size).filter(Boolean).length;
		}
		case "sumifs":
		case "maxifs":
		case "minifs": {
			const [target, ...pairs] = args;
			const cells = flatten(target);
			const mask = criteriaMask(pairs, cells.length);
			const picked = cells.flatMap((cell, i) =>
				mask[i] && (typeof cell === "number" || (typeof cell === "string" && numeric.test(cell)))
					? [Number(cell)]
					: [],
			);
			if (identifier === "sumifs") return clean(picked.reduce((sum, n) => sum + n, 0));
			if (picked.length === 0) return 0;
			return identifier === "maxifs" ? Math.max(...picked) : Math.min(...picked);
		}
		case "xor":
			return args.flatMap(flatten).filter(toBoolean).length % 2 === 1;
		case "left":
			return toText(args[0]).slice(0, Math.max(0, optionalNumber(args[1], 1)));
		case "right": {
			const value = toText(args[0]);
			const count = Math.max(0, optionalNumber(args[1], 1));
			return count === 0 ? "" : value.slice(-count);
		}
		case "mid": {
			const start = toNumber(args[1]);
			if (start < 1) throw new FormulaError("#VALUE! start must be at least 1");
			return toText(args[0]).slice(start - 1, start - 1 + Math.max(0, toNumber(args[2])));
		}
		case "find":
		case "search": {
			const needle = toText(args[0]);
			const haystack = toText(args[1]);
			const start = optionalNumber(args[2], 1) - 1;
			const index =
				identifier === "find"
					? haystack.indexOf(needle, start)
					: haystack.toLowerCase().indexOf(needle.toLowerCase(), start);
			if (index < 0) throw new FormulaError("#VALUE! text not found");
			return index + 1;
		}
		case "substitute": {
			const value = toText(args[0]);
			const oldText = toText(args[1]);
			const newText = toText(args[2]);
			if (!oldText) return value;
			if (args[3] === undefined) return value.split(oldText).join(newText);
			const instance = toNumber(args[3]);
			let index = -1;
			for (let i = 0; i < instance; i++) {
				index = value.indexOf(oldText, index + 1);
				if (index < 0) return value;
			}
			return value.slice(0, index) + newText + value.slice(index + oldText.length);
		}
		case "replace": {
			const value = toText(args[0]);
			const start = toNumber(args[1]) - 1;
			return value.slice(0, start) + toText(args[3]) + value.slice(start + toNumber(args[2]));
		}
		case "textjoin": {
			const [delimiter, ignoreEmpty, ...values] = args;
			const skip = toBoolean(ignoreEmpty);
			return values
				.flatMap(flatten)
				.map(toText)
				.filter((text) => !skip || text !== "")
				.join(toText(delimiter));
		}
		case "text":
			return formatText(args[0], toText(args[1]));
		case "trim":
			return toText(args[0]).trim().replace(/ +/g, " ");
		case "proper":
			return toText(args[0]).toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_, before, letter) => `${before}${letter.toUpperCase()}`);
		case "date":
			return toSerialOf(new Date(Date.UTC(toNumber(args[0]), toNumber(args[1]) - 1, toNumber(args[2]))));
		case "edate":
			return addMonths(toSerial(args[0]), toNumber(args[1]));
		case "eomonth": {
			const date = fromSerial(addMonths(toSerial(args[0]), toNumber(args[1])));
			return toSerialOf(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)));
		}
		case "networkdays": {
			const start = toSerial(args[0]);
			const end = toSerial(args[1]);
			const holidays = new Set(args[2] === undefined ? [] : flatten(args[2]).filter((cell) => cell !== null).map((cell) => toSerial(cell)));
			const step = start <= end ? 1 : -1;
			let count = 0;
			for (let day = start; step > 0 ? day <= end : day >= end; day += step)
				if (isWeekday(day) && !holidays.has(day)) count += 1;
			return count * step;
		}
		case "workday": {
			let day = toSerial(args[0]);
			let remaining = Math.trunc(toNumber(args[1]));
			if (!Number.isFinite(remaining) || Math.abs(remaining) > 1_000_000)
				throw new FormulaError("#NUM! day count out of range");
			const holidays = new Set(args[2] === undefined ? [] : flatten(args[2]).filter((cell) => cell !== null).map((cell) => toSerial(cell)));
			const step = remaining < 0 ? -1 : 1;
			while (remaining !== 0) {
				day += step;
				if (isWeekday(day) && !holidays.has(day)) remaining -= step;
			}
			return day;
		}
		case "datedif": {
			const start = fromSerial(toSerial(args[0]));
			const end = fromSerial(toSerial(args[1]));
			if (end < start) throw new FormulaError("#NUM! end date is before the start date");
			const unit = toText(args[2]).toUpperCase();
			let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
			if (end.getUTCDate() < start.getUTCDate()) months -= 1;
			if (unit === "D") return toSerialOf(end) - toSerialOf(start);
			if (unit === "M") return months;
			if (unit === "Y") return Math.floor(months / 12);
			if (unit === "YM") return months % 12;
			if (unit === "MD") {
				const anchor = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (end.getUTCDate() < start.getUTCDate() ? 1 : 0), start.getUTCDate()));
				return toSerialOf(end) - toSerialOf(anchor);
			}
			if (unit === "YD") {
				const anchor = new Date(Date.UTC(end.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
				if (anchor > end) anchor.setUTCFullYear(anchor.getUTCFullYear() - 1);
				return toSerialOf(end) - toSerialOf(anchor);
			}
			throw new FormulaError("#NUM! unknown DATEDIF unit");
		}
		case "weeknum": {
			const date = fromSerial(toSerial(args[0]));
			const weekStart = optionalNumber(args[1], 1) === 2 ? 1 : 0;
			const jan1 = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
			const offset = (jan1.getUTCDay() - weekStart + 7) % 7;
			const dayOfYear = Math.round((date.getTime() - jan1.getTime()) / dayMs);
			return Math.floor((dayOfYear + offset) / 7) + 1;
		}
		case "yearfrac": {
			const a = toSerial(args[0]);
			const b = toSerial(args[1]);
			const [start, end] = a <= b ? [a, b] : [b, a];
			const basis = optionalNumber(args[2], 0);
			if (basis === 0 || basis === 4) {
				const s = fromSerial(start);
				const e = fromSerial(end);
				const sd = Math.min(s.getUTCDate(), 30);
				const ed = basis === 0 && e.getUTCDate() === 31 && sd >= 30 ? 30 : Math.min(e.getUTCDate(), basis === 4 ? 30 : 31);
				const days = (e.getUTCFullYear() - s.getUTCFullYear()) * 360 + (e.getUTCMonth() - s.getUTCMonth()) * 30 + (ed - sd);
				return clean(days / 360);
			}
			const denominator = basis === 2 ? 360 : basis === 3 ? 365 : 365.25;
			return clean((end - start) / denominator);
		}
		case "roundup": {
			const factor = 10 ** optionalNumber(args[1], 0);
			const n = toNumber(args[0]);
			return clean((Math.sign(n) * Math.ceil(Math.abs(n) * factor - 1e-9)) / factor);
		}
		case "mod": {
			const divisor = toNumber(args[1]);
			if (divisor === 0) throw new FormulaError("#DIV/0! divisor is zero");
			const n = toNumber(args[0]);
			return clean(n - divisor * Math.floor(n / divisor));
		}
		case "power":
			return clean(toNumber(args[0]) ** toNumber(args[1]));
		case "sumproduct": {
			const arrays = args.map(flatten);
			const size = arrays[0]?.length ?? 0;
			if (arrays.some((array) => array.length !== size))
				throw new FormulaError("#VALUE! ranges differ in size");
			let total = 0;
			for (let i = 0; i < size; i++)
				total += arrays.reduce((product, array) => {
					const cell = array[i];
					return product * (typeof cell === "number" ? cell : typeof cell === "string" && numeric.test(cell) ? Number(cell) : 0);
				}, 1);
			return clean(total);
		}
		case "median":
			return percentileOf(args.flatMap(sortedNumbers).sort((a, b) => a - b), 0.5);
		case "stdev":
			return clean(Math.sqrt(variance(args.flatMap(numberCells))));
		case "var":
			return clean(variance(args.flatMap(numberCells)));
		case "percentile":
			return percentileOf(sortedNumbers(args[0]), toNumber(args[1]));
		case "quartile": {
			const quart = toNumber(args[1]);
			if (quart < 0 || quart > 4) throw new FormulaError("#NUM! quartile must be 0 to 4");
			return percentileOf(sortedNumbers(args[0]), Math.floor(quart) / 4);
		}
		case "rank": {
			const n = toNumber(args[0]);
			const values = numberCells(args[1]);
			if (!values.includes(n)) throw new FormulaError("#N/A number not in the range");
			const ascending = optionalNumber(args[2], 0) !== 0;
			return values.filter((value) => (ascending ? value < n : value > n)).length + 1;
		}
		case "large":
		case "small": {
			const values = sortedNumbers(args[0]);
			const k = toNumber(args[1]);
			if (k < 1 || k > values.length) throw new FormulaError("#NUM! k outside the range");
			return identifier === "small" ? values[k - 1] : values[values.length - k];
		}
		case "pmt": {
			const rate = toNumber(args[0]);
			const nper = toNumber(args[1]);
			const pv = toNumber(args[2]);
			const fv = optionalNumber(args[3], 0);
			const type = optionalNumber(args[4], 0);
			if (rate === 0) return clean(-(pv + fv) / nper);
			const growth = (1 + rate) ** nper;
			return clean(-(rate * (pv * growth + fv)) / ((1 + rate * type) * (growth - 1)));
		}
		case "fv":
			return clean(futureValue(toNumber(args[0]), toNumber(args[1]), toNumber(args[2]), optionalNumber(args[3], 0), optionalNumber(args[4], 0)));
		case "pv": {
			const rate = toNumber(args[0]);
			const nper = toNumber(args[1]);
			const pmt = toNumber(args[2]);
			const fv = optionalNumber(args[3], 0);
			const type = optionalNumber(args[4], 0);
			if (rate === 0) return clean(-(fv + pmt * nper));
			const growth = (1 + rate) ** nper;
			return clean(-(fv + (pmt * (1 + rate * type) * (growth - 1)) / rate) / growth);
		}
		case "npv": {
			const [rateArg, ...values] = args;
			const rate = toNumber(rateArg);
			return clean(values.flatMap(numberCells).reduce((total, value, i) => total + value / (1 + rate) ** (i + 1), 0));
		}
		case "irr": {
			const flows = numberCells(args[0]);
			if (!flows.some((n) => n > 0) || !flows.some((n) => n < 0))
				throw new FormulaError("#NUM! needs positive and negative cash flows");
			return solve((rate) => flows.reduce((total, value, i) => total + value / (1 + rate) ** i, 0), optionalNumber(args[1], 0.1));
		}
		case "rate": {
			const nper = toNumber(args[0]);
			const pmt = toNumber(args[1]);
			const pv = toNumber(args[2]);
			const fv = optionalNumber(args[3], 0);
			const type = optionalNumber(args[4], 0);
			return solve((rate) => futureValue(rate, nper, pmt, pv, type) - fv, optionalNumber(args[5], 0.1));
		}
		default:
			throw new FormulaError(`#NAME? unknown function ${identifier}`);
	}
};

export const evaluateExpression = async (
	context: Context,
	sheetId: string,
	expression: Expression,
): Promise<Value> => {
	switch (expression.type) {
		case "DECIMAL_LITERAL":
			return Number(expression.value);
		case "STRING_LITERAL":
			return String(expression.value);
		case "BOOLEAN_LITERAL":
			return Boolean(expression.value);
		case "NULL_LITERAL":
			return null;
		case "SINGLE_EXPRESSION": {
			const cell = expression.cell as Reference;
			return cellValue(
				context,
				String(expression.sheetId ?? sheetId),
				cell.row,
				cell.col,
			);
		}
		case "RANGE_EXPRESSION_V2":
		case "RANGE_EXPRESSION":
			return rangeValue(
				context,
				String(expression.sheetId ?? sheetId),
				expression.cells as Reference[],
			);
		case "UNARY_EXPRESSION": {
			const value = await evaluateExpression(
				context,
				sheetId,
				expression.expression as Expression,
			);
			switch (expression.operation) {
				case "MINUS":
					return -toNumber(value);
				case "PLUS":
					return toNumber(value);
				case "NOT":
					return !toBoolean(value);
				case "IS_NULL":
					return first(value) === null;
				case "NOT_NULL":
					return first(value) !== null;
			}
			throw new FormulaError("#OP! unsupported unary operation");
		}
		case "BINARY_EXPRESSION": {
			const left = await evaluateExpression(
				context,
				sheetId,
				expression.left as Expression,
			);
			const right = await evaluateExpression(
				context,
				sheetId,
				expression.right as Expression,
			);
			switch (expression.operation) {
				case "ADD":
					return clean(toNumber(left) + toNumber(right));
				case "SUBTRACT":
					return clean(toNumber(left) - toNumber(right));
				case "MULTIPLY":
					return clean(toNumber(left) * toNumber(right));
				case "DIVIDE": {
					const divisor = toNumber(right);
					if (divisor === 0) throw new FormulaError("#DIV/0! division by zero");
					return clean(toNumber(left) / divisor);
				}
				case "MODULUS": {
					const divisor = toNumber(right);
					if (divisor === 0) throw new FormulaError("#DIV/0! division by zero");
					return toNumber(left) % divisor;
				}
				case "CONCATENATE":
					return `${toText(left)}${toText(right)}`;
				case "LESS_THAN":
					return compare(left, right) < 0;
				case "LESS_THAN_OR_EQUAL":
					return compare(left, right) <= 0;
				case "GREATER_THAN":
					return compare(left, right) > 0;
				case "GREATER_THAN_OR_EQUAL":
					return compare(left, right) >= 0;
				case "EQUAL":
					return compare(left, right) === 0;
				case "NOT_EQUAL":
					return compare(left, right) !== 0;
				case "AND":
					return toBoolean(left) && toBoolean(right);
				case "OR":
					return toBoolean(left) || toBoolean(right);
				case "IS":
					return first(left) === first(right);
				case "IS_NOT":
					return first(left) !== first(right);
				case "LIKE":
					return like(toText(left), toText(right));
			}
			throw new FormulaError("#OP! unsupported operation");
		}
		case "FUNCTION_EXPRESSION_V2":
		case "FUNCTION_EXPRESSION": {
			if (expression.namespace !== coreNamespace)
				throw new FormulaError("#NAME? unknown namespace");
			return callFunction(
				context,
				sheetId,
				String(expression.identifier),
				(expression.arguments as Expression[]) ?? [],
			);
		}
	}
	throw new FormulaError(`#UNSUPPORTED! ${expression.type}`);
};

export const newContext = (state: LibraryState): Context => ({
	state,
	stack: new Set(),
	memo: new Map(),
	order: new Map(),
	lookups: new Map(),
});

const resultOf = (value: Scalar): EvalResult => {
	if (value === null)
		return {
			type: "success_empty_cell",
			resultType: { type: "EMPTY_CELL_TYPE" },
		};
	if (typeof value === "number")
		return {
			type: "success_decimal",
			result: String(clean(value)),
			resultType: { type: "DECIMAL_TYPE", precision: -1, scale: -1 },
		};
	if (typeof value === "boolean")
		return {
			type: "success_boolean",
			result: value,
			resultType: { type: "BOOLEAN_TYPE" },
		};
	return {
		type: "success_string",
		result: value,
		resultType: { type: "STRING_TYPE" },
	};
};

const arrayResultOf = (matrix: Value[][]): EvalResult => {
	const elements = matrix.map((line) => resultOf(first(line[0] ?? null)));
	const sample = elements.find(
		(element) => element.type !== "success_empty_cell",
	);
	return {
		type: "success_array",
		result: elements,
		resultType: {
			type: "ARRAY_TYPE",
			elementType: sample?.resultType ?? { type: "STRING_TYPE" },
		},
	};
};

export const toResult = async (
	compute: () => Promise<Value>,
): Promise<EvalResult> => {
	try {
		const value = await compute();
		if (isTagged(value))
			return {
				type: "success_tagged_value_derived",
				evalResult: resultOf(value.value),
				tags: value.tags,
			};
		if (isMatrix(value) && value.spill) return arrayResultOf(value.matrix);
		return resultOf(first(value));
	} catch (error) {
		if (error instanceof FormulaError)
			return { type: "error", errorMessage: error.message };
		throw error;
	}
};

export const evaluateCell = (
	state: LibraryState,
	sheetId: string,
	row: string,
	col: string,
	context = newContext(state),
) => toResult(() => cellValue(context, sheetId, row, col));
