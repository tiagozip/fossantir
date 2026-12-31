export type ClientOp = { service: string; op: string; method: string; path: string };

type Mod = {
	id: string;
	text: string;
	imports?: Map<string, string>;
	exports?: Map<string, string>;
	classes: Map<string, Map<string, ClientOp>>;
	known: Map<string, ClientOp[] | undefined>;
};

const IDENT = "[\\w$]{1,40}";
const HEADER = new RegExp(
	`(?<![\\w$])(${IDENT})=(?:function\\(\\)\\{function|class\\b)|(?<![\\w$.])class (${IDENT})(?=[ {])|bridge\\.call\\("([^"]+)","([^"]+)","([A-Z]+)","([^"]*)"`,
	"g",
);
const IMPORT = new RegExp(`(?<![\\w$.])(${IDENT})=${IDENT}\\((\\d{1,7})\\)`, "g");
const EXPORT = new RegExp(`(?<![\\w$])([\\w$]{1,80}):\\(\\)=>(${IDENT}(?:\\.[\\w$]{1,80})?)(?=[,}])`, "g");
const EXTENDS = new RegExp(`(?<![\\w$])(?:(${IDENT})=class(?: ${IDENT})?|class (${IDENT})) extends (${IDENT}(?:\\.[\\w$]{1,80})?)(?=\\{)`, "g");
const EXPORTED = -1;
const MAX_DEPTH = 9;
const MAX_BODY = 1500;
const MAX_SCOPE = 20_000;
const MAX_PARAMETER = 4000;
const MAX_ENUM = 8000;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const closeOf = (text: string, open: number, limit = 20_000) => {
	let depth = 0;
	for (let i = open; i < Math.min(text.length, open + limit); i++) {
		const c = text[i];
		if (c === '"' || c === "'" || c === "`") {
			for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
			continue;
		}
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
};

const expressionAt = (text: string, start: number) => {
	let depth = 0;
	for (let i = start; i < Math.min(text.length, start + 4000); i++) {
		const c = text[i];
		if (c === '"' || c === "'" || c === "`") {
			for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
			continue;
		}
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") {
			if (depth === 0) return text.slice(start, i);
			depth--;
		} else if (depth === 0 && (c === "," || c === ";")) return text.slice(start, i);
	}
	return "";
};

const argumentsAt = (text: string, open: number) => {
	const close = closeOf(text, open);
	if (close < 0) return [];
	const out: string[] = [];
	for (let at = open + 1; at < close; ) {
		const arg = expressionAt(text, at);
		if (!arg) break;
		out.push(arg);
		at += arg.length + 1;
	}
	return out;
};

type Expression = { at: number; text: string };

const calledWith = (e: string) => {
	if (!e.endsWith(")")) return undefined;
	for (let i = 0; i < e.length; i++) {
		if (e[i] === '"' || e[i] === "'" || e[i] === "`") {
			const quote = e[i];
			for (i++; i < e.length && e[i] !== quote; i++) if (e[i] === "\\") i++;
			continue;
		}
		if (!"([{".includes(e[i])) continue;
		const close = closeOf(e, i);
		if (close < 0) return undefined;
		if (close === e.length - 1 && e[i] === "(") {
			let at = i + 1;
			const args = argumentsAt(e, i).map((text) => {
				const arg = { at, text };
				at += text.length + 1;
				return arg;
			});
			return { callee: e.slice(0, i), args };
		}
		i = close;
	}
	return undefined;
};

