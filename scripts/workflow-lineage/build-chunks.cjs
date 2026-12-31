const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const BUNDLES = path.join(ROOT, "bundles", "frontend");
const OUT = path.join(ROOT, "patches", "workflow-lineage");
const GLOBAL = "foundryWorkflowBuilderJsonpFunction";

const chunks = [
	{ id: "96855", donor: "d32946e3" },
	{ id: "92582", donor: "1617992e" },
];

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

const LOADED = ["4123cee0e9b7ed5a297910854d4296c19db199a74d91d4ebe970b4eaea05c8ce", "8dc5c63c5a607ab683e13ce8f46ef8241ba7224a48d304556007279ef18d2957", "7a4b6ea31e278e1b81b11fe930b30f968653c98da3a3dfab07fc433e82ae6d96", "56d0c8f2ce303bd1a3ab87e608980d143df0fd4270dea94de33b469b308c73a8", "86ba2ac0d993b62da684da84b3100ba41b256f6fa78fe1c6a43d2273231bbdfc", "2ff7cc70d35dba88545dace1abe486da849ffd7738c3ccc4aae7de6764d2865a", "3f0f0ef0ab249162dfe5146fad696007e42817675cb6650ab0ab22714a08c89d", "36a53dfa8493b77c8c7724d89750fdc85d64d9c29b5bebe1b08ffdba69db14c0", "fbc7383eee56802a8dbf10b821312756937cc7d7eead0724f97437928bc9d3dd", "c98564f52c9ef3ec10c29c0218e5e147adf505a3a1ed101dc250ab46a70cafec", "aef7d9e5c0d580f96046ed8f9a276863582b66dc03d669cd8ac47389db703d64", "e9062c0ec6e8811fc80861d720b69a337236a4920581b755015e6f4c8a6e4cc2", "827bbc65af48515c3be8ef5fcbffc1972022948a09986220d58c4a328fde813d", "facce65605a8fa18e9ac6d52ed876d58ff9286ad52e5441597f924a1a644671f", "09574e6a930bc5088dd04dab956f68525e73b330af3bd5b9c82971f084d688f5", "344b871846841495711156f7a9b82d2ad438cec974f859ca0ddded439d0e8e49", "8a6fd21f1e5a3070788d57330299beecf16493d7df614a61fa6ac95755aab9f3", "a5b20a3288db0f1290d982c59d629d05a09f1359b088ba9aaf8ebdee31255a73", "fec7ca807f886596b9c586ed84445dee8dcb6ad90fdb2947317cbaa1fa771033", "c8477e1bc73ace30ef24ee71ca1d2acb61f62346f24f23cdcd9ed4ecc49bd8d6", "9e8206003ddbd7b7f31dfd66533b06c7dea917d722e59498fb752d42249c5bd3", "f9746c6314cbb36f7d2031b08143b290541c0cf28c7157fa63500a032dd21b07", "75f0a4326c2dc08e977d8f40f3985d7761d3617b012bd356660af6232f71e509", "d69ef67539a792a9c669922cfc9302764a76c3491bf6a695128990380ee053b6", "0cb702836fc98f17838768ac5c8dd17b7ac71200667361c3dc0ad96e06ff1b36", "e77e3c419975dc9459b8d832b7bf71b2fcb352512d7286ea3f02f6cd34c5a290"];
const loaded = new Set(LOADED.map((hash) => `${hash}.js`));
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
