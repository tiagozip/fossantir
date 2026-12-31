import { kvGet, kvWriter } from "../db";
import { state as compassState } from "./compass-state";
import { branchList, filesAt, resolve } from "./code-repo";
import { byRid, type Resource, resources } from "./store";

export const SECURITY_MODES = [
	"INSECURE_MODE",
	"INPUT_SECURE_MODE",
	"SECURE_MODE",
	"PROJECT_RESTRICTED_MODE",
	"UNSET_MODE",
] as const;
export type SecurityMode = (typeof SECURITY_MODES)[number];

export type SecuritySummary = {
	inputsOutsideProject: Record<
		string,
		{ hasPermissionToImport: boolean; codeFilePaths: string[] }
	>;
	outputsOutsideProject: Record<string, string[]>;
	paths: Record<string, string>;
};

const modes: Record<string, SecurityMode> =
	(await kvGet<Record<string, SecurityMode>>("jemma", "security-modes")) ?? {};
const saveModes = kvWriter("jemma", "security-modes", () => modes);

export const isSecurityMode = (value: unknown): value is SecurityMode =>
	typeof value === "string" && SECURITY_MODES.includes(value as SecurityMode);

export const securityModeOf = (repoRid: string): SecurityMode =>
	modes[repoRid] ?? "UNSET_MODE";

export const setSecurityMode = async (repoRid: string, mode: SecurityMode) => {
	modes[repoRid] = mode;
	await saveModes();
};

export const dropSecurityMode = async (repoRid: string) => {
	if (!(repoRid in modes)) return;
	delete modes[repoRid];
	await saveModes();
};

const chainOf = (resource: Resource) => {
	const chain: Resource[] = [];
	const seen = new Set<string>();
	let current: Resource | undefined = resource;
	while (current && !seen.has(current.rid)) {
		seen.add(current.rid);
		chain.unshift(current);
		current = current.parent ? byRid(current.parent) : undefined;
	}
	return chain;
};

export const projectOf = (repoRid: string) => {
	const repo = byRid(repoRid);
	if (!repo) return undefined;
	return chainOf(repo)
		.reverse()
		.find((item) => item.type === "compass-project");
};

const pathOf = (resource: Resource) =>
	`/${chainOf(resource)
		.filter((item) => item.parent !== null)
		.map((item) => item.name)
		.join("/")}`;

const normalize = (path: string) =>
	path.replace(/\/+$/, "").replace(/^\/Foundry(?=\/)/, "");

const usage = /\b(Input|Output)\(\s*(?:\w+\s*=\s*)?(["'])([^"']+)\2/g;

export const scanUsages = (files: Map<string, string>) => {
	const found: { kind: "Input" | "Output"; target: string; file: string }[] = [];
	for (const [file, contents] of files) {
		for (const match of contents.matchAll(usage))
			found.push({
				kind: match[1] as "Input" | "Output",
				target: match[3],
				file,
			});
	}
	return found;
};

const empty = (): SecuritySummary => ({
	inputsOutsideProject: {},
	outputsOutsideProject: {},
	paths: {},
});

const lookup = () => {
	const byPath = new Map<string, Resource>();
	for (const resource of resources)
		if (resource.parent !== null) byPath.set(pathOf(resource), resource);
	return (target: string) =>
		target.startsWith("ri.")
			? byRid(target)
			: byPath.get(normalize(target) || "/");
};

export const summaryOfFiles = (
	repoRid: string,
	files: Map<string, string>,
): SecuritySummary => {
	const summary = empty();
	const project = projectOf(repoRid);
	if (!project) return summary;
	const find = lookup();
	const imported = new Set(compassState.imports[project.rid] ?? []);
	const inside = (resource: Resource) =>
		chainOf(resource).some((item) => item.rid === project.rid);
	for (const usageOf of scanUsages(files)) {
		const resource = find(usageOf.target);
		if (!resource || inside(resource)) continue;
		if (usageOf.kind === "Input") {
			if (imported.has(resource.rid)) continue;
			const entry = summary.inputsOutsideProject[resource.rid] ?? {
				hasPermissionToImport: true,
				codeFilePaths: [],
			};
			if (!entry.codeFilePaths.includes(usageOf.file))
				entry.codeFilePaths.push(usageOf.file);
			summary.inputsOutsideProject[resource.rid] = entry;
			summary.paths[resource.rid] = pathOf(resource);
			continue;
		}
		const files = summary.outputsOutsideProject[resource.rid] ?? [];
		if (!files.includes(usageOf.file)) files.push(usageOf.file);
		summary.outputsOutsideProject[resource.rid] = files;
		summary.paths[resource.rid] = pathOf(resource);
	}
	return summary;
};

export const securitySummary = (
	repoRid: string,
	ref: string | null | undefined,
): SecuritySummary =>
	resolve(repoRid, ref)
		? summaryOfFiles(repoRid, filesAt(repoRid, ref))
		: empty();

export const recentBranchSummaries = (repoRid: string) =>
	Object.fromEntries(
		branchList(repoRid)
			.slice(0, 10)
			.map(({ name }) => [name, securitySummary(repoRid, name)]),
	);

const inputsViolate = (summary: SecuritySummary) =>
	Object.keys(summary.inputsOutsideProject).length > 0;
const outputsViolate = (summary: SecuritySummary) =>
	Object.keys(summary.outputsOutsideProject).length > 0;

export const violationsFor = (mode: SecurityMode, summary: SecuritySummary) => ({
	inputs:
		(mode === "INPUT_SECURE_MODE" || mode === "SECURE_MODE") &&
		inputsViolate(summary)
			? Object.keys(summary.inputsOutsideProject)
			: [],
	outputs:
		(mode === "PROJECT_RESTRICTED_MODE" || mode === "SECURE_MODE") &&
		outputsViolate(summary)
			? Object.keys(summary.outputsOutsideProject)
			: [],
});

export const newViolations = (
	repoRid: string,
	branch: string,
	files: Map<string, string>,
) => {
	const mode = securityModeOf(repoRid);
	if (mode === "UNSET_MODE" || mode === "INSECURE_MODE") return [];
	const baseline = resolve(repoRid, branch) ? branch : "HEAD";
	const before = violationsFor(mode, securitySummary(repoRid, baseline));
	const after = violationsFor(mode, summaryOfFiles(repoRid, files));
	return [
		...after.inputs.filter((rid) => !before.inputs.includes(rid)),
		...after.outputs.filter((rid) => !before.outputs.includes(rid)),
	];
};

export const enforceableMode = (summary: SecuritySummary): SecurityMode => {
	const inputs = !inputsViolate(summary);
	const outputs = !outputsViolate(summary);
	if (inputs && outputs) return "SECURE_MODE";
	if (inputs) return "INPUT_SECURE_MODE";
	if (outputs) return "PROJECT_RESTRICTED_MODE";
	return "INSECURE_MODE";
};

export const shouldPromptToEnforce = (repoRid: string) =>
	securityModeOf(repoRid) !== "INSECURE_MODE" && projectOf(repoRid) !== undefined;
