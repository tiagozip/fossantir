export type Diagnostic = { span: { start: number; end: number }; message: string };

export type DslType = "NUMBER" | "BOOLEAN" | "STRING";

type Token = {
	kind: "num" | "str" | "id" | "op" | "end";
	text: string;
	start: number;
	end: number;
};

export type Expr =
	| { kind: "num"; value: number; start: number; end: number }
	| { kind: "bool"; value: boolean; start: number; end: number }
	| { kind: "str"; value: string; start: number; end: number }
	| { kind: "var"; name: string; start: number; end: number }
	| { kind: "call"; name: string; args: Expr[]; start: number; end: number }
	| { kind: "bin"; op: string; lhs: Expr; rhs: Expr; start: number; end: number }
	| { kind: "un"; op: string; rhs: Expr; start: number; end: number }
	| { kind: "cond"; cond: Expr; yes: Expr; no: Expr; start: number; end: number }
	| { kind: "if"; cond: Expr; body: Stmt[]; elseBody?: Stmt[]; start: number; end: number };

export type Stmt =
	| { kind: "var"; name: string; expr: Expr; start: number; end: number }
	| { kind: "assign"; name: string; expr: Expr; start: number; end: number }
	| { kind: "return"; expr: Expr; start: number; end: number }
	| { kind: "skip"; start: number; end: number }
	| { kind: "expr"; expr: Expr; start: number; end: number };

class DslError extends Error {
	constructor(
		message: string,
		readonly start: number,
		readonly end: number,
	) {
		super(message);
	}
}

const operators = [
	"**",
	"==",
	"!=",
	"<=",
	">=",
	"&&",
	"||",
	"+",
	"-",
	"*",
	"/",
	"%",
	"<",
	">",
	"!",
	"(",
	")",
	"{",
	"}",
	",",
	";",
	"?",
	":",
	"=",
];

const tokenize = (source: string): Token[] => {
	const tokens: Token[] = [];
	let i = 0;
	while (i < source.length) {
		const ch = source[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === "/" && source[i + 1] === "/") {
			while (i < source.length && source[i] !== "\n") i++;
			continue;
		}
		const numeric = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i));
		if (numeric) {
			tokens.push({ kind: "num", text: numeric[0], start: i, end: i + numeric[0].length });
			i += numeric[0].length;
			continue;
		}
		if (ch === '"' || ch === "'") {
			let j = i + 1;
			let text = "";
			while (j < source.length && source[j] !== ch) {
				if (source[j] === "\\" && j + 1 < source.length) j++;
				text += source[j++];
			}
			if (j >= source.length)
				throw new DslError("unterminated string literal", i, source.length);
			tokens.push({ kind: "str", text, start: i, end: j + 1 });
			i = j + 1;
			continue;
		}
		const ident = /^[A-Za-z_][A-Za-z_\d]*/.exec(source.slice(i));
		if (ident) {
			tokens.push({ kind: "id", text: ident[0], start: i, end: i + ident[0].length });
			i += ident[0].length;
			continue;
		}
		const op = operators.find((candidate) => source.startsWith(candidate, i));
		if (!op) throw new DslError(`unexpected character '${ch}'`, i, i + 1);
		tokens.push({ kind: "op", text: op, start: i, end: i + op.length });
		i += op.length;
	}
	tokens.push({ kind: "end", text: "", start: source.length, end: source.length });
	return tokens;
};

const precedence: Record<string, number> = {
	"||": 1,
	"&&": 2,
	"==": 3,
	"!=": 3,
	"<": 4,
	"<=": 4,
	">": 4,
	">=": 4,
	"+": 5,
	"-": 5,
	"*": 6,
	"/": 6,
	"%": 6,
	"**": 8,
};

const maxNesting = 400;
const maxDepth = 1000;

const childrenOf = (node: Expr | Stmt): (Expr | Stmt)[] => {
	switch (node.kind) {
		case "call":
			return node.args;
		case "bin":
			return [node.lhs, node.rhs];
		case "un":
			return [node.rhs];
		case "cond":
			return [node.cond, node.yes, node.no];
		case "if":
			return [node.cond, ...node.body, ...(node.elseBody ?? [])];
		case "var":
			return "expr" in node ? [node.expr] : [];
		case "assign":
		case "return":
		case "expr":
			return [node.expr];
		default:
			return [];
	}
};

