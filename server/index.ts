import "./lib/boot-check";
import { existsSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { file, type Server, type ServerWebSocket, serve } from "bun";
import { type BundleAlias, rewriteAlias } from "./lib/bundle-alias";
import {
	authenticate,
	clientIp,
	readCookie,
	secureTokenCookie,
	SESSION_COOKIE,
	withToken,
} from "./lib/auth";
import { pg } from "./db";
import { authorize, checkRequest, READ, WRITE } from "./lib/access";
import { installProcessGuards } from "./lib/process-guards";
import { auditRequest, recordAudit } from "./lib/audit";
import { type ChunkFetchConfig, chunkFetchFor, chunkFetchSetup } from "./lib/chunk-fetch";
import { configuredCorsOrigin, corsPreflight, withCors } from "./lib/cors";
import { oauth2PublicEndpoint, oauth2ScopeDenial } from "./services/multipass-oauth2";
import { currentUser, userContext } from "./lib/current-user";
import { mapRenderingSocketData } from "./services/map-rendering-service-ws";
import { loadProviders } from "./lib/llm-providers";
import { stopAllPods } from "./lib/compute-module-pods";
import { gitUser, handleGit } from "./lib/git-transport";
import { handleLogin, isPublicPath, safeReturn, sameOrigin } from "./lib/login";
import { publicLinkRoute } from "./lib/public-links";
import { indexPersistedQueries } from "./lib/persisted-queries";
import { checkRateLimit, consumeRateLimit, rateLimitResponse } from "./lib/rate-limit";
import {
	beginRequest,
	countRateLimited,
	decorate,
	inFlightCount,
	isDatabaseUnavailable,
	isDraining,
	limitBody,
	logJson,
	logLine,
	metricsTokenMatches,
	probeResponse,
	renderMetrics,
	requestIdFor,
	startDraining,
	unavailableResponse,
	withRequestId,
} from "./lib/ops";
import { loadStreams } from "./lib/streams";
import { logStub } from "./lib/stub-log";
import { demoData } from "./lib/demo-data";
import { registerDemoSeed } from "./lib/demo-seed";
import { extraSeedFiles, registerExtraSeed } from "./lib/seed-extra";
import { buildStaticAssetMap } from "./lib/static-assets";
import { flush, restoreMissingFiles } from "./lib/store";
import { productTraits } from "./lib/product-flavor";
import { gothamApplicationRoutes, gothamDefaultHref } from "./lib/gotham-apps";
import { gothamPublicAsset, gothamWorkspacePage } from "./services/gotham";
import { upgradeChatSocket } from "./lib/gotham-chat";
import { isWebApp, type WebApp, webAppScript } from "./lib/webapps";
import { platformBranding } from "./lib/workspace-settings-store";
import { dispatch, loadServices, serviceCount } from "./router";
import { logicSocketData } from "./services/_logic-execution";
import { canOpenApplication } from "./services/approvals";
import { storedColorSchemes } from "./services/backpack";
import { upgradeCommentsSubscription } from "./services/comments";
import { codeAssistSocketData } from "./services/code-assist-proxy";
import { fusionSocketData } from "./services/fusion";
import { fusionFileConversionSocket } from "./services/fusion-file-conversion";
import { containerProxyResponse } from "./services/code-workspaces";
import { graphqlSubscriptionSocketData } from "./services/graphql-subscriptions";
import { upgradeStreamProxy } from "./services/foundry-stream-proxy";
import { monocleGraphqlSocketData } from "./services/monocle-ws";
import { unauthorized } from "./services/multipass";
import { warmObjectTypes } from "./services/object-set-service";
import { objectSetWatcherSocketData } from "./services/object-set-watcher";
import { upgradeTunnel } from "./services/on-prem-proxy";
import { applyDeveloperMode } from "./lib/developer-mode";
import { notepadSocketData, notepadSocketRefusal } from "./services/notepad";
import { websocketShimData } from "./services/websocket-shims";
import { codeTemplatesBundleAliases } from "./lib/code-templates-chunks";
import { computeModuleBundleAliases } from "./lib/compute-module-chunks";
import { datasetAppBundleAliases } from "./lib/dataset-app-chunks";
import { workflowLineageBundleAliases } from "./lib/workflow-lineage-chunks";
import { aipAutopilotBundleAliases } from "./lib/aip-autopilot-chunks";
import { controlPanelBundleAliases } from "./lib/control-panel-chunks";
import { developerBranchingBundleAliases } from "./lib/developer-branching-chunks";
import { developerConsoleBundleAliases } from "./lib/developer-console-chunks";
import { devOpsBundleAliases } from "./lib/dev-ops-chunks";
import { granularPermissionsBundleAliases } from "./lib/granular-permissions-chunks";
import { machineryAppBundleAliases } from "./lib/machinery-app-chunks";
import { restrictedViewBundleAliases } from "./lib/restricted-view-chunks";
import { mBundleAliases } from "./lib/m-chunks";
import { shellChunkBundleAliases } from "./lib/shell-chunks";
import { cdmPublishRequestRedirect, legacyDataIntegrationRedirect } from "./lib/legacy-route";
import { pilotAppBundleAliases, pilotAppPath } from "./lib/pilot-app-chunks";
import { profileRedirect } from "./lib/profile-route";

type SocketHandlers = {
	open?: (ws: ServerWebSocket<unknown>) => void;
	message?: (ws: ServerWebSocket<unknown>, message: string | Buffer) => void;
	close?: (ws: ServerWebSocket<unknown>) => void;
};

const ROOT = import.meta.dir;
const BUNDLES = join(ROOT, "..", "bundles", "frontend");
const SHELLS = join(ROOT, "shells");
const CAPTURED = join(ROOT, "captured");
const PATCHES = resolve(ROOT, "..", "patches");
const patch = (name: string) => join(PATCHES, name);
const PORT = Number(process.env.PORT ?? 5173);
const FETCH_SETUP = chunkFetchSetup();
const inflight = new Map<string, Promise<Uint8Array | undefined>>();
const bundleAliases: Record<string, BundleAlias> = {
	"50a923957a569270ec8123417de3953c628cb3082d8884a5f04175487e5f4f56.js": {
		from: "../../patches/vortex-resource-title.js",
	},
	"f2c6f69bc83ac62a3564592261bc1e8c6595933d59fce1bd7d9d467af34293ca.js": {
		from: patch("model-resource-title.js"),
	},
	"5f5c7faa219ee148ca66a1c03bc7b257475a887106d9c62c171ddf4c3976e172.js": {
		from: patch("machinery-resource-title.js"),
	},
	"1e9366f6613818bca0ac1233a3f47aff1efac3287edc7edbbf6a826da7e3e47b.js": {
		from: "1e9366f6613818bca0ac1233a3f47aff1efac3287edc7edbbf6a826da7e3e47b.js",
		force: true,
		replaces: [
			[
				"if(!IA.v.isAddObjectRule(t))return;let a=n(t.addObjectRule.objectTypeId)",
				'if(!IA.v.isAddObjectRule(t)||""===t.addObjectRule.objectTypeId)return;let a=n(t.addObjectRule.objectTypeId)',
			],
		],
	},
	"ce36dd65d3d68f92a36c89731c3ed794a433ef7b7f1a1612bdfb98c9e8a7974a.js": {
		from: "ce36dd65d3d68f92a36c89731c3ed794a433ef7b7f1a1612bdfb98c9e8a7974a.js",
		force: true,
		replaces: [
			[
				"fetchSelectedUser=async e=>{try{await this.props.loadUser(e),this.handleDirectlySelectRow(0),this.setState({hasMoreUsers:!1,scrollToTop:!0})}finally{this.setState({isFinishedSearching:!0})}}",
				"fetchSelectedUser=async e=>{try{await this.props.loadUser(e),this.props.history.replace(e),this.setState({hasMoreUsers:!1,scrollToTop:!0})}finally{this.setState({isFinishedSearching:!0})}}",
			],
			[
				"handleDirectlySelectRow=e=>{this.props.history.replace(this.props.users[e].id)}",
				"handleDirectlySelectRow=e=>{let t=this.props.users[e];null!=t&&this.props.history.replace(t.id)}",
			],
		],
	},
	"673a7876a28001c06dc6251f78ea4640c2861070dd0ba21994695ae5b858ec07.js": {
		from: patch("aip-analyst-resource-title.js"),
	},
	"e8a0b43b6afa9f1c6fdf311ed911975de0e1d6e7969bf68ab8e4dc2e34858d24.js": {
		from: patch("aip-analyst-helper-contents.js"),
	},
	"be703a66785b2741387a984efd46424446bf42a0a566dfe71f632f13efae4e01.js": {
		from: "a5e66981d467acd454bcd55aa5c32e2076b2d3612397e0fdbe1688b302e661d5.js",
		replace: [
			"self.foundryVertexCarbonRendererPluginsJsonpFunction",
			"self.foundryAipAnalystAppJsonpFunction",
		],
		append: patch("aip-analyst-resource-selector.js"),
	},
	"a3515729bdf7fb207fd244211b8623a5ef8371cab28c764f59275869f4498426.js": {
		from: patch("contour-move-dialog.js"),
	},
	"38e746ebc750414ae5d0978e44be36721bb037e8e23bc84af8be06f8405a53ec.js": {
		from: patch("contour-share-dialog.js"),
	},
	"119833c5194417a0e3caa51fd184feefcd851a5bfd2ef3fee64959c2cae467ec.js": {
		from: patch("contour-expression-board.js"),
	},
	"9c090588d3f01df8553457cf0273988f996a9058bce34d44ee0adc1a9c6d46e0.js": {
		from: patch("aip-analyst-create-global-branch-dialog.js"),
	},
	"5bd97fac0f1473092afaa6a858b06c3ee99ee933d840734fd87c404c5a98f0b5.js": {
		from: patch("aip-analyst-create-global-branch-dialog.js"),
	},
	"badb05ec8c46896011f2cdd2a45fb4f0d5e3f01c6ff0ac6909aca4187de8a2d6.css": {
		from: patch("aip-analyst-branch-dialog.css"),
	},
	"f13d1941f1b2bb39e7fb277033c4bdee6ed42c321cb9000834359d47772d42d3.css": {
		from: patch("aip-analyst-branch-dialog.css"),
	},
	"01db491185cda9b27608a58fab4b4e4805cc4a8814a89f41b4fb6bee59a91e37.js": {
		from: "../../patches/hyperauto-resource-title.js",
	},
	"d31da405d0a8a1481c72ae987d48c870682fc3afa83950fc8bbfeb8330d86556.js": {
		from: "../../patches/solution-design-resource-title.js",
	},
	"1c10474fb23bc9839a1b18d20baa7d2f43765cb8e28eb90846c46c616176f7ca.js": {
		from: "../../patches/walkthroughs-resource-title.js",
	},
	"4e35faa565ba5c64eb7d9bbabde61c19efc2092a8d7a3ed1dc02be6f80c22840.js": {
		from: "../../patches/walkthroughs-resource-title.js",
	},
	"9c2a053fa39dfdcc116674a6ffd280044b1bd7f466e99f36633f3c17618671de.js": {
		from: "../../patches/walkthroughs-resource-title.js",
	},
	"4de442ae9f03a3057718b4684498df109262632b4124008a3f0b3f45f53cbf57.js": {
		from: "../../patches/walkthroughs-select-panel.js",
	},
	"1c40ababba6eb2d375ceadf671de22b6b12cb9e7e69198d6a63237b8577799a6.js": {
		from: "../../patches/model-studio-resource-title.js",
	},
	"9bc2e8006f1619de50b9e3879ea054db135478aa0d96617c025041e81687ed8f.js": {
		from: "../../patches/model-studio-save-dialog.js",
	},
	"0268f0570560e9f3dc5d842c7041cd6c62233fc6c802b7985d96a04fe50492c9.js": {
		from: "../../patches/walkthroughs-save-dialog.js",
	},
	"98bd592bf57d64c36d674bd1651a559bfbe248f27d31b327d5899cb2989607be.js": {
		from: "../../patches/walkthroughs-save-dialog.js",
	},
	"bcdff6992fbcf69418e4023f14ac3286e8bcdf8b65d17f51a1af1e82ee25b812.js": {
		from: "../../patches/walkthroughs-save-dialog.js",
	},
	"2d5b444500fd9eb210a573e174457e36ec46d2ac01daeba854dffa4207a17c4f.css": {
		from: "f36e9ffe97b4c17038537c95beb4ba3ba69e25d207f2bf6696c9d9459b5c878f.css",
	},
	...codeTemplatesBundleAliases(),
	...computeModuleBundleAliases(),
	...workflowLineageBundleAliases(),
	...aipAutopilotBundleAliases(),
	...controlPanelBundleAliases(),
	...datasetAppBundleAliases(),
	...developerBranchingBundleAliases(),
	...developerConsoleBundleAliases(),
	...devOpsBundleAliases(),
	...granularPermissionsBundleAliases(),
	...machineryAppBundleAliases(),
	...restrictedViewBundleAliases(),
	...mBundleAliases(),
	...shellChunkBundleAliases(),
};
const appBundleAliases: [string, Record<string, BundleAlias>][] = [
	[pilotAppPath, pilotAppBundleAliases()],
];

const remoteBytes = async (fetchConfig: ChunkFetchConfig, remote: string) => {
	const proc = Bun.spawn(
		[
			"ssh",
			"--",
			fetchConfig.host,
			`curl -sf --compressed --max-time 60 -H "Cookie: PALANTIR_TOKEN=$(cat ${fetchConfig.tokenPath})" ${fetchConfig.origin}${remote}`,
		],
		{ stdout: "pipe", stderr: "ignore" },
	);
	const bytes = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
	await proc.exited;
	return bytes;
};

const staticAssets = buildStaticAssetMap(SHELLS);

const remotePaths = (name: string) => {
	const cas = `/assets/content-addressable-storage/frontend/${name}`;
	const statics = [...staticAssets]
		.filter(([, casPath]) => casPath === cas)
		.map(([staticPath]) => staticPath);
	return [cas, ...statics];
};

const STATIC_PREFIX = "/assets/static/";
const SAFE_STATIC_PATH = /^[A-Za-z0-9._/-]+$/;
const staticCachePath = (path: string) =>
	join(BUNDLES, "static", path.slice(STATIC_PREFIX.length));

const fetchStatic = (fetchConfig: ChunkFetchConfig | undefined, path: string) => {
	const rel = path.slice(STATIC_PREFIX.length);
	if (!fetchConfig || !SAFE_STATIC_PATH.test(rel) || rel.includes(".."))
		return undefined;
	const pending = inflight.get(path);
	if (pending) return pending;
	const job = (async () => {
		const bytes = await remoteBytes(fetchConfig, path);
		if (!bytes.length) return undefined;
		await Bun.write(staticCachePath(path), bytes);
		console.log(`[fetched] ${path} ${bytes.length}`);
		return bytes;
	})().finally(() => inflight.delete(path));
	inflight.set(path, job);
	return job;
};

const fetchMissing = (fetchConfig: ChunkFetchConfig | undefined, name: string) => {
	if (!fetchConfig || !/^[0-9a-f]{64}\.[a-z0-9]{2,6}$/.test(name))
		return undefined;
	const pending = inflight.get(name);
	if (pending) return pending;
	const job = (async () => {
		for (const remote of remotePaths(name)) {
			const bytes = await remoteBytes(fetchConfig, remote);
			if (!bytes.length) continue;
			const sha = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
			if (sha !== name.split(".")[0]) continue;
			await Bun.write(join(BUNDLES, name), bytes);
			if (name.endsWith(".js"))
				indexPersistedQueries(new TextDecoder().decode(bytes));
			console.log(`[fetched] ${name} ${bytes.length} from ${remote}`);
			return bytes;
		}
		return undefined;
	})().finally(() => inflight.delete(name));
	inflight.set(name, job);
	return job;
};

const CONTENT_TYPE: Record<string, string> = {
	js: "application/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	svg: "image/svg+xml",
	ico: "image/x-icon",
	json: "application/json; charset=utf-8",
	html: "text/html; charset=utf-8",
	woff2: "font/woff2",
	woff: "font/woff",
	ttf: "font/ttf",
	otf: "font/otf",
};

const ctFor = (name: string) =>
	CONTENT_TYPE[name.split(".").pop() ?? ""] ?? "application/octet-stream";

const capturedMap = new Map<string, string>();
const walk = (dir: string) => {
	if (!existsSync(dir)) return;
	for (const entry of readdirSync(dir).sort()) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			walk(full);
			continue;
		}
		const rel = full
			.slice(CAPTURED.length + 1)
			.replace(/\.body(\.\d+\.\d+)?$/, "")
			.replace(/__\d+$/, "");
		if (!capturedMap.has(rel)) capturedMap.set(rel, full);
	}
};
walk(CAPTURED);

