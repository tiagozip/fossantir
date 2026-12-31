import { kvGet, kvSet, migrate } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { filesAt, resolve } from "../lib/code-repo";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { byRid } from "../lib/store";
import { type Handler, json, type Service } from "../router";

const namespace = "transforms-agents";
const engines = new Set(["POLARS", "PANDAS", "DUCKDB"]);
const strategies = new Set(["ONE_PER_RUN", "ONE_PER_FILE", "ONE_PER_TRANSFORM"]);
type Deployment = {
	agentDeployment: string;
	targetRepositoryRid: string;
	commitHash: string;
	sourceComputeEngine: string;
	targetComputeEngine: string;
	status: "NEEDS_REVIEW" | "NO_CHANGES";
	files: { filePath: string; sparkImports: string[] }[];
	proposedReviewGroups: string[][];
};

const lookup = async (id: string) => {
	const deployment = await kvGet<Deployment>(namespace, id);
	if (!deployment || byRid(deployment.targetRepositoryRid)?.type !== "code-repository") return undefined;
	await assertAccess(deployment.targetRepositoryRid, READ);
	return deployment;
};

const handle: Handler = async ({ path, method, body }) => {
	if (method !== "POST") return undefined;
	if (path.endsWith("/deployAgent")) {
		const input = await body();
		const rid = input?.targetRepositoryRid;
		const conversion = input?.definition?.conversionAgent;
		if (typeof rid !== "string" || input.definition?.type !== "conversionAgent" || conversion?.sourceComputeEngine !== "PYSPARK" || !engines.has(conversion.targetComputeEngine) || !strategies.has(conversion.pullRequestStrategy)) return invalidArgument();
		const requested: unknown = conversion.targetTransformsFiles ?? [];
		if (!Array.isArray(requested) || requested.some((item) => typeof item?.filePath !== "string" || !item.filePath.endsWith(".py"))) return invalidArgument();
		if (byRid(rid)?.type !== "code-repository") return resourceNotFound();
		await assertAccess(rid, WRITE);
		const commitHash = resolve(rid, "HEAD");
		if (!commitHash) return resourceNotFound("Stemma:RefNotFound", { repositoryRid: rid });
		const snapshot = filesAt(rid, commitHash);
		const paths = requested.length ? [...new Set<string>(requested.map((item) => item.filePath))] : [...snapshot.keys()].filter((file) => file.endsWith(".py"));
		const missing = paths.find((file) => !snapshot.has(file));
		if (missing) return resourceNotFound("Stemma:RefNotFound", { filePath: missing });
		const files = paths.sort().map((filePath) => ({ filePath, sparkImports: [...snapshot.get(filePath)!.matchAll(/^\s*(?:from|import)\s+(pyspark(?:\.[\w]+)*)\b/gm)].map((match) => match[1]) }));
		const candidates = files.filter((file) => file.sparkImports.length).map((file) => file.filePath);
		const agentDeployment = crypto.randomUUID();
		const deployment: Deployment = {
			agentDeployment,
			targetRepositoryRid: rid,
			commitHash,
			sourceComputeEngine: conversion.sourceComputeEngine,
			targetComputeEngine: conversion.targetComputeEngine,
			status: candidates.length ? "NEEDS_REVIEW" : "NO_CHANGES",
			files,
			proposedReviewGroups: conversion.pullRequestStrategy === "ONE_PER_RUN" && candidates.length ? [candidates] : candidates.map((file) => [file]),
		};
		await migrate();
		await kvSet(namespace, agentDeployment, deployment);
		return json(deployment);
	}
	if (path.endsWith("/agentDeployments/bulkAgentStatus")) {
		const input = await body();
		const ids = Array.isArray(input) ? input : input?.agentDeployments;
		if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== "string")) return invalidArgument();
		const entries = await Promise.all([...new Set<string>(ids)].map(async (id) => [id, await lookup(id)] as const));
		return json({ statuses: Object.fromEntries(entries.filter(([, deployment]) => deployment)) });
	}
	const id = path.match(/\/agentDeployments\/([^/]+)\/status$/)?.[1];
	if (!id) return undefined;
	const deployment = await lookup(id);
	return deployment ? json(deployment) : resourceNotFound("Default:NotFound", { agentDeployment: id });
};

const services = ["/ai-fde/api", "/transforms-agents-service/api"].flatMap((prefix) => [
	{ name: "transforms-agents-deploy", prefix: `${prefix}/deployAgent`, handle },
	{ name: "transforms-agents-status", prefix: `${prefix}/agentDeployments`, handle },
]);
export const [deployAgent, agentStatus, nativeDeployAgent, nativeAgentStatus]: Service[] = services;
