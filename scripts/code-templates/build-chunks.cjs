const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const BUNDLES = path.join(ROOT, "bundles", "frontend");
const OUT = path.join(ROOT, "patches", "code-templates");
const GLOBAL = "foundryCodeTemplatesAppJsonpFunction";
const BASE = JSON.parse(
	fs.readFileSync(path.join(__dirname, "base-modules.json"), "utf8"),
);

const chunks = [
	{ id: "64182", donor: "6babd292" },
	{ id: "75641", donor: "6a60a0d1" },
	{ id: "78725", donor: "02c56e31" },
	{ id: "81787", donor: "5fe296de" },
	{ id: "85879", donor: "1667f962" },
	{ id: "20969", donor: "f171dc6b" },
	{ id: "24488", donor: "049ea931" },
	{ id: "69410", donor: "ccc3a779" },
	{ id: "68748", donor: "a5be62e5" },
	{ id: "6206", donor: "9504e63e" },
	{ id: "20211", donor: "468a2b93" },
	{
		id: "87921",
		donor: "4bf21626",
		root: {
			id: "366650",
			as: "41701",
			find: "ExamplePreviewGroup:()=>p7",
			replace: "ExamplePreviewGroup:()=>p7,TemplateExamplesDialog:()=>pq",
		},
	},
];
const empty = ["76502", "32777", "74644", "15271"];

const capture = (file) => {
	const caught = [];
	const queue = [];
	queue.push = (item) => {
		caught.push(item);
		return 1;
	};
	const self = new Proxy({}, { get: () => queue, set: () => true });
	new Function("self", "window", fs.readFileSync(path.join(BUNDLES, file), "utf8")).call(self, self, self);
	return caught[0];
};

const cache = new Map();
const captured = (file) => {
	if (!cache.has(file)) cache.set(file, capture(file));
	return cache.get(file);
};

const buildIndex = () => {
	const idx = {};
	const files = {};
	for (const file of fs.readdirSync(BUNDLES)) {
		if (!file.endsWith(".js")) continue;
		if (fs.statSync(path.join(BUNDLES, file)).size > 3e6) continue;
		const source = fs.readFileSync(path.join(BUNDLES, file), "utf8");
		const head = source.slice(0, 200);
		if (!/JsonpFunction|WebpackJsonp/.test(head)) continue;
		const global = (head.match(/(\w*(?:Jsonp\w*|WebpackJsonp\w*))/) || [])[1];
		let pushed;
		try {
			pushed = capture(file);
		} catch {
			continue;
		}
		if (!pushed?.[1]) continue;
		files[file] = { g: global };
		for (const [id, fn] of Object.entries(pushed[1])) {
			if (!idx[id]) idx[id] = [];
			idx[id].push([file, fn.toString().length]);
		}
	}
	return { idx, files };
};

const exportsOf = (source) => {
	const match = source.match(/\.d\(\w+,\{([^}]*)\}\)/);
	if (!match) return null;
	return match[1]
		.split(",")
		.map((entry) => entry.split(":")[0])
		.sort()
		.join(",");
};

const requireMatcher = (source) => {
	const match = source.match(
		/^function\s*\(\s*[\w$]+\s*,\s*[\w$]+\s*,\s*([\w$]+)\s*\)/,
	);
	if (!match) return null;
	const name = match[1].replace(/\$/g, "\\$");
	return new RegExp(`(?<![\\w.$])(${name})\\((\\d{1,6})\\)`, "g");
};