const branches = (e: string): Expression[] => {
	const cuts: Array<{ at: number; size: number; kind: string }> = [];
	for (let i = 0; i < e.length; i++) {
		const c = e[i];
		if (c === '"' || c === "'" || c === "`") {
			for (i++; i < e.length && e[i] !== c; i++) if (e[i] === "\\") i++;
			continue;
		}
		if ("([{".includes(c)) {
			const close = closeOf(e, i);
			if (close < 0) return [];
			i = close;
			continue;
		}
		const pair = e.slice(i, i + 2);
		if (pair === "||" || pair === "??") cuts.push({ at: i++, size: 2, kind: "or" });
		else if (pair === "?.") i++;
		else if (c === "?" || c === ":") cuts.push({ at: i, size: 1, kind: c });
	}
	const question = cuts.find((cut) => cut.kind === "?");
	const used = question ? cuts.filter((cut) => cut.at >= question.at) : cuts;
	const starts = question ? used : [{ at: 0, size: 0, kind: "or" }, ...used];
	return starts.map((cut, i) => ({ at: cut.at + cut.size, text: e.slice(cut.at + cut.size, starts[i + 1]?.at ?? e.length) }));
};

export const createClientIndex = (addresses: Record<string, string>) => {
	const modules = new Map<string, Mod[]>();
	const seen = new Set<string>();
	const keyByAddress = new Map<string, string>();
	for (const [key, address] of Object.entries(addresses)) if (!keyByAddress.has(address)) keyByAddress.set(address, key);

	const add = (id: string, text: string) => {
		const hash = `${id}:${Bun.hash(text)}`;
		if (seen.has(hash)) return;
		seen.add(hash);
		const mod: Mod = { id, text: Buffer.from(text).toString(), classes: new Map(), known: new Map() };
		let current = "";
		if (text.includes("bridge.call("))
			for (const m of text.matchAll(HEADER)) {
				if (!m[3]) {
					current = m[1] ?? m[2];
					continue;
				}
				const op = { service: m[3], op: m[4], method: m[5], path: m[6] };
				addOps(mod, current, [op]);
			}
		modules.set(id, [...(modules.get(id) ?? []), mod]);
	};

	const opKey = (o: ClientOp) => `${o.service}.${o.op}.${o.method}.${o.path}`;
	const addOps = (mod: Mod, name: string, ops: Iterable<ClientOp>) => {
		const held = mod.classes.get(name) ?? new Map<string, ClientOp>();
		const before = held.size;
		for (const op of ops) held.set(opKey(op), op);
		mod.classes.set(name, held);
		return held.size > before;
	};

	const importsOf = (mod: Mod) => {
		mod.imports ??= new Map([...mod.text.matchAll(IMPORT)].map((m) => [m[1], m[2]]));
		return mod.imports;
	};
	const exportsOf = (mod: Mod) => {
		mod.exports ??= new Map([...mod.text.matchAll(EXPORT)].map((m) => [m[1], m[2]]));
		return mod.exports;
	};

	const classOf = (mod: Mod, ref: string, depth = 0): ClientOp[] | undefined => {
		if (!mod.known.has(ref)) mod.known.set(ref, findClass(mod, ref, depth));
		return mod.known.get(ref);
	};

	const findClass = (mod: Mod, ref: string, depth: number): ClientOp[] | undefined => {
		if (depth > MAX_DEPTH) return undefined;
		const dot = ref.indexOf(".");
		if (dot < 0) {
			const held = mod.classes.get(ref);
			return held && [...held.values()];
		}
		const target = importsOf(mod).get(ref.slice(0, dot));
		if (!target) return undefined;
		const found = (modules.get(target) ?? []).flatMap((variant) => {
			const local = exportsOf(variant).get(ref.slice(dot + 1));
			const ops = local && classOf(variant, local, depth + 1);
			return ops?.length ? [ops] : [];
		});
		if (!found.length) return undefined;
		const services = new Set(found.map((ops) => [...new Set(ops.map((o) => o.service))].sort().join()));
		return services.size === 1 ? found.flat() : undefined;
	};

	const agreed = (sets: Set<string>[]) => {
		const filled = sets.filter((s) => s.size);
		const shapes = new Set(filled.map((s) => [...s].sort().join()));
		return shapes.size === 1 ? filled[0] : new Set<string>();
	};

	const functionAt = (text: string, start: number) => {
		const params = closeOf(text, text.indexOf("(", start));
		if (params < 0) return "";
		const end = closeOf(text, text.indexOf("{", params));
		return end < 0 ? "" : text.slice(start, end + 1);
	};

	const definitionAt = (text: string, name: string, at: number): Expression | undefined => {
		if (/[\w$.]/.test(text[at - 1] ?? "")) return undefined;
		const next = text[at + name.length];
		if (next === "(" && text.slice(at - 9, at) === "function ") return { at: at - 9, text: functionAt(text, at - 9) };
		if (next !== "=" || /[=>]/.test(text[at + name.length + 1])) return undefined;
		return { at: at + name.length + 1, text: expressionAt(text, at + name.length + 1) };
	};

	const staysOpen = (text: string, from: number, to: number) => {
		if (to - from > MAX_SCOPE) return true;
		let depth = 0;
		for (let i = from; i < to; i++) {
			const c = text[i];
			if (c === '"' || c === "'") {
				for (i++; i < to && text[i] !== c; i++) if (text[i] === "\\") i++;
				continue;
			}
			if (c === "{") depth++;
			else if (c === "}" && --depth < 0) return false;
		}
		return true;
	};

	const isTopLevel = (text: string, from: number, to: number) => {
		for (let i = from; i < to; i++) {
			const c = text[i];
			if (c === '"' || c === "'" || c === "`") {
				for (i++; i < to && text[i] !== c; i++) if (text[i] === "\\") i++;
				continue;
			}
			if (c !== "{") continue;
			const close = closeOf(text, i, to - i);
			if (close < 0) return false;
			i = close;
		}
		return true;
	};

	const isParameter = (text: string, name: string, at: number, after: number) => {
		const from = Math.max(after, at - MAX_PARAMETER);
		const n = escapeRe(name);
		const re = new RegExp(`(?:\\((?:[^()]*,)?${n}(?:,[^()]*)?\\)|(?<![\\w$.])${n}(?==>))(=>)?(\\{)?`, "g");
		return [...text.slice(from, at).matchAll(re)].some((m) => {
			const body = from + m.index + m[0].length;
			if (m[2]) return staysOpen(text, body, at);
			const arrow = m[1] ? body : text.startsWith("=>", body) ? body + 2 : -1;
			if (arrow < 0) return false;
			if (text[arrow] === "{") return staysOpen(text, arrow + 1, at);
			return arrow + expressionAt(text, arrow).length >= at;
		});
	};

	const topLevelDefinition = (mod: Mod, name: string) => {
		const start = mod.id === "head" ? 0 : mod.text.indexOf("{") + 1;
		for (let i = mod.text.indexOf(name, start); i >= 0; i = mod.text.indexOf(name, i + 1)) {
			const found = definitionAt(mod.text, name, i);
			if (found && isTopLevel(mod.text, start, i)) return found;
		}
		return undefined;
	};

	const definitionOf = (mod: Mod, name: string, at: number) => {
		if (at === EXPORTED) return topLevelDefinition(mod, name);
		for (let i = at > 0 ? mod.text.lastIndexOf(name, at - 1) : -1; i >= 0; i = i ? mod.text.lastIndexOf(name, i - 1) : -1) {
			const found = definitionAt(mod.text, name, i);
			if (!found || !staysOpen(mod.text, found.at + found.text.length, at)) continue;
			return isParameter(mod.text, name, at, found.at + found.text.length) ? undefined : found;
		}
		if (isParameter(mod.text, name, at, 0)) return undefined;
		for (let i = mod.text.indexOf(name, at); i >= 0; i = mod.text.indexOf(name, i + 1)) {
			const found = definitionAt(mod.text, name, i);
			if (found) return found;
		}
		return undefined;
	};

	const memberOf = (mod: Mod, name: string, member: string, at: number, depth: number): Set<string> => {
		const p = escapeRe(member);
		const definition = definitionOf(mod, name, at);
		if (definition?.text.startsWith("{")) {
			const property = new RegExp(`[{,]"?${p}"?:`).exec(definition.text);
			if (property) {
				const start = definition.at + property.index + property[0].length;
				return keysOf(mod, { at: start, text: expressionAt(mod.text, start) }, depth + 1);
			}
		}
		const holder = mod.text.indexOf(`${name}||(${name}={})`);
		if (holder < 0) return new Set();
		const open = Math.max(0, holder - MAX_ENUM);
		const near = mod.text.slice(open, holder + MAX_ENUM);
		const alias = new RegExp(`(?<![\\w$])(${IDENT})=${escapeRe(name)}\\|\\|`).exec(near)?.[1]
			?? [...near.slice(0, holder - open).matchAll(/function\((\w+)\)\{/g)].pop()?.[1];
		if (!alias) return new Set();
		const values = new Set([...near.matchAll(new RegExp(`(?:(?<![\\w$.])${escapeRe(alias)}|\\(${escapeRe(name)}=\\{\\}\\)\\))\\.${p}="([^"]+)"`, "g"))].map((m) => m[1]));
		return values.size === 1 ? values : new Set();
	};

	const importedKeys = (mod: Mod, names: string[], depth: number) => {
		const target = importsOf(mod).get(names[0]);
		if (!target) return new Set<string>();
		return agreed(
			(modules.get(target) ?? []).map((variant) => {
				const local = exportsOf(variant).get(names[1]);
				if (!local) return new Set<string>();
				const text = names[2] ? `${local}.${names[2]}` : local;
				return keysOf(variant, { at: EXPORTED, text }, depth + 1);
			}),
		);
	};

	const keysOf = (mod: Mod, expression: Expression, depth = 0): Set<string> => {
		const lead = expression.text.length - expression.text.trimStart().length;
		const e = expression.text.trim();
		const at = expression.at === EXPORTED ? EXPORTED : expression.at + lead;
		if (!e || depth > MAX_DEPTH) return new Set();
		const inner = (text: string, offset: number) => keysOf(mod, { at: at + offset, text }, depth + 1);
		const literal = /^"([^"]*)"$/.exec(e);
		if (literal) {
			if (!literal[1].startsWith("/")) return new Set(/^[A-Za-z][\w-]*$/.test(literal[1]) ? [literal[1]] : []);
			const key = keyByAddress.get(literal[1].replace(/\/$/, ""));
			return new Set(key ? [key] : []);
		}
		const template = /^`((?:[^`$]|\$\{[\w$]+\})*)`$/.exec(e);
		if (template) {
			const names = [...template[1].matchAll(/\$\{([\w$]+)\}/g)];
			const values = names.map((m) => [...inner(m[1], 0)]);
			if (values.some((v) => v.length !== 1)) return new Set();
			let i = 0;
			return new Set([template[1].replace(/\$\{[\w$]+\}/g, () => values[i++][0])]);
		}
		if (/^await /.test(e)) return inner(e.slice(6), 6);
		if (e.startsWith("(") && closeOf(e, 0) === e.length - 1) return inner(e.slice(1, -1), 1);
		const arrow = /^(?:async ?)?(?:\([^()]*\)|[\w$]+)=>/.exec(e);
		if (arrow && e[arrow[0].length] !== "{") return inner(e.slice(arrow[0].length), arrow[0].length);
		const called = calledWith(e);
		if ((arrow || /^(?:async )?function\b/.test(e)) && closeOf(e, e.indexOf("{")) === e.length - 1) {
			if (e.length > MAX_BODY) return new Set();
			return new Set([...e.matchAll(/(?<![\w$])return(?=[ (`"])/g)].flatMap((m) => [...inner(expressionAt(e, m.index + 6), m.index + 6)]));
		}
		const choices = branches(e);
		if (choices.length > 1) return new Set(choices.flatMap((c) => [...inner(c.text, c.at)]));
		const bridge = /^new (?:[\w$]+\.)?\w*Bridge\(\{/.exec(e);
		if (bridge) {
			const base = /baseUrl:/.exec(e);
			return base ? inner(expressionAt(e, base.index + 8), base.index + 8) : new Set();
		}
		const names = e.replace(/^\(0,([\w$.]+)\)(?=\(\)$)/, "$1").replace(/\(\)$/, "").split(".");
		if (names.length <= 3 && names.every((name) => /^[\w$]{1,80}$/.test(name))) {
			if (importsOf(mod).has(names[0]) && names.length > 1) return importedKeys(mod, names, depth);
			if (names.length === 2) return memberOf(mod, names[0], names[1], at, depth);
			if (names.length === 3) return new Set();
			const definition = definitionOf(mod, names[0], at);
			return definition ? keysOf(mod, definition, depth + 1) : new Set();
		}
		if (!called) return new Set();
		const { callee, args } = called;
		if (args.length !== 1 && !/^\(\)=>"\//.test(args[0]?.text ?? "")) return new Set();
		const lookup = /^"([A-Za-z][\w-]*)"$/.exec(args[0].text);
		const factory = /^\(?(?:async )?function\b|^\(?\(?[\w$,]*\)?=>/.test(callee);
		if (lookup) return /^(?:\(0,[\w$.]+\)|[\w$]+)$/.test(callee) || factory ? new Set([lookup[1]]) : new Set();
		return /^(?:\(0,[\w$.]+\)|[\w$.]+(?:\(\))?)$/.test(callee) ? inner(args[0].text, args[0].at) : new Set();
	};

	const wrap = (mod: Mod, name: string, ops: ClientOp[], index: number) => {
		const before = mod.text.slice(Math.max(0, index - 3000), index);
		const arg = expressionAt(mod.text, mod.text.indexOf("(", index + 4) + 1);
		const owner = [...before.matchAll(new RegExp(`(?<![\\w$])(${IDENT})=class\\b|(?<![\\w$.])class (${IDENT})(?=[ {])`, "g"))].pop();
		const built = [...before.matchAll(/constructor\(([\w$]+)[^)]*\)\{/g)].pop();
		if (!owner || !built || built.index < owner.index || (built[1] !== arg && !(arg === "this.bridge" && before.slice(built.index).includes(`this.bridge=${built[1]}`)))) return undefined;
		const open = built.index + built[0].length - 1;
		const close = closeOf(before, open);
		if (close >= 0) return undefined;
		const wrapper = owner[1] ?? owner[2];
		return wrapper === name ? undefined : { wrapper, changed: addOps(mod, wrapper, ops) };
	};

	const resolve = () => {
		const clients = new Set([...modules].filter(([, variants]) => variants.some((v) => v.classes.size)).map(([id]) => id));
		const related = new Set([...modules.values()].flat().filter((mod) => mod.classes.size));
		const importers = new Map<string, Mod[]>();
		for (const variants of modules.values())
			for (const mod of variants)
				for (const target of new Set(importsOf(mod).values())) {
					const held = importers.get(target);
					if (held) held.push(mod);
					else importers.set(target, [mod]);
				}
		const reexports = (mod: Mod, target: string) => {
			const names = new Set([...importsOf(mod)].filter(([, id]) => id === target).map(([name]) => name));
			if ([...exportsOf(mod).values()].some((local) => names.has(local.split(".")[0]))) return true;
			return [...names].some((name) => mod.text.includes(`new ${name}.`) || mod.text.includes(` extends ${name}.`));
		};
		const queue = [...clients];
		for (let target = queue.pop(); target; target = queue.pop())
			for (const mod of importers.get(target) ?? []) {
				related.add(mod);
				if (clients.has(mod.id) || !reexports(mod, target)) continue;
				clients.add(mod.id);
				queue.push(mod.id);
			}
		const all = [...related];
		const referencesIn = (mod: Mod, lead: string) => {
			const names = [
				...mod.classes.keys(),
				...[...importsOf(mod)].filter(([, target]) => clients.has(target)).map(([name]) => `${name}.`),
			].map(escapeRe);
			if (!names.length) return [];
			const locals = names.filter((n) => !n.endsWith("\\."));
			const imported = names.filter((n) => n.endsWith("\\."));
			const choices = [
				...(locals.length ? [`(?:${locals.join("|")})`] : []),
				...(imported.length ? [`(?:${imported.join("|")})[\\w$]{1,80}`] : []),
			];
			return [...mod.text.matchAll(new RegExp(`${lead}(${choices.join("|")})(?=[,()])`, "g"))];
		};
		for (let round = 0; round < 4; round++) {
			let changed = false;
			for (const mod of all) mod.known.clear();
			for (const mod of all) {
				for (const m of mod.text.matchAll(EXTENDS)) {
					const ops = classOf(mod, m[3]);
					if (ops?.length && addOps(mod, m[1] ?? m[2], ops)) changed = true;
				}
				if (!mod.text.includes("constructor(")) continue;
				for (const m of referencesIn(mod, "(new )")) {
					const ops = classOf(mod, m[2]);
					if (ops?.length && wrap(mod, m[2], ops, m.index)?.changed) changed = true;
				}
			}
			if (!changed) break;
		}
		for (const mod of all) mod.known.clear();
		const found = new Map<string, Map<string, Set<string>>>();
		const record = (ops: ClientOp[], keys: Set<string>, pattern: string) => {
			for (const op of ops) {
				const held = found.get(opKey(op)) ?? new Map<string, Set<string>>();
				for (const key of keys) held.set(key, (held.get(key) ?? new Set()).add(pattern));
				found.set(opKey(op), held);
			}
		};
		for (const mod of all)
			for (const m of referencesIn(mod, "(new |\\()")) {
				const ops = classOf(mod, m[2]);
				if (!ops?.length) continue;
				if (m[1] === "new ") {
					const open = m.index + m[0].length;
					if (mod.text[open] !== "(") continue;
					const [bridge = ""] = argumentsAt(mod.text, open);
					const parameter = new RegExp(`(?<![\\w$.])${escapeRe(bridge)}=>(?:[^,;]|,(?!["\\w$]))*$`).test(mod.text.slice(Math.max(0, m.index - 80), m.index));
					if (/^[\w$]+$/.test(bridge) && parameter) {
						const arrow = mod.text.lastIndexOf(`${bridge}=>`, m.index);
						const end = arrow + expressionAt(mod.text, arrow).length;
						const paren = mod.text[arrow - 1] === "(" && mod.text[end] === ",";
						const key = paren ? expressionAt(mod.text, end + 1) : "";
						record(ops, keysOf(mod, { at: end + 1, text: key }), "arrow with key");
						continue;
					}
					record(ops, keysOf(mod, { at: open + 1, text: bridge }), "new with bridge");
					continue;
				}
				const comma = m.index + m[0].length;
				const wrapped = mod.text[comma] === ")" && mod.text[comma + 1] === ",";
				if (mod.text[comma] === ")" && mod.text.slice(m.index - 2, m.index) === "})") {
					const before = mod.text.slice(Math.max(0, m.index - 600), m.index);
					const start = [...before.matchAll(/\((?=\(?([\w$]+)\)?=>\{|function\(([\w$]+)\)\{)/g)].filter((f) => closeOf(before, f.index) === before.length - 1).pop();
					const parameter = start && (start[1] ?? start[2]);
					if (!parameter) continue;
					const built = new RegExp(`fetchClient(?:OrUndefined)?\\(${escapeRe(parameter)},"([\\w-]+)"\\)`, "g");
					record(ops, new Set([...before.slice(start.index).matchAll(built)].map((f) => f[1])), "client function");
					continue;
				}
				if (mod.text[comma] !== "," && !wrapped) continue;
				const helper = /(fetchClient(?:OrUndefined)?)$/.exec(mod.text.slice(Math.max(0, m.index - 24), m.index))?.[1];
				const at = comma + (wrapped ? 2 : 1);
				const keys = keysOf(mod, { at, text: expressionAt(mod.text, at) });
				if (!helper && ![...keys].some((key) => Object.hasOwn(addresses, key) || /(?:Api|Dispatchless)$/.test(key))) continue;
				record(ops, keys, wrapped ? "wrapped class" : (helper ?? "client helper"));
			}
		return found;
	};

	return { add, resolve, opKey };
};
