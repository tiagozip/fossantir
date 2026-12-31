import table from "./client-addresses.json";

const HOME = "/ai-fde/api";

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const patternOf = (template: string) =>
	new RegExp(`^${template.split(/\{[^}]+\}/).map(escapeRe).join("[^/]+")}$`);

const byBase = Object.entries(table as Record<string, string[]>).map(([base, operations]) => ({
	base,
	operations: operations.map((operation) => {
		const space = operation.indexOf(" ");
		return { method: operation.slice(0, space), pattern: patternOf(operation.slice(space + 1)) };
	}),
}));

export const homePathOf = (method: string, path: string) => {
	const owner = byBase.find(({ base }) => path.startsWith(`${base}/`));
	if (!owner) return undefined;
	const rest = path.slice(owner.base.length);
	return owner.operations.some((operation) => operation.method === method && operation.pattern.test(rest))
		? `${HOME}${rest}`
		: undefined;
};
