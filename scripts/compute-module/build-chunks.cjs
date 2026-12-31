const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const BUNDLES = path.join(ROOT, "bundles", "frontend");
const OUT = path.join(ROOT, "patches", "compute-module");
const GLOBAL = "foundryComputeModuleAppJsonpFunction";

const chunks = [
	{ id: "96855", donor: "d32946e3" },
	{ id: "91423", donor: "8c81d6dd" },
	{ id: "92582", donor: "1617992e" },
];
const saveDialog = { id: "95047", donor: "6babd292", from: "285206", as: "795158" };
const empty = ["3900", "94010", "9662"];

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

const files = fs.readdirSync(BUNDLES).filter((name) => name.endsWith(".js"));
const jsonpFiles = [];
for (const file of files) {
	const fd = fs.openSync(path.join(BUNDLES, file), "r");
	const buf = Buffer.alloc(200);
	fs.readSync(fd, buf, 0, 200, 0);
	fs.closeSync(fd);
	const head = buf.toString();
	const match = head.match(/self\.(\w*(?:JsonpFunction|WebpackJsonp\w*))/);
	if (match) jsonpFiles.push({ file, global: match[1] });
}

const RUNTIME = fs.readFileSync(path.join(BUNDLES, "2f72cfba013a1683e7cea6c0b2e2e80642db31e7233936c34c69b4e31ea833a7.js"), "utf8");
const hashOf = (id) => RUNTIME.match(new RegExp(`[,{]${id}:"([0-9a-f]{64})"`))?.[1];
const loaded = new Set(
	["6edea791d9d0cb1af4cae9a002d26d40b031e2e92738980542d467c75d7df12d.js"].concat(
		["2762", "47748", "17334", "49935", "1710", "68012", "46048", "65258", "33947", "28668", "80840", "78657", "12841", "55651", "31966", "75164", "99171"].map((id) => `${hashOf(id)}.js`),
	),
);
const own = new Set();
const index = {};
const cache = new Map();
const modulesOf = (file) => {
	if (cache.has(file)) return cache.get(file);
	let mods = {};
	try {
		mods = capture(file)?.[1] ?? {};
	} catch {}
	cache.set(file, mods);
	if (cache.size > 6) cache.delete(cache.keys().next().value);
	return mods;
};
for (const { file, global } of jsonpFiles) {
	if (fs.statSync(path.join(BUNDLES, file)).size > 3e6) continue;
	const source = fs.readFileSync(path.join(BUNDLES, file), "utf8");
	for (const m of source.matchAll(/[,{](\d{2,7}):(?=function|\(?[\w$,]*\)?=>)/g)) {
		if (global === GLOBAL && loaded.has(file)) own.add(m[1]);
		if (!index[m[1]]) index[m[1]] = [];
		index[m[1]].push(file);
	}
}

const requireMatcher = (source) => {
	const match = source.match(/^function\s*\(\s*[\w$]+\s*,\s*[\w$]+\s*,\s*([\w$]+)\s*\)/);
	if (!match) return null;
	return new RegExp(`(?<![\\w.$])(${match[1].replace(/\$/g, "\\$")})\\((\\d{1,6})\\)`, "g");
};

const versions = (id) => {
	const seen = new Map();
	for (const file of (index[id] ?? []).slice(0, 12)) {
		const fn = modulesOf(file)[id];
		if (!fn) continue;
		const source = fn.toString();
		const entry = seen.get(source.length) ?? { source, n: 0 };
		entry.n++;
		seen.set(source.length, entry);
	}
	return [...seen.values()].sort((a, b) => b.n - a.n).map((v) => v.source);
};

const compose = (spec, donorModules) => {
	const modules = {};
	for (const [id, fn] of Object.entries(donorModules)) modules[id] = fn.toString();
	const queue = Object.keys(modules);
	const missing = [];
	while (queue.length) {
		const source = modules[queue.pop()];
		const matcher = requireMatcher(source);
		if (!matcher) continue;
		for (const m of source.matchAll(matcher)) {
			const dep = m[2];
			if (modules[dep] || own.has(dep)) continue;
			const [version] = versions(dep);
			if (!version) {
				missing.push(dep);
				continue;
			}
			modules[dep] = version;
			queue.push(dep);
		}
	}
	return { modules, missing };
};

const emit = (id, modules) => {
	const entries = Object.entries(modules).map(([key, source]) => `${key}:${source}`);
	fs.mkdirSync(OUT, { recursive: true });
	fs.writeFileSync(path.join(OUT, `${id}.js`), `(self.${GLOBAL}=self.${GLOBAL}||[]).push([["${id}"],{${entries.join(",\n")}}]);`);
	console.log(id, Object.keys(modules).length);
};

for (const spec of chunks) {
	const donor = files.find((name) => name.startsWith(spec.donor));
	const { modules, missing } = compose(spec, modulesOf(donor));
	if (missing.length) console.log(spec.id, "unresolved", missing.join(","));
	emit(spec.id, modules);
}

{
	const donor = files.find((name) => name.startsWith(saveDialog.donor));
	const donorModules = modulesOf(donor);
	const root = { [saveDialog.as]: donorModules[saveDialog.from] };
	const configureFile = files.find((name) => name.startsWith("65701ece"));
	const configureModules = modulesOf(configureFile);
	const reachable = new Set();
	const stack = ["154848"];
	const needed = new Set();
	while (stack.length) {
		const id = stack.pop();
		if (reachable.has(id)) continue;
		reachable.add(id);
		const fn = configureModules[id];
		if (!fn) continue;
		const source = fn.toString();
		const matcher = requireMatcher(source);
		if (!matcher) continue;
		for (const m of source.matchAll(matcher)) {
			if (configureModules[m[2]]) stack.push(m[2]);
			else if (!own.has(m[2])) needed.add(m[2]);
		}
	}
	for (const id of needed) {
		const [version] = versions(id);
		if (version) root[id] = version;
		else console.log("configure unresolved", id);
	}
	const { modules, missing } = compose(saveDialog, root);
	for (const id of missing.filter((m) => m !== "434234")) console.log(saveDialog.id, "unresolved", id);
	modules["434234"] = `function(e,t,a){"use strict";a.r(t),a.d(t,{a:()=>r});var n=a(222255);let r=({resource:e})=>n.createElement("span",null,e?.name??e?.rid??"")}`;
	emit(saveDialog.id, modules);
}

for (const id of empty) emit(id, {});