const shells = existsSync(SHELLS)
	? new Set(
			readdirSync(SHELLS)
				.filter((f) => f.endsWith(".html"))
				.map((f) => f.replace(".html", "")),
		)
	: new Set<string>();

const mapFlags = [
	"783ca4a1-8eb3-47f4-a72b-dd4da6b5da18",
	"4bb633d8-f6dc-4f84-8fcc-794dfb35a10c",
];
const WEBSOCKET_SUBSCRIPTION_FLAG = "2a9dd198-4df2-48f8-bdca-7059c8284427";
const WEBSOCKET_SUBSCRIPTION_SHELLS = new Set(["code-workspaces", "code"]);
const RESOURCE_MANAGEMENT_ENROLLMENT_RID =
	"ri.resource-policy-manager..resource-management-enrollment.fossantir";

const APP_INDEX_REDIRECTS = new Map([
	[
		"/workspace/dataset",
		"/workspace/dataset/preview/ri.foundry.main.dataset.flights",
	],
	["/workspace/aip", "/workspace/aip-autopilot/"],
	["/workspace/link", "/workspace/compass/home"],
	["/workspace/templates", "/workspace/templates/splash"],
	["/workspace/fusion", "/workspace/compass"],
	["/workspace/ml", "/workspace/ml/library"],
	["/workspace/model", "/workspace/model/info/ri.models.main.model.demo"],
	["/workspace/splash", "/workspace/compass/home"],
	["/workspace/cipher-app", "/workspace/cipher-app/splash"],
	["/workspace/object-view", "/workspace/object-view/ri.phonograph2-objects.main.object.customers.1"],
	[
		"/workspace/restricted-view",
		"/workspace/restricted-view/preview/ri.gps.main.restricted-view.flights",
	],
]);

