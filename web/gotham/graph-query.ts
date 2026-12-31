type Term = { pattern: RegExp };

const escapeTerm = (text: string) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");

const toPattern = (term: string, exact: boolean) => {
	const body = escapeTerm(term).replace(/\*/g, ".*").replace(/\?/g, ".?");
	return new RegExp(exact ? `(^|\\W)${body}(\\W|$)` : body, "i");
};

const tokenize = (query: string) => {
	const tokens: { text: string; exact: boolean }[] = [];
	for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
		const text = (match[1] ?? match[2] ?? "").trim();
		if (text) tokens.push({ text, exact: match[1] !== undefined });
	}
	return tokens;
};

export const parseGraphQuery = (query: string) => {
	const groups: Term[][] = [];
	let current: Term[] = [];
	for (const token of tokenize(query)) {
		const upper = token.text.toUpperCase();
		if (!token.exact && upper === "AND") continue;
		if (!token.exact && upper === "OR") {
			if (current.length) groups.push(current);
			current = [];
			continue;
		}
		current.push({ pattern: toPattern(token.text, token.exact) });
	}
	if (current.length) groups.push(current);
	return groups;
};

export const matchesGraphQuery = (groups: Term[][], fields: string[]) => {
	if (!groups.length) return true;
	return groups.some((group) => group.every(({ pattern }) => fields.some((field) => pattern.test(field))));
};
