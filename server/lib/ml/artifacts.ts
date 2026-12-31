import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import {
	branches,
	fileBody,
	fileData,
	files,
	me,
	notifyTransactionCommit,
	resources,
	scheduleFlush,
	transactions,
} from "../store";
import type { ArtifactRef } from "./types";

export const artifactDatasetRid = (name: string, parent: string | null) => {
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const createdAt = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name,
		type: "dataset",
		parent,
		createdBy: me.id,
		createdAt,
		updatedAt: createdAt,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid,
		parentBranchId: null,
		createdAt,
	});
	return datasetRid;
};

export const storeArtifact = (
	datasetRid: string,
	entries: { path: string; bytes: Uint8Array }[],
): ArtifactRef => {
	const createdAt = new Date().toISOString();
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: createdAt,
		closedAt: createdAt,
	});
	for (const entry of entries)
		files.push({
			path: entry.path,
			datasetRid,
			transactionRid,
			sizeBytes: entry.bytes.byteLength,
			...fileBody(entry.bytes),
		});
	const resource = resources.find((item) => item.rid === datasetRid);
	if (resource) resource.updatedAt = createdAt;
	notifyTransactionCommit(datasetRid);
	scheduleFlush();
	return { datasetRid, transactionRid };
};

export const artifactEntries = (ref: ArtifactRef) =>
	files
		.filter(
			(file) =>
				file.datasetRid === ref.datasetRid &&
				file.transactionRid === ref.transactionRid,
		)
		.map((file) => {
			const data = fileData(file);
			return {
				path: file.path,
				bytes: typeof data === "string" ? new TextEncoder().encode(data) : data,
			};
		});

const walk = async (root: string, directory = root): Promise<string[]> => {
	const found: string[] = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const full = join(directory, entry.name);
		if (entry.isDirectory()) found.push(...(await walk(root, full)));
		else found.push(relative(root, full));
	}
	return found;
};

export const collectDirectory = async (directory: string) =>
	Promise.all(
		(await walk(directory)).map(async (path) => ({
			path,
			bytes: new Uint8Array(await readFile(join(directory, path))),
		})),
	);

export const materialize = async (ref: ArtifactRef, directory: string) => {
	const entries = artifactEntries(ref);
	if (!entries.length) throw new Error(`the artifact ${ref.transactionRid} has no files`);
	for (const entry of entries) {
		const target = join(directory, entry.path);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, entry.bytes);
	}
};

export const artifactUrls = (ref: ArtifactRef) =>
	artifactEntries(ref).map((entry) => ({
		path: entry.path,
		sizeBytes: entry.bytes.byteLength,
		url: `/foundry-data-proxy/api/dataproxy/datasets/${ref.datasetRid}/transactions/${ref.transactionRid}/${entry.path}`,
	}));
