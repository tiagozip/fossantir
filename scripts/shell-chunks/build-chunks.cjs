const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const BUNDLES = path.join(ROOT, "bundles", "frontend");
const PATCHES = path.join(ROOT, "patches");
const CACHE = path.join(ROOT, "server", "data", "cache", "shell-chunk-index.json");

const apps = {
	"dev-ops": {
		global: "foundryMarketplacePackagingAppJsonpFunction",
		runtime: "5abf45cacd3aa805cebf73f3d7b434fd867d6c17a23e4b2e48ddc1a05b1a9872",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "19"],
	},
	"document-intelligence": {
		global: "foundryDocIntelAppJsonpFunction",
		runtime: "c5ed236d954b52c2a4867da2e7cfd9213323ae181c5096a3783c7fbf106b6412",
		family: "foundryNarrativeAppJsonpFunction",
		entries: ["107045", "699779", "860364", "19"],
	},
	artifacts: {
		global: "foundryArtifactsAppJsonpFunction",
		runtime: "9299e2bdcc4bd5947ea63e7407f497427763d0312d704e7fba0a45b9a485363a",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "697540", "952838", "981744", "922598", "832839", "19"],
		remap: { 832839: "860364" },
	},
	"foundry-rules": {
		global: "foundryTaurusWorkspaceAppJsonpFunction",
		runtime: "34c4ac3e6a6f65c41a442e7b05a0151b581c3f44061d57687ff251e829ad58dd",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "622220", "981744", "922598", "19"],
	},
	"data-ingestion-app": {
		global: "foundryDataIngestionAppJsonpFunction",
		runtime: "95cb7c2f9f2ab91c30e5be5f3e462710bd1e6fc0dee39f1af15dfd809549c727",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "622220", "981744", "922598", "19"],
	},
	model: {
		global: "foundryModelAppJsonpFunction",
		runtime: "6e8d3adcccea4ab6ea43562ff395afd5686e1ee7e537be54df709078928a309f",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "19", "832839", "292249", "922598", "981744", "699779", "697540", "952838"],
		remap: { 832839: "860364" },
	},
	"model-studio": {
		global: "foundryModelStudioAppJsonpFunction",
		runtime: "b47183eb8778ce857dac2b4cd22231473ab7bdf60416e15936c4e5ed082a768c",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["78338", "554853", "19", "922598", "107045", "618357", "952838", "699779", "981744"],
		remap: { 554853: "860364" },
		exportNames: { 78338: "SaveResourceDialogContent" },
	},
	ml: {
		global: "foundryMlAppJsonpFunction",
		runtime: "b8ac3f025a2a7f5fa2c09370cce91498537e8509c3e2e820a8e768486ee23521",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["832839", "19", "107045", "699779"],
		remap: { 832839: "860364" },
	},
	"cipher-app": {
		global: "foundryBellasoAppJsonpFunction",
		runtime: "d527d4f1ef0cbbbf343e1c73d47f00411dc0365e6eb4de6e1730fb1c93b6d872",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "697540", "952838", "981744", "922598", "832839", "19", "739092", "371387", "692139"],
		remap: { 832839: "860364" },
		synthesize: {
			692139:
				'function(e,t,n){"use strict";n.r(t),n.d(t,{MarketplaceRecentInstallationsPopover:()=>o,MarketplaceExamplesCard:()=>c});var r=n(222255),a=n(102227);let o=r.memo(function(){return r.createElement(a.AnchorButton,{minimal:!0,icon:"shop",text:"Marketplace",href:"/workspace/marketplace"})}),c=r.memo(function(){return null})}'
		},
	},
	evals: {
		global: "foundryEvalsFoundryAppJsonpFunction",
		runtime: "3df581eb37b904f5c5eac8ce091ff093d8ca188491f91c2d580d69a65ea62f4d",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "697540", "952838", "981744", "922598", "832839", "860364", "19"],
		remap: { 832839: "860364" },
	},
	hyperauto: {
		global: "foundryHyperautoAppJsonpFunction",
		runtime: "14bd192bdeda323fdf1d26d6cdf194b9c0e39e9d91d546e32748a35471c697ae",
		family: "foundryArtifactsAppJsonpFunction",
		entries: ["107045", "699779", "832839", "19"],
	},
	"issues-app": {
		global: "foundryIssuesAppJsonpFunction",
		runtime: "3587823666716f0ca2a14107352a7ed0a5a00b056ef2ec54670e1812c742abc6",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "860364", "19"],
	},
	linter: {
		global: "foundryLinterAppV2JsonpFunction",
		runtime: "21cd5370bec8ad27b67c841164b12f245ca6582d76a3f11367af7960d78b3f46",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "860364", "19", "922598", "234451", "981744"],
		exportNames: { 234451: "FavoriteSections" },
	},
	"machinery-app": {
		global: "foundryMachineryAppJsonpFunction",
		runtime: "06ebc0ed175afc88462fc473ce87555b841695c058d784eeed6ae09c45c38b61",
		family: "foundryAipAutopilotAppJsonpFunction",
		entries: ["107045", "699779", "775331", "19"],
		remap: { 775331: "860364" },
	},
	"object-monitoring": {
		global: "foundryObjectsMonitoringAppJsonpFunction",
		runtime: "3dfd68229e4ca5e77dbf33f1b0aca2ed4dd80da832da9366bc28b440d861afc3",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "775331", "19"],
	},
	"restricted-view": {
		global: "foundryRestrictedViewAppJsonpFunction",
		runtime: "cc293ab172bf8f1a94cc9b4a3f10224173f289ebc558f81a8770600bd1155952",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "860364", "697540", "952838", "981744", "922598", "832839", "19", "79794"],
		remap: { 79794: "86093" },
	},
	"time-series-catalog-app": {
		global: "foundryTimeSeriesCatalogAppJsonpFunction",
		runtime: "dc799ad941aee75f473bd5161acf4be19ed6f13161b15fd7e1b7a2380477eb3c",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["204377", "186883", "512103", "629750", "758788", "847295", "951689", "798787"],
	},
	walkthroughs: {
		global: "foundryAipAssistTutorialsAppJsonpFunction",
		runtime: "8eb5ee25716bda7f7911b3897b4da3fadd9142abafebb2b3fd13901c800a860b",
		family: "foundryAipAutopilotAppJsonpFunction",
		entries: ["107045", "852749", "608738", "448872"],
	},
	"model-catalog": {
		global: "foundryAipModelCatalogAppJsonpFunction",
		runtime: "41462b187e59397f91eec62c91717f5502a5f79efb2f48fd930794c27960f7d9",
		family: "foundryNarrativeAppJsonpFunction",
		entries: ["107045", "699779", "930565", "448872"],
		remap: { 930565: "860364" },
	},
	"solution-design": {
		global: "foundrySolutionDesignAppJsonpFunction",
		runtime: "bf9eae5387ee75f4a11e178f41b2c238223c1ab0dd50794bf3353fb1ea139b2b",
		family: "foundryHyperautoAppJsonpFunction",
		entries: ["107045", "699779", "673760", "19"],
	},
};