const SLASH_ONLY_SHELLS = new Set([
	"/workspace/apps",
	"/workspace/checkpoints-app",
	"/workspace/agent-studio-app",
	"/workspace/map-layer-app",
	"/workspace/developer-console",
	"/workspace/developer",
	"/workspace/custom-widgets",
	"/workspace/functions",
	"/workspace/m",
	"/workspace/object-view-editor",
	"/workspace/retention-app",
]);
const FUNCTIONS_PLAYGROUND_FLAG = "f1309156-f0f2-4917-8aa8-0c4f61851066";
const SEEDED_FUNCTION_RID =
	"ri.function-registry.main.function.sum-order-amounts";
const SEEDED_GRANULAR_PERMISSIONS_DATASET_RID =
	"ri.foundry.main.dataset.flights";
const CODE_EXECUTION_FLAG = "f9cfae0b-3be7-481d-8616-6a159a39a172";
const enableMapFlags = (html: string) =>
	html.replace(
		/(<meta name="x-workspace-page-environment-data" content=")([^"]+)(")/,
		(match, head, content, tail) => {
			const config = JSON.parse(
				content
					.replaceAll("&quot;", '"')
					.replaceAll("&#39;", "'")
					.replaceAll("&lt;", "<")
					.replaceAll("&gt;", ">")
					.replaceAll("&amp;", "&"),
			);
			if (!Array.isArray(config.enabledFeatureFlags)) return match;
			config.enabledFeatureFlags = [
				...new Set([...config.enabledFeatureFlags, ...mapFlags]),
			];
			return `${head}${JSON.stringify(config).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}${tail}`;
		},
	);

