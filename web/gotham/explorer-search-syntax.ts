type SpanMatcher = (text: string) => [number, number] | undefined;

type QueryNode =
	| { kind: "leaf"; key: string; match: SpanMatcher }
	| { kind: "not"; child: QueryNode }
	| { kind: "and"; left: QueryNode; right: QueryNode }
	| { kind: "or"; left: QueryNode; right: QueryNode };

type Token =
	| { kind: "phrase"; value: string }
	| { kind: "term"; raw: string }
	| { kind: "and" }
	| { kind: "or" }
	| { kind: "not" }
	| { kind: "lparen" }
	| { kind: "rparen" };

type Op = "lparen" | "not" | "and" | "or";

export type ExplorerSyntaxQuery = {
	empty: boolean;
	root?: QueryNode;
	positive: SpanMatcher[];
};

const wordPattern = /[^\s,.;:!?()[\]{}"'/\\]+/g;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const boundedDamerau = (a: string, b: string, maxEdits: number) => {
	if (a === b) return 0;
	const m = a.length;
	const n = b.length;
	if (Math.abs(m - n) > maxEdits) return maxEdits + 1;
	let prev2 = new Uint16Array(n + 1);
	let prev = new Uint16Array(n + 1);
	let curr = new Uint16Array(n + 1);
	for (let j = 0; j <= n; j++) prev[j] = j;
	const inf = maxEdits + 1;
	for (let i = 1; i <= m; i++) {
		curr.fill(inf);
		const from = Math.max(1, i - maxEdits);
		const to = Math.min(n, i + maxEdits);
		if (i <= maxEdits) curr[0] = i;
		let rowMin = curr[0];
		for (let j = from; j <= to; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let best = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, prev2[j - 2] + 1);
			curr[j] = best;
			if (best < rowMin) rowMin = best;
		}
		if (rowMin > maxEdits) return inf;
		const next = prev2;
		prev2 = prev;
		prev = curr;
		curr = next;
	}
	return prev[n];
};

const substringMatcher = (needle: string): SpanMatcher => {
	if (!needle) return () => undefined;
	const regex = new RegExp(escapeRegex(needle), "iu");
	return (text) => {
		const match = regex.exec(text);
		return match ? [match.index, match.index + match[0].length] : undefined;
	};
};

const wordMatcher = (predicate: (word: string) => boolean): SpanMatcher => (text) => {
	wordPattern.lastIndex = 0;
	for (let match = wordPattern.exec(text); match; match = wordPattern.exec(text)) {
		if (predicate(match[0].toLowerCase())) return [match.index, match.index + match[0].length];
	}
	return undefined;
};

const globMatch = (pattern: string[], text: string) => {
	const chars = [...text];
	let at = 0;
	let pos = 0;
	let star = -1;
	let restart = 0;
	while (pos < chars.length) {
		if (pattern[at] === "*") {
			star = at++;
			restart = pos;
			continue;
		}
		if (pattern[at] === "?" || pattern[at] === chars[pos]) {
			at++;
			pos++;
			continue;
		}
		if (star < 0) return false;
		at = star + 1;
		pos = ++restart;
	}
	while (pattern[at] === "*") at++;
	return at === pattern.length;
};

const termMatcher = (raw: string): SpanMatcher => {
	const lower = raw.toLowerCase();
	if (!lower.includes("*") && !lower.includes("?") && lower.endsWith("~") && lower.length >= 3) {
		const base = lower.slice(0, -1);
		const maxEdits = base.length >= 5 ? 2 : 1;
		const allowDigits = /\d/.test(base);
		return wordMatcher((word) => (allowDigits || !/\d/.test(word)) && boundedDamerau(base, word, maxEdits) <= maxEdits);
	}
	if (lower.includes("*") || lower.includes("?")) {
		const pattern = [...lower];
		return wordMatcher((word) => globMatch(pattern, word));
	}
	return substringMatcher(lower);
};