const assertShallow = (statements: Stmt[]) => {
	const stack: [Expr | Stmt, number][] = statements.map((stmt) => [stmt, 1]);
	for (let entry = stack.pop(); entry; entry = stack.pop()) {
		const [node, depth] = entry;
		if (depth > maxDepth)
			throw new DslError("formula is nested too deeply", node.start, Math.max(node.end, node.start + 1));
		for (const child of childrenOf(node)) stack.push([child, depth + 1]);
	}
};

export const parse = (source: string): Stmt[] => {
	const tokens = tokenize(source);
	let pos = 0;
	let nesting = 0;
	const nested = <T>(build: () => T): T => {
		if (++nesting > maxNesting)
			throw new DslError("formula is nested too deeply", tokens[pos].start, Math.max(tokens[pos].end, tokens[pos].start + 1));
		const built = build();
		nesting--;
		return built;
	};
	const peek = () => tokens[pos];
	const next = () => tokens[pos++];
	const isOp = (text: string) => peek().kind === "op" && peek().text === text;
	const isWord = (text: string) => peek().kind === "id" && peek().text === text;
	const expectOp = (text: string) => {
		if (!isOp(text))
			throw new DslError(
				`expected '${text}'${peek().kind === "end" ? " but reached the end of the formula" : ` but found '${peek().text}'`}`,
				peek().start,
				Math.max(peek().end, peek().start + 1),
			);
		return next();
	};

	const block = (): Stmt[] => {
		expectOp("{");
		const body = statements(true);
		expectOp("}");
		return body;
	};

	const primary = (): Expr => nested(primaryNode);

	const primaryNode = (): Expr => {
		const token = next();
		if (token.kind === "num")
			return { kind: "num", value: Number(token.text), start: token.start, end: token.end };
		if (token.kind === "str")
			return { kind: "str", value: token.text, start: token.start, end: token.end };
		if (token.kind === "op" && token.text === "(") {
			const inner = expression();
			expectOp(")");
			return inner;
		}
		if (token.kind === "id") {
			if (token.text === "true" || token.text === "false")
				return {
					kind: "bool",
					value: token.text === "true",
					start: token.start,
					end: token.end,
				};
			if (token.text === "if") {
				expectOp("(");
				const cond = expression();
				expectOp(")");
				const body = block();
				let elseBody: Stmt[] | undefined;
				if (isWord("else")) {
					next();
					elseBody = isWord("if")
						? [
								{
									kind: "expr",
									expr: primary(),
									start: peek().start,
									end: peek().end,
								},
							]
						: block();
				}
				return { kind: "if", cond, body, elseBody, start: token.start, end: tokens[pos - 1].end };
			}
			if (isOp("(")) {
				next();
				const args: Expr[] = [];
				if (!isOp(")")) {
					args.push(expression());
					while (isOp(",")) {
						next();
						args.push(expression());
					}
				}
				const close = expectOp(")");
				return { kind: "call", name: token.text, args, start: token.start, end: close.end };
			}
			return { kind: "var", name: token.text, start: token.start, end: token.end };
		}
		throw new DslError(
			token.kind === "end"
				? "unexpected end of formula"
				: `unexpected '${token.text}'`,
			token.start,
			Math.max(token.end, token.start + 1),
		);
	};

	const unary = (): Expr => nested(unaryNode);

	const unaryNode = (): Expr => {
		if (isOp("-") || isOp("!")) {
			const op = next();
			const rhs = unary();
			return { kind: "un", op: op.text, rhs, start: op.start, end: rhs.end };
		}
		return primary();
	};

	const binary = (min: number): Expr => nested(() => binaryNode(min));

	const binaryNode = (min: number): Expr => {
		let lhs = unary();
		for (;;) {
			const token = peek();
			const level = token.kind === "op" ? precedence[token.text] : undefined;
			if (level === undefined || level < min) return lhs;
			next();
			const rhs = token.text === "**" ? binary(level) : binary(level + 1);
			lhs = { kind: "bin", op: token.text, lhs, rhs, start: lhs.start, end: rhs.end };
		}
	};

	const expression = (): Expr => nested(expressionNode);

	const expressionNode = (): Expr => {
		const cond = binary(1);
		if (!isOp("?")) return cond;
		next();
		const yes = expression();
		expectOp(":");
		const no = expression();
		return { kind: "cond", cond, yes, no, start: cond.start, end: no.end };
	};

	const statement = (): Stmt => {
		const token = peek();
		if (isWord("var")) {
			next();
			const name = next();
			if (name.kind !== "id")
				throw new DslError("expected a variable name", name.start, Math.max(name.end, name.start + 1));
			expectOp("=");
			const expr = expression();
			return { kind: "var", name: name.text, expr, start: token.start, end: expr.end };
		}
		if (isWord("return")) {
			next();
			const expr = expression();
			return { kind: "return", expr, start: token.start, end: expr.end };
		}
		if (isWord("skip")) {
			next();
			return { kind: "skip", start: token.start, end: token.end };
		}
		if (
			token.kind === "id" &&
			tokens[pos + 1].kind === "op" &&
			tokens[pos + 1].text === "="
		) {
			next();
			next();
			const expr = expression();
			return { kind: "assign", name: token.text, expr, start: token.start, end: expr.end };
		}
		const expr = expression();
		return { kind: "expr", expr, start: expr.start, end: expr.end };
	};

	const statements = (nested: boolean): Stmt[] => {
		const out: Stmt[] = [];
		for (;;) {
			while (isOp(";")) next();
			if (peek().kind === "end" || (nested && isOp("}"))) return out;
			out.push(statement());
			if (!isOp(";") && peek().kind !== "end" && !(nested && isOp("}")) && !isOp("}")) {
				const stray = peek();
				const previous = out[out.length - 1];
				if (source.slice(previous.end, stray.start).includes("\n")) continue;
				throw new DslError(
					`unexpected '${stray.text}'`,
					stray.start,
					Math.max(stray.end, stray.start + 1),
				);
			}
		}
	};

	const program = statements(false);
	if (peek().kind !== "end")
		throw new DslError(`unexpected '${peek().text}'`, peek().start, Math.max(peek().end, peek().start + 1));
	assertShallow(program);
	return program;
};