const MOD = /[,{](\d{2,7}):(?=function|\(?[\w$,]*\)?=>)/g;

const read = (file) => fs.readFileSync(path.join(BUNDLES, file), "utf8");

const capture = (file) => {
	const caught = [];
	const queue = [];
	queue.push = (item) => {
		caught.push(item);
		return 1;
	};
	const self = new Proxy({}, { get: () => queue, set: () => true });
	new Function("self", "window", read(file)).call(self, self, self);
	return caught[0];
};

const captureCache = new Map();
const modulesOf = (file) => {
	if (captureCache.has(file)) return captureCache.get(file);
	let mods = {};
	try {
		const pushed = capture(file);
		if (pushed?.[1]) {
			mods = {};
			for (const [id, fn] of Object.entries(pushed[1])) mods[id] = fn.toString();
		}
	} catch {}
	if (captureCache.size > 32) captureCache.delete(captureCache.keys().next().value);
	captureCache.set(file, mods);
	return mods;
};

const buildIndex = () => {
	if (fs.existsSync(CACHE)) return JSON.parse(fs.readFileSync(CACHE, "utf8"));
	const names = fs.readdirSync(BUNDLES).filter((name) => name.endsWith(".js"));
	const files = [];
	const globals = [];
	const index = {};
	const buf = Buffer.alloc(300);
	for (const name of names) {
		const full = path.join(BUNDLES, name);
		if (fs.statSync(full).size > 3e6) continue;
		const fd = fs.openSync(full, "r");
		const n = fs.readSync(fd, buf, 0, 300, 0);
		fs.closeSync(fd);
		const head = buf.slice(0, n).toString("latin1");
		const match = head.match(/self\.(\w+)\s*=\s*self\.\w+\s*\|\|\s*\[\]\)\.push\(\[\[/);
		if (!match) continue;
		const slot = files.length;
		files.push(name);
		globals.push(match[1]);
		const source = fs.readFileSync(full, "latin1");
		for (const m of source.matchAll(MOD)) {
			index[m[1]] ??= [];
			const list = index[m[1]];
			if (list.length < 40 && list[list.length - 1] !== slot) list.push(slot);
		}
	}
	fs.mkdirSync(path.dirname(CACHE), { recursive: true });
	fs.writeFileSync(CACHE, JSON.stringify({ files, globals, index }));
	return { files, globals, index };
};

const exportsOf = (source) => {
	const match = source.match(/\.d\([\w$]+,\{([^}]*)\}\)/);
	if (!match) return null;
	return match[1]
		.split(",")
		.map((entry) => entry.split(":")[0])
		.sort()
		.join(",");
};

const requireMatcher = (source) => {
	const match = source.match(/^function\s*\(\s*[\w$]+\s*,\s*[\w$]+\s*,\s*([\w$]+)\s*\)/);
	if (!match) return null;
	const name = match[1].replace(/\$/g, "\\$");
	return new RegExp(`(?<![\\w.$])(${name})\\((\\d{1,7})\\)`, "g");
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

const PROXY = /[,{](\d{1,7}):function\([\w$]+\)\{"use strict";[\w$]+\.exports=window\.(\w*Dll)\}/g;

const bodiesOf = (file) => {
	const source = fs.readFileSync(path.join(BUNDLES, file), "latin1");
	const marks = [...source.matchAll(MOD)];
	return marks.map((mark, i) => [mark[1], source.slice(mark.index + mark[0].length, i + 1 < marks.length ? marks[i + 1].index : source.length)]);
};

const blind = (body) => body.replace(/\b\d{2,7}\b/g, "#");

let dllCache = null;
const dllVariants = () => {
	if (dllCache) return dllCache;
	dllCache = {};
	for (const name of fs.readdirSync(BUNDLES)) {
		if (!name.endsWith(".js")) continue;
		if (fs.statSync(path.join(BUNDLES, name)).size > 1e7) continue;
		const fd = fs.openSync(path.join(BUNDLES, name), "r");
		const head = Buffer.alloc(20);
		fs.readSync(fd, head, 0, 20, 0);
		fs.closeSync(fd);
		if (!/^\(\(\)=>\{var [\w$]+=\{\d/.test(head.toString("latin1"))) continue;
		const source = fs.readFileSync(path.join(BUNDLES, name), "latin1");
		const m = source.match(/window\.(\w*Dll)=/);
		if (!m) continue;
		dllCache[m[1]] ??= [];
		dllCache[m[1]].push(name);
	}
	return dllCache;
};

let proxyCache = null;
const dllProxies = () => {
	if (proxyCache) return proxyCache;
	proxyCache = new Map();
	for (const file of fs.readdirSync(path.join(ROOT, "server", "shells"))) {
		if (!file.endsWith(".html")) continue;
		for (const script of scriptsOf(file.replace(/\.html$/, ""))) {
			if (!fs.existsSync(path.join(BUNDLES, script))) continue;
			const source = fs.readFileSync(path.join(BUNDLES, script), "latin1");
			for (const m of source.matchAll(PROXY)) proxyCache.set(m[1], m[2]);
		}
	}
	return proxyCache;
};

const dllMapOf = (app) => {
	const own = new Set(scriptsOf(app));
	const hostProxy = new Map();
	for (const script of own) {
		const source = fs.readFileSync(path.join(BUNDLES, script), "latin1");
		for (const m of source.matchAll(PROXY)) hostProxy.set(m[2], m[1]);
	}
	const inner = new Map();
	for (const [name, variants] of Object.entries(dllVariants())) {
		const mine = variants.find((file) => own.has(file));
		if (!mine) continue;
		const host = bodiesOf(mine);
		const exact = new Map();
		const fuzzy = new Map();
		for (const [id, body] of host) {
			if (!exact.has(body)) exact.set(body, id);
			fuzzy.set(blind(body), fuzzy.has(blind(body)) ? null : id);
		}
		const translate = new Map();
		for (const file of variants) {
			if (file === mine) continue;
			bodiesOf(file).forEach(([id, body], slot) => {
				const local = exact.get(body) ?? fuzzy.get(blind(body)) ?? host[slot]?.[0];
				if (local && local !== id) translate.set(id, local);
			});
		}
		inner.set(name, translate);
	}
	return { hostProxy, inner, proxies: dllProxies() };
};

const globalOf = (file) => {
	const fd = fs.openSync(path.join(BUNDLES, file), "r");
	const head = Buffer.alloc(300);
	const n = fs.readSync(fd, head, 0, 300, 0);
	fs.closeSync(fd);
	return head.slice(0, n).toString("latin1").match(/self\.(\w+)\s*=\s*self\.\w+\s*\|\|\s*\[\]\)\.push\(\[\[/)?.[1] ?? null;
};

const scriptsOf = (app) => {
	const html = fs.readFileSync(path.join(ROOT, "server", "shells", `${app}.html`), "utf8");
	return [...new Set([...html.matchAll(/frontend\/([0-9a-f]{64}\.js)/g)].map((m) => m[1]))].filter((file) => fs.existsSync(path.join(BUNDLES, file)));
};

const groupsFor = (files, entries) => {
	const found = new Map();
	for (const file of files) {
		let source;
		try {
			source = fs.readFileSync(path.join(BUNDLES, file), "latin1");
		} catch {
			continue;
		}
		for (const m of source.matchAll(/Promise\.all\(\[((?:[\w$]+\.e\("\d+"\),?)+)\]\)\.then\([\w$]+\.bind\([\w$]+,(\d+)\)\)/g)) {
			if (!entries.includes(m[2]) || found.has(m[2])) continue;
			found.set(m[2], [...m[1].matchAll(/"(\d+)"/g)].map((x) => x[1]));
		}
		for (const m of source.matchAll(/[\w$]+\.e\("(\d+)"\)\.then\([\w$]+\.bind\([\w$]+,(\d+)\)\)/g)) {
			if (!entries.includes(m[2]) || found.has(m[2])) continue;
			found.set(m[2], [m[1]]);
		}
	}
	return found;
};

const main = () => {
	const { files, globals, index } = buildIndex();
	const only = process.argv.slice(2);

	for (const [app, config] of Object.entries(apps)) {
		if (only.length && !only.includes(app)) continue;
		const runtime = read(`${config.runtime}.js`);
		const chunkHash = {};
		for (const m of runtime.matchAll(/[,{](\d{1,7}):"([0-9a-f]{64})"/g)) if (!chunkHash[m[1]]) chunkHash[m[1]] = m[2];
		const inlined = runtime.match(/else if\((\/\^.*?\$\/)\.test\(/);
		const alreadyLoaded = inlined ? new RegExp(inlined[1].slice(1, -1)) : /$^/;
		const present = (id) => alreadyLoaded.test(id) || (chunkHash[id] && fs.existsSync(path.join(BUNDLES, `${chunkHash[id]}.js`)));

		const eager = scriptsOf(app).filter((file) => globalOf(file) === config.global);
		const own = new Map();
		for (const file of eager) for (const [id, source] of Object.entries(modulesOf(file))) if (!own.has(id)) own.set(id, source);

		const familyModules = new Map();
		for (let slot = 0; slot < files.length; slot++) {
			if (globals[slot] !== config.family) continue;
			for (const [id, source] of Object.entries(modulesOf(files[slot]))) {
				const list = familyModules.get(id) ?? [];
				if (!list.some((other) => other.length === source.length)) list.push(source);
				familyModules.set(id, list);
			}
		}

		const versionCache = new Map();
		const versions = (id) => {
			if (versionCache.has(id)) return versionCache.get(id);
			const seen = new Set();
			const found = [...(familyModules.get(id) ?? [])];
			for (const source of found) seen.add(source.length);
			for (const slot of index[id] ?? []) {
				const source = modulesOf(files[slot])[id];
				if (!source || seen.has(source.length)) continue;
				seen.add(source.length);
				found.push(source);
			}
			versionCache.set(id, found);
			return found;
		};
		const resolvable = (source) => {
			const matcher = requireMatcher(source);
			if (!matcher) return true;
			for (const m of source.matchAll(matcher)) if (!index[m[2]] && !familyModules.has(m[2])) return false;
			return true;
		};

		const groups = groupsFor(eager, config.entries);
		const chunks = new Map();
		const renamed = new Set();
		const aliases = new Map();
		const appSls = [...own].find(([, source]) => /exports=window\.__\w+AppSlsAssetVariables\}?$/.test(source))?.[0];
		const report = [];

		for (const [entry, ids] of groups) {
			const missing = ids.filter((id) => !present(id));
			if (!missing.length) continue;
			const target = missing[0];
			const available = new Map(own);
			for (const id of ids) {
				if (!present(id)) continue;
				for (const [mid, source] of Object.entries(modulesOf(`${chunkHash[id]}.js`))) if (!available.has(mid)) available.set(mid, source);
			}
			const donorId = config.remap?.[entry] ?? entry;
			const synthesized = config.synthesize?.[entry];
			const exportName = config.exportNames?.[entry];
			const seed = synthesized ? [synthesized] : versions(donorId).filter((source) => !exportName || exportsOf(source)?.split(",").includes(exportName));
			if (!seed.length) {
				report.push(`${entry} no donor`);
				continue;
			}
			const modules = chunks.get(target) ?? new Map();
			chunks.set(target, modules);
			const bySignature = new Map();
			for (const [mid, source] of available) {
				const exported = exportsOf(source);
				if (!exported) continue;
				const key = exported.split(",").sort().join(",");
				if (key.split(",").length < 3) continue;
				const list = bySignature.get(key) ?? [];
				list.push([mid, source]);
				bySignature.set(key, list);
			}
			const twinOf = (dep, source) => {
				const exported = exportsOf(source);
				if (!exported) return null;
				const list = bySignature.get(exported.split(",").sort().join(","));
				if (list?.length !== 1) return null;
				const [mid, mine] = list[0];
				if (mid === dep) return null;
				return Math.abs(mine.length - source.length) / Math.max(mine.length, source.length) < 0.2 ? mid : null;
			};
			const needs = new Map();
			const scoreFor = (dep) => (candidate) => {
				const wanted = needs.get(dep);
				if (!wanted?.size) return 1;
				const exported = exportsOf(candidate);
				const set = exported === null ? null : new Set(exported.split(","));
				let total = 0;
				let hit = 0;
				for (const name of wanted) {
					if (plain.test(name)) continue;
					total++;
					if (set ? set.has(name) : new RegExp(`[.\\["']${name}\\b`).test(candidate)) hit++;
				}
				return total ? hit / total : 1;
			};
			const fitsFor = (dep) => (candidate) => scoreFor(dep)(candidate) === 1;
			const choose = (dep) => {
				const list = versions(dep);
				if (!list.length) return null;
				const score = scoreFor(dep);
				const rank = (candidate) => score(candidate) * 2 + (resolvable(candidate) ? 1 : 0);
				let best = list[0];
				let top = rank(best);
				for (const candidate of list.slice(1)) {
					const value = rank(candidate);
					if (value > top) {
						best = candidate;
						top = value;
					}
				}
				return best;
			};
			const unresolved = new Set();
			modules.set(entry, seed.filter(resolvable)[0] ?? seed[0]);
			needs.set(entry, new Set());
			for (let round = 0; round < 8; round++) {
				let changed = false;
				const queue = [...modules.keys()];
				const visited = new Set();
				while (queue.length) {
					const id = queue.pop();
					if (visited.has(id)) continue;
					visited.add(id);
					const source = modules.get(id);
					const matcher = requireMatcher(source);
					if (!matcher) continue;
					for (const m of source.matchAll(matcher)) {
						const dep = m[2];
						if (appSls && new RegExp(`\\(${dep}\\),\\w+="ERR_SLS_ASSET_EXTERNAL_SCRIPT_NOT_PROVIDED"`).test(source)) {
							aliases.set(dep, appSls);
							continue;
						}
						const wanted = needs.get(dep) ?? new Set();
						needs.set(dep, wanted);
						let grew = false;
						for (const name of neededExports(source, dep))
							if (!wanted.has(name)) {
								wanted.add(name);
								grew = true;
							}
						const held = modules.get(dep);
						if (held !== undefined && (!grew || fitsFor(dep)(held))) {
							queue.push(dep);
							continue;
						}
						const version = choose(dep);
						const mine = available.get(dep);
						if (held === undefined && mine !== undefined && !renamed.has(dep)) {
							if (!version) continue;
							const theirs = exportsOf(version);
							const ours = exportsOf(mine);
							if (ours === theirs && (theirs !== null || Math.abs(mine.length - version.length) / mine.length < 0.05)) continue;
							if (scoreFor(dep)(mine) >= scoreFor(dep)(version)) continue;
							renamed.add(dep);
						}
						if (!version) {
							unresolved.add(dep);
							continue;
						}
						if (held === undefined && mine === undefined && !aliases.has(dep)) {
							const twin = twinOf(dep, version);
							if (twin) aliases.set(dep, twin);
						}
						if (aliases.has(dep)) continue;
						if (held !== undefined && scoreFor(dep)(held) >= scoreFor(dep)(version)) {
							queue.push(dep);
							continue;
						}
						if (version !== held) changed = true;
						modules.set(dep, version);
						visited.delete(dep);
						queue.push(dep);
					}
				}
				if (!changed) break;
			}
			for (const id of missing.slice(1)) if (!chunks.has(id)) chunks.set(id, new Map());
			const unfit = [...modules.keys()].filter((id) => !fitsFor(id)(modules.get(id)));
			report.push(
				`${entry} -> ${target} (${modules.size} modules${unresolved.size ? `, unresolved ${[...unresolved].join(",")}` : ""}${unfit.length ? `, unfit ${unfit.join(",")}` : ""})`,
			);
		}

		const dll = dllMapOf(app);
		const slsHost = [...own].find(([, s]) => /exports=window\.__\w+SlsAssetVariables/.test(s))?.[0];
		const rewrite = (raw) => {
			const source = slsHost
				? raw.replace(/([\w$]+)\(\d{1,7}\)(,[\w$]+="ERR_SLS_ASSET_EXTERNAL_SCRIPT_NOT_PROVIDED")/g, `$1(${slsHost})$2`)
				: raw;
			const out = source.replace(/([\w$]+)\((\d{1,7})\)\((\d{1,7})\)/g, (whole, name, proxy, dep) => {
				const kind = dll.proxies.get(proxy);
				if (!kind || !dll.hostProxy.has(kind)) return whole;
				const translate = dll.inner.get(kind);
				return `${name}(${dll.hostProxy.get(kind)})(${translate?.get(dep) ?? dep})`;
			});
			const matcher = requireMatcher(out);
			if (!matcher) return out;
			return out.replace(matcher, (whole, name, dep) => {
				if (aliases.has(dep)) return `${name}(${aliases.get(dep)})`;
				return renamed.has(dep) ? `${name}("c${dep}")` : whole;
			});
		};
		const out = path.join(PATCHES, app);
		fs.mkdirSync(out, { recursive: true });
		const hashes = {};
		for (const [id, modules] of chunks) {
			const entries = [...modules].map(([mid, source]) => `${renamed.has(mid) ? `"c${mid}"` : mid}:${rewrite(source)}`);
			fs.writeFileSync(path.join(out, `${id}.js`), `(self.${config.global}=self.${config.global}||[]).push([["${id}"],{${entries.join(",\n")}}]);`);
			hashes[id] = chunkHash[id];
		}
		console.log(`== ${app}`);
		for (const line of report) console.log(`   ${line}`);
		console.log(`   hashes ${JSON.stringify(hashes, null, 0)}`);
	}
};

main();