const main = () => {
	const { idx, files } = buildIndex();
	const find = (prefix) => {
		const file = fs.readdirSync(BUNDLES).find((name) => name.startsWith(prefix) && name.endsWith(".js"));
		if (!file) throw new Error(`missing donor ${prefix}`);
		return file;
	};
	const global = new Map();
	const everyVersion = (id) => {
		if (global.has(id)) return global.get(id);
		const seen = new Set();
		const found = [];
		for (const [file, length] of idx[id] || []) {
			if (seen.has(length)) continue;
			seen.add(length);
			try {
				found.push(captured(file)[1][id].toString());
			} catch {}
		}
		global.set(id, found);
		return found;
	};
	const resolvable = (source) => {
		const matcher = requireMatcher(source);
		if (!matcher) return true;
		for (const m of source.matchAll(matcher)) {
			if (!idx[m[2]] && !BASE[m[2]]) return false;
		}
		return true;
	};
	const mostCommon = (list) => {
		const counts = {};
		for (const source of list) counts[source.length] = (counts[source.length] || 0) + 1;
		const length = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
		return list.find((source) => source.length === Number(length));
	};
	const neededExports = (source, id) => {
		const bound = source.match(new RegExp(`([\\w$]+)=[\\w$]+\\(${id}\\)`));
		if (!bound) return [];
		const name = bound[1].replace(/\$/g, "\\$");
		const used = [
			...source.matchAll(new RegExp(`(?<![\\w$.])${name}\\.([\\w$]+)`, "g")),
			...source.matchAll(new RegExp(`\\(0,${name}\\.([\\w$]+)\\)`, "g")),
		];
		return [...new Set(used.map((m) => m[1]))];
	};
	const plain = /^(default|prototype|call|apply|bind|length|name)$/;

	const compose = (spec) => {
		const donorFile = find(spec.donor);
		const family = files[donorFile].g;
		const familyVersions = {};
		for (const file of Object.keys(files).filter((name) => files[name].g === family)) {
			for (const [id, fn] of Object.entries(captured(file)[1])) {
				if (!familyVersions[id]) familyVersions[id] = [];
				familyVersions[id].push(fn.toString());
			}
		}
		const pick = (id) => {
			let list = familyVersions[id] || (everyVersion(id).length ? everyVersion(id) : null);
			if (!list) return null;
			const usable = list.filter(resolvable);
			if (usable.length && usable.length < list.length) list = usable;
			else if (!usable.length && everyVersion(id).filter(resolvable).length) list = everyVersion(id).filter(resolvable);
			if (id === "81928") {
				const full = everyVersion(id).filter((x) => /\bZT:/.test(x) && /\b_T:/.test(x) && /\bev:/.test(x));
				if (full.length) return full.sort((a, b) => b.length - a.length)[0];
			}
			return mostCommon(list);
		};
		const modules = {};
		const renamed = new Set();
		for (const [id, fn] of Object.entries(captured(donorFile)[1])) {
			if (spec.root && id === spec.root.id) {
				modules[spec.root.as] = fn.toString().replace(spec.root.find, spec.root.replace);
				continue;
			}
			modules[id] = fn.toString();
		}
		const queue = Object.keys(modules);
		while (queue.length) {
			const id = queue.pop();
			const source = modules[id];
			const matcher = requireMatcher(source);
			if (!matcher) continue;
			for (const m of source.matchAll(matcher)) {
				const dep = m[2];
				if (modules[dep]) continue;
				const needed = neededExports(source, dep);
				let version = pick(dep);
				if (needed.length && version) {
					const fits = (candidate) => {
						const exported = exportsOf(candidate);
						if (exported === null) return needed.every((name) => plain.test(name) || candidate.includes(name));
						const set = new Set(exported.split(","));
						return needed.every((name) => set.has(name) || plain.test(name));
					};
					if (!fits(version)) {
						const alternatives = (familyVersions[dep] || []).concat(everyVersion(dep)).filter(fits);
						if (alternatives.length) version = mostCommon(alternatives);
					}
				}
				if (BASE[dep]) {
					if (BASE[dep].s === null) {
						const same = (familyVersions[dep] || []).concat(everyVersion(dep)).find((x) => x.length === BASE[dep].l);
						if (same) continue;
					}
					if (!version) continue;
					const theirs = exportsOf(version);
					if (BASE[dep].s === theirs && (theirs !== null || Math.abs(BASE[dep].l - version.length) / BASE[dep].l < 0.05)) continue;
					renamed.add(dep);
				}
				if (!version) continue;
				modules[dep] = version;
				queue.push(dep);
			}
		}
		const rewrite = (source) => {
			const matcher = requireMatcher(source);
			if (!matcher) return source;
			return source.replace(matcher, (whole, name, dep) => (renamed.has(dep) ? `${name}("c${dep}")` : whole));
		};
		const entries = Object.entries(modules).map(
			([id, source]) => `${renamed.has(id) ? `"c${id}"` : id}:${rewrite(source)}`,
		);
		return `(self.${GLOBAL}=self.${GLOBAL}||[]).push([["${spec.id}"],{${entries.join(",\n")}}]);`;
	};

	fs.mkdirSync(OUT, { recursive: true });
	for (const spec of chunks) {
		const body = compose(spec);
		fs.writeFileSync(path.join(OUT, `${spec.id}.js`), body);
		console.log(spec.id, body.length);
	}
	for (const id of empty) {
		fs.writeFileSync(path.join(OUT, `${id}.js`), `(self.${GLOBAL}=self.${GLOBAL}||[]).push([["${id}"],{}]);`);
	}
};

main();