const tokenize = (input: string): Token[] | undefined => {
	const tokens: Token[] = [];
	let i = 0;
	while (i < input.length) {
		const ch = input[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		if (ch === "(") {
			tokens.push({ kind: "lparen" });
			i++;
			continue;
		}
		if (ch === ")") {
			tokens.push({ kind: "rparen" });
			i++;
			continue;
		}
		if (ch === '"') {
			let end = i + 1;
			while (end < input.length && input[end] !== '"') end++;
			if (end >= input.length) return undefined;
			const phrase = input.slice(i + 1, end).trim();
			if (!phrase) return undefined;
			tokens.push({ kind: "phrase", value: phrase });
			i = end + 1;
			continue;
		}
		let end = i;
		while (end < input.length && !/[\s()"]/.test(input[end])) end++;
		const raw = input.slice(i, end);
		if (raw.length >= 2 && raw.startsWith("*") && raw.endsWith("*")) return undefined;
		if (raw === "AND") tokens.push({ kind: "and" });
		else if (raw === "OR") tokens.push({ kind: "or" });
		else if (raw === "NOT") tokens.push({ kind: "not" });
		else tokens.push({ kind: "term", raw });
		i = end;
	}
	return tokens;
};

const endsExpr = (token?: Token) => token?.kind === "phrase" || token?.kind === "term" || token?.kind === "rparen";
const startsExpr = (token?: Token) => token?.kind === "phrase" || token?.kind === "term" || token?.kind === "lparen" || token?.kind === "not";
const precedence = (op: Op) => (op === "not" ? 3 : op === "and" ? 2 : op === "or" ? 1 : 0);

const collectPositive = (root: QueryNode | undefined): SpanMatcher[] => {
	if (!root) return [];
	const out: SpanMatcher[] = [];
	const seen = new Set<string>();
	const stack: Array<{ node: QueryNode; negated: boolean }> = [{ node: root, negated: false }];
	while (stack.length) {
		const current = stack.pop();
		if (!current) continue;
		const { node, negated } = current;
		if (node.kind === "not") {
			stack.push({ node: node.child, negated: !negated });
			continue;
		}
		if (node.kind === "leaf") {
			if (!negated && !seen.has(node.key)) {
				seen.add(node.key);
				out.push(node.match);
			}
			continue;
		}
		stack.push({ node: node.right, negated });
		stack.push({ node: node.left, negated });
	}
	return out;
};

export const parseExplorerSyntax = (query: string): ExplorerSyntaxQuery => {
	const trimmed = query.trim();
	if (!trimmed) return { empty: true, positive: [] };
	const rawTokens = tokenize(trimmed);
	if (!rawTokens?.length) return { empty: false, positive: [] };
	const tokens: Token[] = [];
	for (const token of rawTokens) {
		if (endsExpr(tokens[tokens.length - 1]) && startsExpr(token)) tokens.push({ kind: "or" });
		tokens.push(token);
	}
	let depth = 0;
	for (let i = 0; i < tokens.length; i++) {
		const curr = tokens[i];
		const prev = tokens[i - 1];
		const next = tokens[i + 1];
		if (curr.kind === "lparen") {
			if (!startsExpr(next)) return { empty: false, positive: [] };
			depth++;
		} else if (curr.kind === "rparen") {
			if (!endsExpr(prev) || depth === 0) return { empty: false, positive: [] };
			depth--;
		} else if (curr.kind === "not") {
			if (!startsExpr(next)) return { empty: false, positive: [] };
		} else if (curr.kind === "and" || curr.kind === "or") {
			if (!endsExpr(prev) || !startsExpr(next)) return { empty: false, positive: [] };
		}
	}
	if (depth !== 0) return { empty: false, positive: [] };
	const ops: Op[] = [];
	const nodes: QueryNode[] = [];
	const leaves = new Map<string, QueryNode>();
	const applyOp = (op: Op) => {
		if (op === "not") {
			const child = nodes.pop();
			if (!child) return false;
			nodes.push({ kind: "not", child });
			return true;
		}
		const right = nodes.pop();
		const left = nodes.pop();
		if (!left || !right) return false;
		if (left.kind === "leaf" && right.kind === "leaf" && left.key === right.key) {
			nodes.push(left);
			return true;
		}
		nodes.push({ kind: op === "and" ? "and" : "or", left, right });
		return true;
	};
	for (const token of tokens) {
		if (token.kind === "phrase" || token.kind === "term") {
			const key = token.kind === "phrase" ? `phrase:${token.value.toLowerCase()}` : `term:${token.raw.toLowerCase()}`;
			let leaf = leaves.get(key);
			if (!leaf) {
				leaf = { kind: "leaf", key, match: token.kind === "phrase" ? substringMatcher(token.value) : termMatcher(token.raw) };
				leaves.set(key, leaf);
			}
			nodes.push(leaf);
			continue;
		}
		if (token.kind === "lparen") {
			ops.push("lparen");
			continue;
		}
		if (token.kind === "rparen") {
			while (ops.length && ops[ops.length - 1] !== "lparen") {
				const top = ops.pop();
				if (!top || !applyOp(top)) return { empty: false, positive: [] };
			}
			if (ops.pop() !== "lparen") return { empty: false, positive: [] };
			continue;
		}
		if (token.kind === "not") {
			ops.push("not");
			continue;
		}
		const prec = precedence(token.kind);
		while (ops.length && ops[ops.length - 1] !== "lparen" && precedence(ops[ops.length - 1]) >= prec) {
			const top = ops.pop();
			if (!top || !applyOp(top)) return { empty: false, positive: [] };
		}
		ops.push(token.kind);
	}
	while (ops.length) {
		const top = ops.pop();
		if (!top || top === "lparen" || !applyOp(top)) return { empty: false, positive: [] };
	}
	if (nodes.length !== 1) return { empty: false, positive: [] };
	const root = nodes[0];
	return { empty: false, root, positive: collectPositive(root) };
};

const evalIterative = (root: QueryNode, values: string[]): boolean => {
	const frames: Array<{ node: QueryNode; step: 0 | 1 | 2 }> = [{ node: root, step: 0 }];
	const results: boolean[] = [];
	while (frames.length) {
		const top = frames[frames.length - 1];
		const { node, step } = top;
		if (node.kind === "leaf") {
			frames.pop();
			results.push(values.some((value) => Boolean(node.match(value))));
			continue;
		}
		if (node.kind === "not") {
			if (step === 0) {
				top.step = 1;
				frames.push({ node: node.child, step: 0 });
			} else {
				frames.pop();
				results.push(!results.pop());
			}
			continue;
		}
		if (step === 0) {
			top.step = 1;
			frames.push({ node: node.left, step: 0 });
			continue;
		}
		if (step === 1) {
			const leftVal = results[results.length - 1];
			if ((node.kind === "and" && !leftVal) || (node.kind === "or" && leftVal)) {
				frames.pop();
				continue;
			}
			results.pop();
			top.step = 2;
			frames.push({ node: node.right, step: 0 });
			continue;
		}
		frames.pop();
	}
	return Boolean(results[0]);
};

export const matchesExplorerSyntax = (values: string[], parsed: ExplorerSyntaxQuery): boolean => {
	if (parsed.empty) return true;
	if (!parsed.root) return false;
	return evalIterative(parsed.root, values);
};

export const findSyntaxHighlight = (text: string, parsed: ExplorerSyntaxQuery): [number, number] | undefined => {
	let best: [number, number] | undefined;
	for (const matcher of parsed.positive) {
		const span = matcher(text);
		if (!span) continue;
		if (!best || span[0] < best[0] || (span[0] === best[0] && span[1] > best[1])) best = span;
	}
	return best;
};

export const isPlainKeywordQuery = (query: string) => {
	const trimmed = query.trim();
	if (!trimmed || /[\s()*?"]/.test(trimmed)) return false;
	if (trimmed === "AND" || trimmed === "OR" || trimmed === "NOT") return false;
	return !(trimmed.length >= 3 && trimmed.endsWith("~"));
};
