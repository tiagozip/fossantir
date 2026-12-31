import { pipelineGraphs } from "../services/eddie";
import { savedDatasetOn } from "../services/contour";
import { dataConnectionExtracts } from "../services/magritte-coordinator";
import { isWritebackOutput } from "../services/objects-writeback";
import { workbooks } from "../services/vector";
import { authorize } from "./access";
import { builtCodeOf, builtPipelineOf, lastBuiltCodeOf } from "./code-builds";
import { filesAt, headOf, resolve } from "./code-repo";
import { sqlSourcesFor } from "./sql-transform-runner";
import { byRid, resources, txnsOf } from "./store";
import { codeTransformTargets, repoSourcesFor } from "./transform-runner";

type Source = { rid: string; code: Record<string, unknown> };

const variant = (type: string, value: Record<string, unknown> = {}) => ({ type, [type]: value });

const pipelineSource = (datasetRid: string, branch: string): Source | undefined => {
	const graph = pipelineGraphs(branch).find(
		({ branch: built, snapshot }) =>
			built === branch &&
			Array.isArray(snapshot.targets) &&
			snapshot.targets.some((target) => target?.datasetRid === datasetRid),
	);
	return graph && { rid: graph.rid, code: variant("eddiePipeline", { pipelineRid: graph.rid, versionId: graph.versionId }) };
};

type BuiltCode = NonNullable<Awaited<ReturnType<typeof builtCodeOf>>>;

const repositoryRef = (repoRid: string, branch: string) => (resolve(repoRid, branch) ? branch : branch === "master" ? "HEAD" : undefined);

const stemmaCode = (branch: string, codeRepoRid: string, filePath: string, latestCode: string, jobSpecLogicVersion: string, jobSpecCode: string) =>
	variant("stemmaCode", { branch, type: filePath.endsWith(".sql") ? "sql" : "python", jobSpecLogicVersion, latestCode, jobSpecCode, filePath, codeRepoRid });

const repositorySource = (targets: string[], branch: string, built: BuiltCode | undefined): Source | undefined => {
	for (const { rid, type } of resources) {
		if (type !== "code-repository") continue;
		const ref = repositoryRef(rid, branch);
		if (!ref) continue;
		const { tree, sources } = repoSourcesFor(rid, ref, targets);
		const filePath = sources[0] ?? sqlSourcesFor(rid, ref, targets)[0]?.path;
		if (!filePath) continue;
		const text = tree.get(filePath) ?? "";
		const ran = built?.repoRid === rid ? built : undefined;
		return { rid, code: stemmaCode(branch, rid, filePath, text, ran?.commit ?? headOf(rid, ref), ran?.text ?? text) };
	}
};

const workbookSource = (datasetRid: string, branch: string): Source | undefined => {
	for (const workbook of workbooks.values()) {
		const found = workbook.branches.get(branch);
		const dataNode = [...(found?.dataNodes.values() ?? [])].find(({ info }) => info.datasetRid === datasetRid);
		if (!dataNode) continue;
		const spec = found?.logicNodes.get(dataNode.id.slice(0, -"-data".length))?.spec as
			| { code?: { code?: string; language?: string } }
			| undefined;
		if (typeof spec?.code?.code !== "string") continue;
		return {
			rid: workbook.rid,
			code: variant("arrowCode", { branch, code: spec.code.code, type: spec.code.language ?? "PYTHON" }),
		};
	}
};

const extractSource = (datasetRid: string, branch: string): Source | undefined => {
	const extract = dataConnectionExtracts().find(
		(item) => item.datasetRid === datasetRid && (item.branchName ?? "master") === branch,
	);
	if (!extract) return undefined;
	const { sourceAdapter, outputOptions } = (extract.extractConfig ?? {}) as Record<string, Record<string, unknown> | undefined>;
	return {
		rid: extract.sourceRid,
		code: variant("magritteExtract", {
			extractRid: extract.rid,
			storedExtract: {
				extractName: extract.name,
				sourceId: extract.sourceRid,
				extractConfig: {
					...extract.extractConfig,
					sourceAdapter: { type: extract.runner?.kind, ...sourceAdapter },
					outputOptions: {
						transactionType: extract.runner?.mode === "append" ? "APPEND" : "SNAPSHOT",
						...outputOptions,
					},
				},
			},
		}),
	};
};

export const datasetCode = async (datasetRid: string, requested: string[]) => {
	if (byRid(datasetRid)?.type === "restricted-view") return variant("restrictedView");
	const targets = await codeTransformTargets(datasetRid);
	for (const branch of requested) {
		const built = await lastBuiltCodeOf(datasetRid, branch);
		const source =
			pipelineSource(datasetRid, branch) ??
			repositorySource(targets, branch, built) ??
			workbookSource(datasetRid, branch) ??
			extractSource(datasetRid, branch);
		if (source) {
			if (!(await authorize(source.rid)).allowed) return variant("noJobSpec");
			return source.code;
		}
		if (savedDatasetOn(datasetRid, branch)) return variant("contour", { branch });
		if (isWritebackOutput(datasetRid)) return variant("writeback");
		if (txnsOf(datasetRid).some((item) => item.branchId === branch && item.status === "COMMITTED")) return variant("uploaded");
	}
	return variant("noJobSpec");
};

export const transactionCode = async (transactionRid: string, branch: string) => {
	const pipeline = await builtPipelineOf(transactionRid);
	if (pipeline) return (await authorize(pipeline.pipelineRid)).allowed ? variant("eddiePipeline", pipeline) : variant("noJobSpec");
	const built = await builtCodeOf(transactionRid);
	if (!built) return undefined;
	const { repoRid, commit, filePath, text } = built;
	if (!(await authorize(repoRid)).allowed) return variant("noJobSpec");
	const ref = repositoryRef(repoRid, branch);
	return stemmaCode(branch, repoRid, filePath, ref ? (filesAt(repoRid, ref).get(filePath) ?? "") : text, commit, text);
};