if (demoData()) registerExtraSeed();
restoreMissingFiles(demoData() ? extraSeedFiles() : []);
await loadProviders();
await loadStreams();
await loadServices();
await registerDemoSeed();

const httpServer = serve({
	hostname: process.env.HOST ?? "127.0.0.1",
	port: PORT,
	maxRequestBodySize: Number(process.env.FOSSANTIR_MAX_UPLOAD_BYTES ?? 32 * 1024 * 1024),
	idleTimeout: 60,
	websocket: {
		open(ws) {
			(ws.data as SocketHandlers | undefined)?.open?.(ws);
		},
		message(ws, message) {
			(ws.data as SocketHandlers | undefined)?.message?.(ws, message);
		},
		close(ws) {
			(ws.data as SocketHandlers | undefined)?.close?.(ws);
		},
		idleTimeout: 960,
		sendPings: true,
	},
	error(error) {
		return internalError(error);
	},
	async fetch(req, server) {
		try {
			return await handle(req, server);
		} catch (error) {
			return internalError(error);
		}
	},
});

const QUIET_PREFIXES = ["/assets/", "/patches/", "/fossantir-app/"];

async function handle(
	req: Request,
	server: Server,
): Promise<Response | undefined> {
	const id = requestIdFor(req);
	return withRequestId(id, async () => {
		const end = beginRequest();
		let response: Response | undefined;
		try {
			const cors = await configuredCorsOrigin(req, new URL(req.url).pathname);
			if (cors && req.method === "OPTIONS") return corsPreflight(cors);
			response = await guarded(req, server);
			if (cors && response) response = withCors(response, cors);
		} catch (error) {
			response = internalError(error);
		}
		const status = response?.status ?? 101;
		const seconds = end(req.method, status);
		if (status === 429) countRateLimited();
		const path = new URL(req.url).pathname;
		const quiet = QUIET_PREFIXES.some((prefix) => path.startsWith(prefix)) && status < 400;
		if ((logJson() || process.env.FOSSANTIR_LOG_REQUESTS === "1") && !quiet)
			logLine(status >= 500 ? "error" : "info", "request", {
				method: req.method,
				path,
				status,
				durationMs: Math.round(seconds * 1000),
				ip: clientIp(req, server),
			});
		return response ? decorate(response, id) : response;
	});
}

async function guarded(
	req: Request,
	server: Server,
): Promise<Response | undefined> {
	const pathname = new URL(req.url).pathname;
	const probe = await probeResponse(pathname, req.method);
	const ipSubject = `ip:${clientIp(req, server) || "local"}`;
	const decoded = (() => {
		try {
			return decodeURIComponent(pathname);
		} catch {
			return pathname;
		}
	})();
	if (
		probe ||
		isPublicPath(pathname) ||
		isPublicPath(decoded) ||
		/^\/(scim\/v2\/|fossantir\/hooks\/|stemma\/git\/|foundry-container-service\/api\/containers\/[^/]+\/proxy\/|interactive-module\/)/.test(decoded)
	) {
		const decision = consumeRateLimit("public", ipSubject);
		if (!decision.allowed) return rateLimitResponse(decision);
	}
	if (probe) return probe;
	if (pathname === "/metrics") {
		if (metricsTokenMatches(req)) return metricsResponse();
		const who = await authenticate(req);
		if (who.kind === "anonymous" || who.kind === "invalid")
			return unauthorized("sign in or send the metrics token");
		if (!who.user.isAdmin) return forbidden("only admins can read metrics");
		return metricsResponse();
	}
	const limited = await limitBody(req);
	if (limited instanceof Response) return limited;
	return handleRequest(limited, server);
}

const metricsResponse = async () =>
	new Response(await renderMetrics(), {
		headers: {
			"content-type": "text/plain; version=0.0.4; charset=utf-8",
			"cache-control": "no-store",
		},
	});

