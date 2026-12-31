import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteToken } from "../lib/accounts";
import { conjureErrorResponse, invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import {
	npmPackageVersions,
	publishNpmTarball,
	repositoryInfo,
} from "./artifacts";
import { issueShortLivedToken } from "./multipass";

const prefix = "/fossantir/api/osdk";
const defaultOntology = "ri.ontology.main.ontology.fossantir";
const generatorVersion = "2.94.0";
const packageNamePattern = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const versionPattern = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const apiNamePattern = /^[A-Za-z0-9_.:-]+$/;
const entityKinds = [
	"objectTypes",
	"actionTypes",
	"queryTypes",
	"linkTypes",
	"interfaceTypes",
] as const;

type GenerateRequest = {
	repositoryRid?: string;
	packageName?: string;
	version?: string;
	ontology?: string;
} & Partial<Record<(typeof entityKinds)[number], unknown>>;

const localGenerator = join(
	import.meta.dir,
	"../../node_modules/.bin/foundry-sdk-generator",
);

export const generatorCommand = () => {
	const configured = process.env.FOSSANTIR_OSDK_GENERATOR?.trim();
	if (configured) return configured.split(/\s+/);
	if (existsSync(localGenerator)) return ["bun", localGenerator];
	return ["bunx", `@osdk/foundry-sdk-generator@${generatorVersion}`];
};

const internalOrigin = () =>
	`http://127.0.0.1:${process.env.PORT ?? 5173}`;

const publicOrigin = (url: URL) =>
	(process.env.FOSSANTIR_PUBLIC_URL ?? url.origin).replace(/\/+$/, "");

export const registryUrl = (origin: string, repositoryRid: string) =>
	`${origin}/artifacts/api/repositories/${repositoryRid}/contents/release/npm/`;

const run = async (command: string[], cwd: string) => {
	const child = Bun.spawn(command, {
		cwd,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, NO_COLOR: "1" },
	});
	const timer = setTimeout(() => child.kill(), 300_000);
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	clearTimeout(timer);
	return { code, log: `${stdout}\n${stderr}`.trim() };
};

let running = false;

const generate = async (request: GenerateRequest, url: URL) => {
	const { repositoryRid, packageName, version } = request;
	if (typeof packageName !== "string" || !packageNamePattern.test(packageName))
		return invalidArgument("Osdk:InvalidPackageName", { packageName });
	if (typeof version !== "string" || !versionPattern.test(version))
		return invalidArgument("Osdk:InvalidVersion", { version });
	const lists = Object.fromEntries(
		entityKinds.map((kind) => [kind, request[kind] ?? []]),
	) as Record<(typeof entityKinds)[number], unknown>;
	const bad = entityKinds.find(
		(kind) =>
			!Array.isArray(lists[kind]) ||
			!(lists[kind] as unknown[]).every(
				(name) => typeof name === "string" && apiNamePattern.test(name),
			),
	);
	if (bad) return invalidArgument("Osdk:InvalidDataScope", { field: bad });
	if (entityKinds.every((kind) => !(lists[kind] as string[]).length))
		return invalidArgument("Osdk:EmptyDataScope", {});
	if (typeof repositoryRid !== "string" || !repositoryInfo(repositoryRid))
		return conjureErrorResponse("NOT_FOUND", "Artifacts:RepositoryNotFound", {
			repositoryRid,
		});
	if (npmPackageVersions(repositoryRid, packageName).includes(version))
		return conjureErrorResponse("CONFLICT", "Osdk:SdkVersionAlreadyExists", {
			packageName,
			version,
		});
	if (running)
		return conjureErrorResponse("CONFLICT", "Osdk:GenerationInProgress", {});
	running = true;
	const workdir = await mkdtemp(join(tmpdir(), "fossantir-osdk-"));
	let tokenId: string | undefined;
	try {
		const token = await issueShortLivedToken("osdk sdk generation", 600);
		tokenId = token.id;
		const output = join(workdir, "out");
		const flags = entityKinds.flatMap((kind) => {
			const names = lists[kind] as string[];
			return names.length ? [`--${kind}`, ...names] : [];
		});
		const generated = await run(
			[
				...generatorCommand(),
				"generatePackage",
				"--authToken",
				token.accessToken,
				"--foundryHostname",
				internalOrigin(),
				"--packageName",
				packageName,
				"--packageVersion",
				version,
				"--outputDir",
				output,
				"--ontology",
				typeof request.ontology === "string" ? request.ontology : defaultOntology,
				...flags,
			],
			workdir,
		);
		if (generated.code !== 0)
			return conjureErrorResponse("INTERNAL", "Osdk:SdkGenerationFailed", {
				log: generated.log.slice(-4000),
			});
		await mkdir(join(workdir, "pack"));
		await rename(join(output, packageName), join(workdir, "pack", "package"));
		const packed = await run(
			["tar", "-czf", "package.tgz", "-C", "pack", "package"],
			workdir,
		);
		if (packed.code !== 0)
			return conjureErrorResponse("INTERNAL", "Osdk:SdkPackingFailed", {
				log: packed.log.slice(-4000),
			});
		const manifest = JSON.parse(
			await readFile(join(workdir, "pack", "package", "package.json"), "utf8"),
		);
		const origin = publicOrigin(url);
		const registry = registryUrl(origin, repositoryRid);
		const published = await publishNpmTarball(
			repositoryRid,
			manifest,
			new Uint8Array(await readFile(join(workdir, "package.tgz"))),
			`${registry}${packageName}/-`,
		);
		if (!published.ok) return published;
		return json({
			packageName,
			version,
			repositoryRid,
			registry,
			install: `npm install ${packageName}@${version} --registry ${registry}`,
		});
	} finally {
		running = false;
		if (tokenId) await deleteToken(tokenId);
		await rm(workdir, { recursive: true, force: true });
	}
};

const svc: Service = {
	name: "osdk-sdk",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/sdks/generate" && method === "POST")
			return generate(((await body()) ?? {}) as GenerateRequest, url);
		const listMatch = rest.match(/^\/sdks\/([^/]+)$/);
		if (listMatch && method === "GET") {
			const repositoryRid = decodeURIComponent(listMatch[1]);
			const name = url.searchParams.get("packageName") ?? "";
			if (!repositoryInfo(repositoryRid))
				return conjureErrorResponse("NOT_FOUND", "Artifacts:RepositoryNotFound", {
					repositoryRid,
				});
			return json({
				packageName: name,
				versions: npmPackageVersions(repositoryRid, name),
				registry: registryUrl(publicOrigin(url), repositoryRid),
			});
		}
		return undefined;
	},
};

export default svc;
