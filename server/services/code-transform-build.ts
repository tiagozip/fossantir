import { recordTransactionCode } from "../lib/code-builds";
import { setDependencies } from "../lib/dependency-graph";
import { sqlSourcesFor } from "../lib/sql-transform-runner";
import { resources } from "../lib/store";
import {
	codeTransformTargets,
	repoSourcesFor,
	runCodeTransform,
} from "../lib/transform-runner";
import { executeRepositorySql } from "./foundry-sql-server";
import { buildHooks } from "./pipeline-executor";

export const buildCodeOutput = async (datasetRid: string, branch: string) => {
	const targets = await codeTransformTargets(datasetRid);
	const repo = resources.find(
		(resource) =>
			resource.type === "code-repository" &&
			repoSourcesFor(resource.rid, branch, targets).sources.length > 0,
	);
	if (repo) return runCodeTransform(repo.rid, branch, datasetRid);
	const sources = resources
		.filter((resource) => resource.type === "code-repository")
		.flatMap((resource) => sqlSourcesFor(resource.rid, branch, targets));
	if (!sources.length) return undefined;
	if (sources.length !== 1) throw new Error(`multiple SQL transforms write ${datasetRid}`);
	if (branch !== "master") throw new Error("SQL transforms currently require master");
	const [{ repoRid, commit, path, statement }] = sources;
	const out = await executeRepositorySql(statement, datasetRid);
	if (out.transactionRid) await recordTransactionCode(out.transactionRid, { repoRid, commit, filePath: path });
	await setDependencies(
		datasetRid,
		out.referencedInputs.map((rid) => ({ rid })),
	);
	return out;
};

buildHooks.push(
	async (datasetRid, branch) =>
		(await buildCodeOutput(datasetRid, branch))?.transactionRid,
);