type Fn = { arity: number; builtin: string; run: (...args: number[]) => number };

const fn = (arity: number, builtin: string, run: (...args: number[]) => number): Fn => ({
	arity,
	builtin,
	run,
});

export const functions: Record<string, Fn> = {
	abs: fn(1, "DOUBLE_ABS", Math.abs),
	sqrt: fn(1, "DOUBLE_SQRT", Math.sqrt),
	cbrt: fn(1, "DOUBLE_CBRT", Math.cbrt),
	ceil: fn(1, "DOUBLE_CEIL", Math.ceil),
	floor: fn(1, "DOUBLE_FLOOR", Math.floor),
	round: fn(1, "DOUBLE_ROUND", Math.round),
	signum: fn(1, "DOUBLE_SIGNUM", (v) => (Number.isNaN(v) ? v : Math.sign(v))),
	ln: fn(1, "DOUBLE_LN", Math.log),
	log2: fn(1, "DOUBLE_LOG_2", Math.log2),
	log10: fn(1, "DOUBLE_LOG_10", Math.log10),
	exp: fn(1, "DOUBLE_EXP", Math.exp),
	sin: fn(1, "DOUBLE_SIN", Math.sin),
	cos: fn(1, "DOUBLE_COS", Math.cos),
	tan: fn(1, "DOUBLE_TAN", Math.tan),
	sinh: fn(1, "DOUBLE_SINH", Math.sinh),
	cosh: fn(1, "DOUBLE_COSH", Math.cosh),
	tanh: fn(1, "DOUBLE_TANH", Math.tanh),
	asin: fn(1, "DOUBLE_ASIN", Math.asin),
	acos: fn(1, "DOUBLE_ACOS", Math.acos),
	atan: fn(1, "DOUBLE_ATAN", Math.atan),
	asinh: fn(1, "DOUBLE_ASINH", Math.asinh),
	acosh: fn(1, "DOUBLE_ACOSH", Math.acosh),
	atanh: fn(1, "DOUBLE_ATANH", Math.atanh),
	min: fn(2, "DOUBLE_MIN", Math.min),
	max: fn(2, "DOUBLE_MAX", Math.max),
	pow: fn(2, "DOUBLE_POW", Math.pow),
	atan2: fn(2, "DOUBLE_ATAN2", Math.atan2),
};