async function handleRequest(
	req: Request,
	server: Server,
): Promise<Response | undefined> {
	{
		const url = new URL(req.url);
		const path = decodeURIComponent(url.pathname);
		if (path.startsWith("/s/assets/") && (req.method === "GET" || req.method === "HEAD")) return (await gothamPublicAsset(path)) ?? new Response("not found", { status: 404 });
		const shared = await publicLinkRoute(req, url, path, clientIp(req, server));
		if (shared) return shared;
		if (isPublicPath(path)) {
			const oauth = await oauth2PublicEndpoint(req, path, clientIp(req, server));
			if (oauth) return oauth;
			const login = await handleLogin(req, url, path, server);
			if (login) return login;
			if (path === "/patches/scrollbars.css")
				return new Response(file(join(PATCHES, "scrollbars.css")), { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=3600" } });
			if (path === "/assets/logo.svg" || path === "/favicon.ico")
				return new Response(file(join(ROOT, "..", "assets", "logo.svg")), {
					headers: {
						"content-type": "image/svg+xml",
						"cache-control": "public, max-age=3600",
					},
				});
			return new Response("not found", { status: 404 });
		}
		if (path.startsWith("/interactive-module/api/internal-query/") || path.startsWith("/compute/api/io/")) {
			const handled = await dispatch(req, url, path);
			if (handled) return handled;
		}
		if (path.startsWith("/stemma/git/")) {
			const gitIdentity = await gitUser(req);
			if (!gitIdentity) return handleGit(req, "/stemma/git");
			const gitDenial = gitIdentity.tokenId ? oauth2ScopeDenial(gitIdentity.tokenId, req.method, path) : undefined;
			if (gitDenial) return forbidden(gitDenial);
			const repository = /^\/stemma\/git\/([^/]+?)(?:\.git)?\/(?:info\/refs|git-upload-pack|git-receive-pack)$/.exec(path)?.[1];
			const pushing = path.endsWith("/git-receive-pack") || url.searchParams.get("service") === "git-receive-pack";
			const decision = repository
				? await userContext.run(gitIdentity, () => authorize(repository, pushing ? WRITE : READ, gitIdentity))
				: undefined;
			if (decision && !decision.allowed) {
				const refusal = new Response("permission denied\n", {
					status: 403,
					headers: { "content-type": "text/plain; charset=utf-8" },
				});
				await auditRequest(req, path, { kind: "token", user: gitIdentity }, refusal.status, clientIp(req, server));
				return refusal;
			}
			const response = await userContext.run(gitIdentity, () => handleGit(req, "/stemma/git"));
			await auditRequest(req, path, { kind: "token", user: gitIdentity }, response.status, clientIp(req, server));
			return response;
		}
		if (req.method === "GET" && /^\/(?:magritte-coordinator|ai-fde)\/api\/create-bootvisor\/secret\/download(?:-windows)?\/[^/]+$/.test(path)) {
			const handled = await dispatch(req, url, path);
			return handled ?? new Response("not found", { status: 404 });
		}
		if (path.startsWith("/scim/v2/")) {
			const handled = await dispatch(req, url, path);
			return handled ?? new Response("not found", { status: 404 });
		}
		if (path.startsWith("/fossantir/hooks/")) {
			const handled = await dispatch(req, url, path);
			return handled ?? new Response("not found", { status: 404 });
		}
		const auth = await authenticate(req);
		if (auth.kind === "invalid") {
			await recordAudit({
				action: "auth.token-rejected",
				outcome: "denied",
				ip: clientIp(req, server),
				userAgent: req.headers.get("user-agent") ?? "",
				method: req.method,
				path,
				status: 401,
				detail: { reason: auth.reason },
			});
			return unauthorized(auth.reason);
		}
		if (auth.kind === "anonymous") {
			const navigation =
				req.method === "GET" &&
				(req.headers.get("accept")?.includes("text/html") ||
					path === "/" ||
					path.startsWith("/workspace") ||
					path.startsWith("/shares/links/"));
			if (navigation) {
				const page = readCookie(req, SESSION_COOKIE)
					? "login/expired"
					: "login";
				return Response.redirect(
					`/${page}?return=${encodeURIComponent(safeReturn(`${url.pathname}${url.search}`))}`,
					302,
				);
			}
			return unauthorized("sign in or send a bearer token");
		}
		const scopeDenial = auth.kind === "token" ? oauth2ScopeDenial(auth.tokenId, req.method, path) : undefined;
		if (scopeDenial) return forbidden(scopeDenial);
		const ip = clientIp(req, server);
		const viaCookie = !req.headers.has("authorization");
		const unsafe = !["GET", "HEAD", "OPTIONS"].includes(req.method);
		const socketUpgrade = req.headers.get("upgrade")?.toLowerCase() === "websocket";
		if (
			auth.kind === "session" &&
			viaCookie &&
			(unsafe || (socketUpgrade && req.headers.has("origin"))) &&
			!sameOrigin(req)
		) {
			await recordAudit({
				action: "auth.csrf-refused",
				outcome: "denied",
				ip,
				userAgent: req.headers.get("user-agent") ?? "",
				method: req.method,
				path,
				status: 403,
				detail: { origin: req.headers.get("origin") ?? "" },
			});
			return forbidden("cross-site request refused");
		}
		if (!unsafe && !QUIET_PREFIXES.some((prefix) => path.startsWith(prefix))) {
			const decision = consumeRateLimit("read", `user:${auth.user.id}`);
			if (!decision.allowed) return rateLimitResponse(decision);
		}
		if (
			!auth.user.isAdmin &&
			ADMIN_PATHS.some(
				(prefix) => path === prefix || path.startsWith(`${prefix}/`),
			)
		) {
			const refusal =
				path.startsWith("/workspace/") ||
				path.startsWith("/fossantir/admin") ||
				path.startsWith("/fossantir/connections") ||
				path.startsWith("/fossantir/metrics")
					? new Response("only admins can open this app", {
							status: 403,
							headers: { "content-type": "text/plain; charset=utf-8" },
						})
					: forbidden("only admins can call this api");
			await auditRequest(req, path, auth, refusal.status, ip);
			return refusal;
		}
		const response = secureTokenCookie(
			req,
			await userContext.run(
				auth.user,
				async () => (await containerProxyResponse(url, req)) ?? route(req, server, url, path),
			),
		);
		await auditRequest(req, path, auth, response?.status, ip);
		return response;
	}
}

const internalError = (error: unknown) => {
	if (isDatabaseUnavailable(error)) {
		logLine("error", "database unavailable", {
			code: (error as { code?: string }).code,
		});
		return unavailableResponse();
	}
	const errorInstanceId = crypto.randomUUID();
	logLine("error", `[error] ${errorInstanceId}`, {
		errorInstanceId,
		error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
		stack: error instanceof Error ? error.stack : undefined,
	});
	return new Response(
		JSON.stringify({
			errorCode: "INTERNAL",
			errorName: "Default:Internal",
			errorInstanceId,
			parameters: {
				message: error instanceof Error ? error.message : String(error),
			},
		}),
		{ status: 500, headers: { "content-type": "application/json" } },
	);
};

const ADMIN_PATHS = [
	"/workspace/fossantir-connections",
	"/workspace/fossantir-access",
	"/workspace/fossantir-ai-models",
	"/workspace/fossantir-product",
	"/fossantir/api/ai-models",
	"/workspace/control-panel",
	"/workspace/resource-management",
	"/control-panel/api",
	"/fossantir/admin",
	"/fossantir/api/admin",
	"/fossantir/connections",
	"/fossantir/api/connections",
	"/fossantir/api/connectors",
	"/fossantir/metrics",
	"/fossantir/api/metrics",
	"/fossantir/api/health-detail",
	"/fossantir/api/query-log",
	"/fossantir/api/seed",
];

const forbidden = (reason: string) =>
	new Response(
		JSON.stringify({
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: { reason },
		}),
		{
			status: 403,
			headers: { "content-type": "application/json" },
		},
	);

async function route(
	req: Request,
	server: Server,
	url: URL,
	path: string,
): Promise<Response | undefined> {
	{
		const casPath = staticAssets.get(path) ?? path;
		if (casPath.startsWith("/assets/content-addressable-storage/frontend/")) {
			const name = casPath.split("/").pop() ?? "";

			if (name === "a122d85251e3c33f6f61b6a3653fbbe53ba5399462b5764d72e91992ede9fdf5.js") {
				const src = file(join(BUNDLES, "63c84d88bca6923661cec75a1762142d895bfced1cc4c7b88c8efa7908e99e07.css"));
				if (await src.exists()) {
					return new Response(src, {
						headers: {
							"content-type": "text/css",
							"cache-control": "public, max-age=31536000, immutable",
						},
					});
				}
			}

			if (name === "c3354df7530a1a7d32be165f506d116a756f1cb230a42acd943dafc4dc7f98b6.js") {
				const src = file(join(BUNDLES, "bea547b7d631b14267688bc3316b4042f6e333d091f3a33caf7f2d33f4b8ec32.js"));
				if (await src.exists()) {
					const text = (await src.text()).replace(
						"foundryObjectExplorerCarbonPluginJsonpFunction",
						"foundryInsightAppJsonpFunction",
					);
					return new Response(text, {
						headers: {
							"content-type": "application/javascript",
							"cache-control": "public, max-age=31536000, immutable",
						},
					});
				}
			}

			const resolveAlias = (path: string) =>
				isAbsolute(path) ? path : join(BUNDLES, path);
			const refererPath = URL.parse(req.headers.get("referer") ?? "")?.pathname ?? "";
			const alias =
				appBundleAliases.find(([prefix]) => refererPath.startsWith(prefix))?.[1][name] ??
				bundleAliases[name];
			const aliasPath = alias ? resolveAlias(alias.from) : undefined;
			const serveAlias = async () => {
				if (!alias || !aliasPath || !(await file(aliasPath).exists()))
					return undefined;
				const body =
					alias.replace || alias.replaces
						? rewriteAlias(
								await file(aliasPath).text(),
								alias,
								alias.append ? await file(resolveAlias(alias.append)).text() : "",
							)
						: file(aliasPath);
				return new Response(body, {
					headers: { "content-type": ctFor(name), "cache-control": "no-store" },
				});
			};
			if (alias?.force) {
				const forced = await serveAlias();
				if (forced) return forced;
			}

			const f = file(join(BUNDLES, name));
			if (await f.exists())
				return new Response(f, {
					headers: {
						"content-type": ctFor(name),
						"cache-control": "public, max-age=31536000, immutable",
					},
				});
			const fetched = await fetchMissing(chunkFetchFor(FETCH_SETUP, req, server), name);
			if (fetched)
				return new Response(fetched, {
					headers: {
						"content-type": ctFor(name),
						"cache-control": "public, max-age=31536000, immutable",
					},
				});
			const aliased = await serveAlias();
			if (aliased) return aliased;
			return new Response("bundle not captured", { status: 404 });
		}

		if (path.startsWith(STATIC_PREFIX) && !path.includes("..")) {
			const name = path.split("/").pop() ?? "";
			const bytes = (await file(staticCachePath(path)).exists())
				? file(staticCachePath(path))
				: await fetchStatic(chunkFetchFor(FETCH_SETUP, req, server), path);
			if (bytes)
				return new Response(bytes, {
					headers: {
						"content-type": ctFor(name),
						"cache-control": "public, max-age=31536000, immutable",
					},
				});
			if (name.endsWith(".svg"))
				return new Response(
					'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"/>',
					{
						headers: {
							"content-type": "image/svg+xml",
							"cache-control": "public, max-age=31536000, immutable",
						},
					},
				);
			return new Response("bundle not captured", { status: 404 });
		}

		if (path.startsWith("/fossantir-app/") && path.endsWith(".js")) {
			const name = path.slice("/fossantir-app/".length, -3);
			if (!isWebApp(name)) return new Response("not found", { status: 404 });
			try {
				return new Response(await webAppScript(name), {
					headers: {
						"content-type": "application/javascript; charset=utf-8",
						"cache-control": "no-store",
					},
				});
			} catch (e) {
				return new Response((e as Error).message, { status: 500 });
			}
		}

		if (path.startsWith("/patches/")) {
			const target = resolve(PATCHES, path.slice("/patches/".length));
			if (!target.startsWith(`${PATCHES}${sep}`))
				return new Response("not found", { status: 404 });
			const f = file(target);
			if (await f.exists())
				return new Response(f, {
					headers: {
						"content-type": path.endsWith(".css")
							? "text/css; charset=utf-8"
							: "application/javascript; charset=utf-8",
						"cache-control": "no-store",
					},
				});
			return new Response("not found", { status: 404 });
		}

		if (path === "/assets/logo.svg") {
			const f = file(join(ROOT, "..", "assets", "logo.svg"));
			if (await f.exists())
				return new Response(f, {
					headers: { "content-type": "image/svg+xml" },
				});
		}

		if (path === "/logo-test") {
			return new Response(
				`<!doctype html><meta charset=utf-8><body style="margin:0;background:#2f343c;display:flex;gap:40px;align-items:center;justify-content:center;height:100vh">
         <img src="/assets/logo.svg" style="width:18px;height:23px;outline:1px solid #555">
         <img src="/assets/logo.svg" style="width:40px;height:40px;outline:1px solid #555">
         <img src="/assets/logo.svg" style="height:80px;outline:1px solid #555"></body>`,
				{ headers: { "content-type": "text/html; charset=utf-8", "Permissions-Policy": "unload=*" } },
			);
		}

		if (path === "/favicon.ico") {
			const f = file(join(CAPTURED, "favicon.ico"));
			if (await f.exists())
				return new Response(f, { headers: { "content-type": "image/x-icon" } });
		}

		const landing = ["/", "/workspace", "/workspace/", "/workspace/compass", "/workspace/compass/", "/workspace/compass/home", "/workspace/home", "/workspace/home/"].includes(path);
		if (landing && productTraits().athena && !url.searchParams.has("foundry"))
			return Response.redirect(`${url.origin}${gothamDefaultHref()}`, 302);
		const gothamPage = req.method === "GET" && gothamWorkspacePage(path);
		if (gothamPage) return gothamPage;
		if (path === "/" || path === "/workspace" || path === "/workspace/")
			return Response.redirect("/workspace/compass", 302);
		const embeddedAdmin = path.match(/^\/workspace\/fossantir-(connections|access|ai-models|product)\/?$/);
		if (embeddedAdmin && url.searchParams.get("embedded") !== "1")
			return Response.redirect(`${url.origin}/workspace/control-panel/enrollment/ri.control-panel.main.enrollment.fossantir/home?fossantir=${embeddedAdmin[1]}`, 302);
		if (path === "/workspace/functions" || path === "/workspace/functions/")
			return Response.redirect(
				`${url.origin}/workspace/functions/${SEEDED_FUNCTION_RID}${url.search}`,
				302,
			);
		if (
			path === "/workspace/granular-permissions-app" ||
			path === "/workspace/granular-permissions-app/"
		)
			return Response.redirect(
				`${url.origin}/workspace/granular-permissions-app/restricted-view/create/${SEEDED_GRANULAR_PERMISSIONS_DATASET_RID}${url.search}`,
				302,
			);
		const resourceManagementChild = path.match(
			/^\/workspace\/resource-management\/([a-z][a-z0-9-]*(?:\/.*)?)$/,
		);
		if (resourceManagementChild)
			return Response.redirect(
				`${url.origin}/workspace/resource-management/${RESOURCE_MANAGEMENT_ENROLLMENT_RID}/${resourceManagementChild[1]}${url.search}`,
				302,
			);
		if (path === "/workspace/oauth2-clients" || path === "/workspace/oauth2-clients/") {
			const isCallback = ["code", "state", "error", "error_description", "error_uri"].some((key) => url.searchParams.has(key));
			const target = isCallback
				? `/workspace/oauth2-clients/callback${url.search}`
				: "/workspace/developer-console/?tab=standalone-oauth-clients";
			return Response.redirect(`${url.origin}${target}`, 302);
		}
		const indexTarget = APP_INDEX_REDIRECTS.get(path.replace(/\/$/, ""));
		if (indexTarget)
			return Response.redirect(`${url.origin}${indexTarget}${url.search}`, 302);
		if (SLASH_ONLY_SHELLS.has(path))
			return Response.redirect(`${url.origin}${path}/${url.search}`, 302);
		if (path === "/workspace/home" || path === "/workspace/home/")
			return Response.redirect(`/workspace/compass/home${url.search}`, 302);

		const profileTarget = profileRedirect(path, currentUser().id);
		if (profileTarget)
			return Response.redirect(`${url.origin}${profileTarget}${url.search}`, 302);

		const cdmTarget = cdmPublishRequestRedirect(path);
		if (cdmTarget) return Response.redirect(`${url.origin}${cdmTarget}${url.search}`, 302);

		const legacyTarget = legacyDataIntegrationRedirect(path);
		if (legacyTarget)
			return Response.redirect(`${url.origin}${legacyTarget}${url.search}`, 302);

		if (path === "/workspace/contour" || path.startsWith("/workspace/contour/"))
			return Response.redirect(
				`${url.origin}/workspace/contour-app${path.slice("/workspace/contour".length)}${url.search}`,
				302,
			);

		if (path.startsWith("/workspace/") && !path.startsWith("/workspace/api/")) {
			const segments = path.split("/");
			if (segments.length === 3 && path !== "/workspace/compass" && !path.endsWith("/")) {
				return Response.redirect(`${path}/${url.search}`, 302);
			}

			const app = segments[2] || "compass";
			if (!canOpenApplication(app))
				return new Response("you do not have access to this application", {
					status: 403,
					headers: { "content-type": "text/plain; charset=utf-8" },
				});
			const webApp =
				app === "documentation"
					? "documentation"
					: app.startsWith("fossantir-") && isWebApp(app.slice("fossantir-".length))
						? (app.slice("fossantir-".length) as WebApp)
						: undefined;
			const name = webApp ? "notifications" : shells.has(app) ? app : "compass";
			let html = await file(join(SHELLS, `${name}.html`)).text();
			html = html
				.replace(/<title>[^<]*<\/title>/i, "<title>fossantir</title>")
				.replace(/<link[^>]*rel="[^"]*icon[^"]*"[^>]*>/gi, "")
				.replace(
					"</title>",
					'</title><link rel="icon" type="image/svg+xml" href="/assets/logo.svg">',
				);
			const extraFlags = [
				...(WEBSOCKET_SUBSCRIPTION_SHELLS.has(name)
					? [WEBSOCKET_SUBSCRIPTION_FLAG]
					: []),
				...(name === "aip-analyst" ? [CODE_EXECUTION_FLAG] : []),
				...(name === "functions" ? [FUNCTIONS_PLAYGROUND_FLAG] : []),
			];
			html = html
				.replace(
					"&quot;applicationRoutes&quot;:{",
					`&quot;applicationRoutes&quot;:{&quot;fforms-app&quot;:&quot;/workspace/fforms&quot;,${Object.entries(productTraits().athena ? gothamApplicationRoutes() : {})
						.map(([id, route]) => `&quot;${id}&quot;:&quot;${route}&quot;,`)
						.join("")}`,
				)
				.replace("&quot;/fforms&quot;,", "")
				.replace(
					"&quot;compassApi&quot;:&quot;",
					"&quot;backpack-rest&quot;:&quot;/backpack-rest/api&quot;,&quot;clips2ServiceApi&quot;:&quot;/api&quot;,&quot;clips2ServiceApiDispatchless&quot;:&quot;/api&quot;,&quot;compassApi&quot;:&quot;",
				)
				.replace(
					"&quot;compassApi&quot;:&quot;",
					"&quot;codeEnvironmentExecutorApi&quot;:&quot;/code-environment-executor/api&quot;,&quot;recipesApi&quot;:&quot;/recipes/api&quot;,&quot;compassApi&quot;:&quot;",
				)
				.replace(
					"&quot;settings&quot;:{&quot;usage-aggregator&quot;",
					"&quot;settings&quot;:{&quot;recipes&quot;:{&quot;featureFlags&quot;:{},&quot;maxRecipeDuration&quot;:&quot;1 year&quot;},&quot;usage-aggregator&quot;",
				)
				.replace(
					"&quot;enabledFeatureFlags&quot;:[",
					`&quot;enabledFeatureFlags&quot;:[${extraFlags.map((flag) => `&quot;${flag}&quot;,`).join("")}&quot;8b863935-9b01-4401-84e8-dab125819ae2&quot;,`,
				);
			const flavor = productTraits();
			html = html
				.replace(
					/&quot;platformBranding&quot;:\{[^}]*\}/,
					() =>
						`&quot;platformBranding&quot;:${JSON.stringify({ ...platformBranding(), platformTitle: platformBranding().platformTitle ?? flavor.title }).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}`,
				)
				.replace(
					/&quot;isAthenaEnabled&quot;:(true|false)/,
					`&quot;isAthenaEnabled&quot;:${flavor.athena}`,
				);
			if (flavor.athena)
				html = html.replace(
					"&quot;endpoints&quot;:{",
					"&quot;endpoints&quot;:{&quot;dossier&quot;:&quot;/dossier/api&quot;,",
				);
			const { logo = "cat-bowtie" } = await file(
				join(ROOT, "data", "fossantir-settings.json"),
			)
				.json()
				.catch(() => ({}));
			const rebrand =
				logo === "pltcorp"
					? ""
					: `<script src="/patches/rebrand.js?logo=${encodeURIComponent(logo)}"></script>`;
			if (name === "map") html = enableMapFlags(html);
			html = await applyDeveloperMode(html);
			const basemap =
				name === "map"
					? '<script defer src="/patches/map-basemap.js"></script>'
					: "";
			const picker =
				name === "settings"
					? '<script src="/patches/logo-picker.js"></script>'
					: "";
			const narrative =
				name === "narrative"
					? '<link rel="stylesheet" href="/patches/narrative-responsive.css">'
					: "";
			const ovePicker =
				name === "object-view-editor" && path === "/workspace/object-view-editor/"
					? '<script defer src="/patches/object-view-editor-picker.js"></script>'
					: "";
			const role = currentUser().isAdmin
				? '<script src="/patches/admin-link.js"></script><script src="/patches/account-security.js"></script>'
				: '<script src="/patches/non-admin.js"></script><script src="/patches/account-security.js"></script>';
			const sections =
				name === "control-panel" && currentUser().isAdmin
					? '<script src="/patches/control-panel-sections.js"></script>'
					: "";
			const schemes = await storedColorSchemes();
			let themeSetup = "";
			if (schemes.crossApp) themeSetup += `try{localStorage.setItem("foundry:color-theme","${schemes.crossApp}")}catch{}`;
			if (schemes.controlPanel) themeSetup += `try{localStorage.setItem("foundry:color-theme:control-panel-app","${schemes.controlPanel}")}catch{}`;
			const theme = `${themeSetup ? `<script>${themeSetup}</script>` : ""}<script src="/patches/theme-sync.js"></script>`;
			const webAppTag = webApp
				? `<script defer src="/fossantir-app/${webApp}.js"></script>`
				: "";
			html = html.replace(
				/<\/head>/i,
				`<link rel="stylesheet" href="/patches/scrollbars.css"><script src="/patches/client-config.js"></script>${theme}${rebrand}${picker}${basemap}${narrative}${ovePicker}${role}${sections}${webAppTag}</head>`,
			);
			return withToken(
				new Response(html, {
					headers: { "content-type": "text/html; charset=utf-8", "Permissions-Policy": "unload=*" },
				}),
			);
		}

		if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
			const { refused } = await checkRequest(req, url, path);
			if (refused) return refused;
		}

		if (path === "/code-assist-proxy/ws/api") {
			if (server.upgrade(req, { data: websocketShimData() })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path.startsWith("/code-assist-proxy/ws/api/workspaces/")) {
			if (server.upgrade(req, { data: codeAssistSocketData(url) }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path.startsWith("/fusion/ws/")) {
			if (server.upgrade(req, { data: fusionSocketData(path) }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path === "/fusion-file-conversion/ws") {
			if (server.upgrade(req, { data: websocketShimData() })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path.startsWith("/fusion-file-conversion/ws/")) {
			const data = {
				uploadId: path.slice("/fusion-file-conversion/ws/".length),
				...fusionFileConversionSocket,
			};
			if (server.upgrade(req, { data })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path === "/eddie-logic-executor/ws/execute-logic") {
			if (server.upgrade(req, { data: logicSocketData() })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (
			path === "/eddie/ws" ||
			path === "/language-model-service/ws" ||
			path === "/notifications/ws" ||
			path === "/stream-proxy/ws" ||
			path === "/vector/ws" ||
			path.startsWith("/vector/ws/") ||
			path === "/solution-design/ws"
		) {
			if (server.upgrade(req, { data: websocketShimData() })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path === "/notepad/ws/notepad-yjs-collaboration") {
			const refusal = await notepadSocketRefusal(url.searchParams.get("notepadRid") ?? "");
			if (refusal) return refusal;
			if (server.upgrade(req, { data: notepadSocketData(url) }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path === "/on-prem-proxy/ws/tunnel") return upgradeTunnel(req, server);

		if (path === "/gotham/ws/chat") return upgradeChatSocket(req, server, currentUser());

		if (path === "/comments/ws/subscriptions")
			return upgradeCommentsSubscription(req, server);

		if (path.startsWith("/stream-proxy/ws/"))
			return upgradeStreamProxy(req, server, url);

		if (path === "/monocle/ws/graphql") {
			if (server.upgrade(req, { data: monocleGraphqlSocketData(currentUser()) }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (
			path === "/graphql-gateway/ws/subscription" ||
			path === "/notifications/ws/inbox"
		) {
			if (server.upgrade(req, { data: graphqlSubscriptionSocketData() }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (
			path === "/object-set-watcher/ws" ||
			path === "/object-set-watcher/ws/subscriptions"
		) {
			if (server.upgrade(req, { data: objectSetWatcherSocketData() }))
				return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (path === "/map-rendering-service/ws/subscriptions") {
			if (server.upgrade(req, { data: mapRenderingSocketData() })) return undefined;
			return new Response("expected websocket", { status: 426 });
		}

		if (
			req.method !== "GET" &&
			req.method !== "HEAD" &&
			req.method !== "OPTIONS"
		) {
			const limited = checkRateLimit(
				"pgWrite",
				req,
				"rate limit exceeded for state-mutating requests",
			);
			if (limited) return limited;
		}
		const handled = await dispatch(req, url, path);
		if (req.method !== "GET") await flush();
		if (handled) return handled;

		const key = path.replace(/^\//, "").replace(/\/$/, "");
		const cap = capturedMap.get(key);
		if (cap)
			return new Response(file(cap), {
				headers: { "content-type": "application/json; charset=utf-8" },
			});

		logStub(req.method, `${path}${url.search}`);
		return new Response("{}", {
			status: 200,
			headers: { "content-type": "application/json; charset=utf-8" },
		});
	}
}

let shuttingDown = false;
const shutdown = async (signal: string) => {
	if (shuttingDown) return;
	shuttingDown = true;
	startDraining();
	logLine("info", "shutting down", { signal, inFlight: inFlightCount() });
	const grace = Number(process.env.FOSSANTIR_SHUTDOWN_GRACE_MS ?? 15_000);
	const deadline = Date.now() + grace;
	void httpServer.stop();
	while (inFlightCount() > 0 && Date.now() < deadline) await Bun.sleep(25);
	await httpServer.stop(true);
	stopAllPods();
	await flush();
	await pg.close();
	logLine("info", "shutdown complete");
	process.exit(0);
};
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
installProcessGuards();
warmObjectTypes().catch((error) => console.error("[object-store] warm up failed", error));

console.log(`fossantir dev server on http://localhost:${PORT}`);
if (FETCH_SETUP.enabled)
	console.log(
		`chunk fetch on for loopback requests: ssh ${FETCH_SETUP.config.host} to ${FETCH_SETUP.config.origin}`,
	);
else if (FETCH_SETUP.configured)
	console.log(`chunk fetch refused: ${FETCH_SETUP.reason}`);
console.log(
	`services: ${serviceCount()} | bundles: ${existsSync(BUNDLES) ? readdirSync(BUNDLES).length : 0} files | shells: ${[...shells].join(", ")} | captured: ${capturedMap.size}`,
);
if (!existsSync(BUNDLES) || readdirSync(BUNDLES).length < 100)
	console.log(
		`\n  bundles missing. run:  bun scripts/unpack-duckdb.ts\n`,
	);
