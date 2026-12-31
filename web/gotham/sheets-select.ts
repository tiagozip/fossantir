export const rangeBetween = (keys: string[], anchor: string | undefined, target: string): string[] => {
	const to = keys.indexOf(target);
	if (to < 0) return [];
	const from = anchor === undefined ? -1 : keys.indexOf(anchor);
	if (from < 0) return [target];
	return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
};

export const clickSelect = (current: Set<string>, keys: string[], anchor: string | undefined, target: string, extend: boolean): Set<string> => {
	if (extend) return new Set([...current, ...rangeBetween(keys, anchor, target)]);
	const next = new Set(current);
	if (next.has(target)) next.delete(target);
	else next.add(target);
	return next;
};

export const contextTargets = (current: Set<string>, keys: string[], target: string): string[] => (current.has(target) ? keys.filter((k) => current.has(k)) : [target]);

export const statusShortcut = (key: string, names: string[]): string | undefined => {
	const index = Number(key) - 1;
	return Number.isInteger(index) && index >= 0 ? names[index] : undefined;
};

export const stepFocus = (keys: string[], focus: string | undefined, delta: number): string | undefined => {
	if (!keys.length) return undefined;
	const at = focus === undefined ? -1 : keys.indexOf(focus);
	if (at < 0) return delta > 0 ? keys[0] : keys[keys.length - 1];
	return keys[Math.max(0, Math.min(keys.length - 1, at + delta))];
};

export const navTarget = (keys: string[], focus: string | undefined, key: string, page: number): string | undefined => {
	if (!keys.length) return undefined;
	if (key === "Home") return keys[0];
	if (key === "End") return keys[keys.length - 1];
	const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : key === "PageDown" ? Math.max(1, page) : key === "PageUp" ? -Math.max(1, page) : 0;
	if (!step) return undefined;
	return stepFocus(keys, focus, step);
};

const csvCell = (value: string) => {
	const safe = /^[=+\-@\t\r]/.test(value) && !/^[+-]?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (header: string[], rows: string[][]): string => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");

export const toTsv = (rows: string[][]): string => rows.map((r) => r.map((v) => v.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");

export const toggleHidden = (hidden: string[], key: string): string[] => (hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key]);

export const orderColumns = (all: string[], order: string[]): string[] => {
	const valid = order.filter((k, i) => all.includes(k) && order.indexOf(k) === i);
	return [...valid, ...all.filter((k) => !valid.includes(k))];
};

export const moveColumn = (all: string[], order: string[], hidden: string[], key: string, delta: -1 | 1): string[] => {
	const current = orderColumns(all, order);
	const visible = current.filter((k) => !hidden.includes(k));
	const from = visible.indexOf(key);
	const neighbor = visible[from + delta];
	if (from < 0 || !neighbor) return current;
	const a = current.indexOf(key);
	const b = current.indexOf(neighbor);
	const next = [...current];
	[next[a], next[b]] = [next[b], next[a]];
	return next;
};

export const dropColumn = (all: string[], order: string[], source: string, target: string): string[] => {
	const current = orderColumns(all, order);
	if (source === target || !current.includes(source) || !current.includes(target)) return current;
	const to = current.indexOf(target);
	const next = current.filter((key) => key !== source);
	next.splice(to, 0, source);
	return next;
};

export const copyResult = async (write: ((text: string) => Promise<void>) | undefined, text: string, count: number): Promise<string> => {
	const noun = count === 1 ? "row" : "rows";
	if (!write) return `Could not copy ${count} ${noun}: clipboard unavailable`;
	try {
		await write(text);
		return `Copied ${count} ${noun}`;
	} catch {
		return `Could not copy ${count} ${noun}: clipboard blocked`;
	}
};

export const csvFileName = (title: string): string => {
	const clean = title
		.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ")
		.replace(/\s+/g, " ")
		.replace(/^[.\s]+/, "")
		.slice(0, 120)
		.trim();
	return `${clean || "sheet"}.csv`;
};