const timeFunctions = new Set(["millisecondsSince", "secondsSince"]);

const binaryBuiltin: Record<string, string> = {
	"+": "DOUBLE_ADD",
	"-": "DOUBLE_SUB",
	"*": "DOUBLE_MUL",
	"/": "DOUBLE_DIV",
	"%": "DOUBLE_REM",
	"**": "DOUBLE_POW",
	"==": "DOUBLE_EQ",
	"!=": "DOUBLE_NE",
	"<": "DOUBLE_LT",
	"<=": "DOUBLE_LE",
	">": "DOUBLE_GT",
	">=": "DOUBLE_GE",
};

export type TypedInput = { name: string; type: DslType };

type Scope = {
	indexes: Map<string, number>;
	types: Map<string, DslType>;
	count: number;
};

export type Compiled = {
	returnType: DslType;
	node: unknown;
	inputs: TypedInput[];
	statements: Stmt[];
	indexes: Map<string, number>;
};

const isoTime = (text: string) => {
	const parsed = Date.parse(text);
	return Number.isNaN(parsed) ? undefined : parsed;
};

export const compile = (
	source: string,
	inputs: TypedInput[],
	declaredReturn?: DslType,
): { compiled?: Compiled; diagnostics: Diagnostic[] } => {
	const diagnostics: Diagnostic[] = [];
	let statements: Stmt[];
	try {
		statements = parse(source);
	} catch (error) {
		if (!(error instanceof DslError)) throw error;
		return {
			diagnostics: [{ span: { start: error.start, end: error.end }, message: error.message }],
		};
	}
	const scope: Scope = { indexes: new Map(), types: new Map(), count: 0 };
	for (const input of inputs) {
		scope.indexes.set(input.name, scope.count++);
		scope.types.set(input.name, input.type);
	}
	const report = (node: { start: number; end: number }, message: string) =>
		diagnostics.push({ span: { start: node.start, end: node.end }, message });
	const returns: DslType[] = [];

	const type = (expr: Expr): DslType => {
		switch (expr.kind) {
			case "num":
				return "NUMBER";
			case "bool":
				return "BOOLEAN";
			case "str":
				return "STRING";
			case "var": {
				const found = scope.types.get(expr.name);
				if (!found) {
					report(expr, `variable '${expr.name}' is not defined`);
					return "NUMBER";
				}
				return found;
			}
			case "call": {
				const args = expr.args.map(type);
				if (timeFunctions.has(expr.name)) {
					if (expr.args.length !== 1 || expr.args[0].kind !== "str")
						report(expr, `${expr.name} requires one ISO 8601 date time string`);
					else if (isoTime(expr.args[0].value) === undefined)
						report(expr.args[0], `'${expr.args[0].value}' is not a valid ISO 8601 date time`);
					return "NUMBER";
				}
				const known = functions[expr.name];
				if (!known) {
					report(expr, `unknown function '${expr.name}'`);
					return "NUMBER";
				}
				if (args.length !== known.arity)
					report(
						expr,
						`${expr.name} expects ${known.arity} argument${known.arity === 1 ? "" : "s"} but got ${args.length}`,
					);
				args.forEach((arg, index) => {
					if (arg !== "NUMBER")
						report(expr.args[index], `${expr.name} requires a NUMBER argument`);
				});
				return "NUMBER";
			}
			case "un": {
				const rhs = type(expr.rhs);
				const want = expr.op === "!" ? "BOOLEAN" : "NUMBER";
				if (rhs !== want) report(expr, `'${expr.op}' requires a ${want} operand`);
				return want;
			}
			case "bin": {
				const lhs = type(expr.lhs);
				const rhs = type(expr.rhs);
				if (expr.op === "&&" || expr.op === "||") {
					if (lhs !== "BOOLEAN" || rhs !== "BOOLEAN")
						report(expr, `'${expr.op}' requires BOOLEAN operands`);
					return "BOOLEAN";
				}
				const comparison = ["==", "!=", "<", "<=", ">", ">="].includes(expr.op);
				if (comparison && lhs === rhs && lhs !== "NUMBER" && (expr.op === "==" || expr.op === "!="))
					return "BOOLEAN";
				if (lhs !== "NUMBER" || rhs !== "NUMBER")
					report(expr, `'${expr.op}' requires NUMBER operands`);
				return comparison ? "BOOLEAN" : "NUMBER";
			}
			case "cond": {
				if (type(expr.cond) !== "BOOLEAN") report(expr.cond, "condition must be a BOOLEAN");
				const yes = type(expr.yes);
				const no = type(expr.no);
				if (yes !== no) report(expr, "both branches of '?:' must have the same type");
				return yes;
			}
			case "if": {
				if (type(expr.cond) !== "BOOLEAN") report(expr.cond, "condition must be a BOOLEAN");
				const yes = body(expr.body);
				const no = expr.elseBody ? body(expr.elseBody) : undefined;
				return yes ?? no ?? "NUMBER";
			}
		}
	};

	const body = (list: Stmt[]): DslType | undefined => {
		let last: DslType | undefined;
		list.forEach((stmt, index) => {
			switch (stmt.kind) {
				case "var": {
					const t = type(stmt.expr);
					if (scope.indexes.has(stmt.name))
						report(stmt, `variable '${stmt.name}' is already defined`);
					scope.indexes.set(stmt.name, scope.count++);
					scope.types.set(stmt.name, t);
					return;
				}
				case "assign": {
					const t = type(stmt.expr);
					const known = scope.types.get(stmt.name);
					if (!known) report(stmt, `variable '${stmt.name}' is not defined`);
					else if (known !== t) report(stmt, `cannot assign ${t} to ${known} variable '${stmt.name}'`);
					return;
				}
				case "return": {
					const t = type(stmt.expr);
					returns.push(t);
					last = t;
					return;
				}
				case "skip":
					return;
				case "expr": {
					const t = type(stmt.expr);
					if (index === list.length - 1) {
						returns.push(t);
						last = t;
					}
				}
			}
		});
		return last;
	};

	if (statements.length === 0)
		return {
			diagnostics: [{ span: { start: 0, end: Math.max(source.length, 1) }, message: "formula is empty" }],
		};
	body(statements);
	const returnType = returns[0] ?? declaredReturn ?? "NUMBER";
	if (returns.some((t) => t !== returnType))
		diagnostics.push({
			span: { start: 0, end: source.length },
			message: "all returned values must have the same type",
		});
	if (declaredReturn && returns.length > 0 && returnType !== declaredReturn)
		diagnostics.push({
			span: { start: 0, end: source.length },
			message: `formula returns ${returnType} but ${declaredReturn} was expected`,
		});
	if (diagnostics.length > 0) return { diagnostics };
	const indexes = new Map(scope.indexes);
	return {
		diagnostics,
		compiled: {
			returnType,
			inputs,
			statements,
			indexes,
			node: lower(statements, indexes),
		},
	};
};

const lowerExpr = (expr: Expr, indexes: Map<string, number>): unknown => {
	const go = (e: Expr) => lowerExpr(e, indexes);
	switch (expr.kind) {
		case "num":
			return { type: "doubleLiteral", doubleLiteral: { value: expr.value } };
		case "bool":
			return { type: "booleanLiteral", booleanLiteral: { value: expr.value } };
		case "str":
			return { type: "stringLiteral", stringLiteral: { value: expr.value } };
		case "var":
			return { type: "variable", variable: { variable: indexes.get(expr.name) } };
		case "call": {
			const known = functions[expr.name];
			return {
				type: "call",
				call: { function: known?.builtin ?? expr.name, arguments: expr.args.map(go) },
			};
		}
		case "un":
			return {
				type: "call",
				call: { function: expr.op === "!" ? "BOOLEAN_NOT" : "DOUBLE_NEG", arguments: [go(expr.rhs)] },
			};
		case "bin":
			if (expr.op === "&&")
				return { type: "and", and: { lhs: go(expr.lhs), rhs: go(expr.rhs) } };
			if (expr.op === "||")
				return { type: "or", or: { lhs: go(expr.lhs), rhs: go(expr.rhs) } };
			return {
				type: "call",
				call: { function: binaryBuiltin[expr.op], arguments: [go(expr.lhs), go(expr.rhs)] },
			};
		case "cond":
			return {
				type: "if",
				if: {
					condition: go(expr.cond),
					body: go(expr.yes),
					elseBody: go(expr.no),
				},
			};
		case "if":
			return {
				type: "if",
				if: {
					condition: go(expr.cond),
					body: lower(expr.body, indexes),
					elseBody: expr.elseBody ? lower(expr.elseBody, indexes) : undefined,
				},
			};
	}
};

const lower = (list: Stmt[], indexes: Map<string, number>): unknown => {
	const variables: number[] = [];
	const expressions = list.map((stmt) => {
		switch (stmt.kind) {
			case "var": {
				const index = indexes.get(stmt.name) as number;
				variables.push(index);
				return {
					type: "assign",
					assign: { variable: index, expression: lowerExpr(stmt.expr, indexes) },
				};
			}
			case "assign":
				return {
					type: "assign",
					assign: {
						variable: indexes.get(stmt.name),
						expression: lowerExpr(stmt.expr, indexes),
					},
				};
			case "return":
				return { type: "return", return: { expression: lowerExpr(stmt.expr, indexes) } };
			case "skip":
				return { type: "skip", skip: {} };
			default:
				return lowerExpr(stmt.expr, indexes);
		}
	});
	return { type: "block", block: { variables, expressions } };
};

export type Value = number | boolean | string | undefined;

class Skip {}

export const run = (
	compiled: Compiled,
	args: Value[],
	timeMs: number,
): Value => {
	const env = new Map<string, Value>();
	for (const [index, input] of compiled.inputs.entries())
		env.set(input.name, args[index]);
	const evalExpr = (expr: Expr): Value => {
		switch (expr.kind) {
			case "num":
			case "bool":
			case "str":
				return expr.value;
			case "var":
				return env.get(expr.name);
			case "call": {
				if (expr.name === "millisecondsSince")
					return timeMs - (isoTime((expr.args[0] as { value: string }).value) ?? 0);
				if (expr.name === "secondsSince")
					return Math.floor(timeMs / 1000) - Math.floor((isoTime((expr.args[0] as { value: string }).value) ?? 0) / 1000);
				const values = expr.args.map((arg) => asNumber(evalExpr(arg)));
				return functions[expr.name].run(...values);
			}
			case "un":
				return expr.op === "!" ? !evalExpr(expr.rhs) : -asNumber(evalExpr(expr.rhs));
			case "bin": {
				if (expr.op === "&&") return Boolean(evalExpr(expr.lhs)) && Boolean(evalExpr(expr.rhs));
				if (expr.op === "||") return Boolean(evalExpr(expr.lhs)) || Boolean(evalExpr(expr.rhs));
				const lhs = evalExpr(expr.lhs);
				const rhs = evalExpr(expr.rhs);
				if (typeof lhs !== "number" || typeof rhs !== "number") {
					if (expr.op === "==") return lhs === rhs;
					if (expr.op === "!=") return lhs !== rhs;
				}
				const a = asNumber(lhs);
				const b = asNumber(rhs);
				switch (expr.op) {
					case "+":
						return a + b;
					case "-":
						return a - b;
					case "*":
						return a * b;
					case "/":
						return a / b;
					case "%":
						return a % b;
					case "**":
						return a ** b;
					case "==":
						return a === b;
					case "!=":
						return a !== b;
					case "<":
						return a < b;
					case "<=":
						return a <= b;
					case ">":
						return a > b;
					default:
						return a >= b;
				}
			}
			case "cond":
				return evalExpr(expr.cond) ? evalExpr(expr.yes) : evalExpr(expr.no);
			case "if": {
				if (evalExpr(expr.cond)) return evalBody(expr.body);
				return expr.elseBody ? evalBody(expr.elseBody) : undefined;
			}
		}
	};
	const evalBody = (list: Stmt[]): Value => {
		let last: Value;
		for (const stmt of list) {
			switch (stmt.kind) {
				case "var":
				case "assign":
					env.set(stmt.name, evalExpr(stmt.expr));
					break;
				case "return":
					throw Object.assign(new Skip(), { value: evalExpr(stmt.expr) });
				case "skip":
					throw Object.assign(new Skip(), { value: undefined });
				case "expr":
					last = evalExpr(stmt.expr);
			}
		}
		return last;
	};
	try {
		return evalBody(compiled.statements);
	} catch (thrown) {
		if (thrown instanceof Skip) return (thrown as unknown as { value: Value }).value;
		throw thrown;
	}
};

const asNumber = (value: Value) => (typeof value === "number" ? value : typeof value === "boolean" ? Number(value) : Number.NaN);
