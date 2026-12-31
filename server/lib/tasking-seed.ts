import {
	branches,
	type Field,
	files,
	me,
	notifyTransactionCommit,
	resources,
	scheduleFlush,
	schemas,
	transactions,
} from "./store";

const seededAt = "2026-11-26T22:00:00.000Z";
const projectRid = "ri.compass.main.folder.proj-demo";
export const taskingFolderRid = "ri.compass.main.folder.tasking";

const text = (name: string, nullable = true): Field => ({
	name,
	type: "STRING",
	nullable,
});

const datasets = [
	{
		name: "tasks",
		description:
			"tasks on the tasking board, each optionally linked to an ontology object",
		fields: [
			text("task_id", false),
			text("title", false),
			text("description"),
			text("status"),
			text("assignee"),
			text("linked_type"),
			text("linked_key"),
			text("due_date"),
			text("created_at"),
		],
		lines: [
			"task_id,title,description,status,assignee,linked_type,linked_key,due_date,created_at",
			"T-1,Inspect runway lighting,check the approach lights,todo,alice,airports,JFK,2026-12-01,2026-11-26T09:00:00Z",
			"T-2,Update gate map,,in_progress,bob,airports,LAX,2026-12-03,2026-11-26T09:30:00Z",
			"T-3,Close out audit,,done,alice,,,,2026-11-25T16:00:00Z",
		],
	},
	{
		name: "task_comments",
		description: "comments left on tasking board tasks",
		fields: [
			text("comment_id", false),
			text("task_id", false),
			text("author"),
			text("body"),
			text("created_at"),
		],
		lines: [
			"comment_id,task_id,author,body,created_at",
			"C-1,T-2,bob,halfway there,2026-11-26T10:00:00Z",
		],
	},
];

const datasetRid = (name: string) => `ri.foundry.main.dataset.${name}`;

export const registerTaskingSeed = () => {
	if (!resources.some((r) => r.rid === taskingFolderRid))
		resources.push({
			rid: taskingFolderRid,
			name: "Tasking",
			type: "compass-folder",
			parent: projectRid,
			createdBy: me.id,
			createdAt: seededAt,
			updatedAt: seededAt,
		});
	const added: string[] = [];
	for (const ds of datasets) {
		const rid = datasetRid(ds.name);
		if (resources.some((r) => r.rid === rid)) continue;
		const transactionRid = `ri.foundry-catalog.main.transaction.${ds.name}-1`;
		const content = `${ds.lines.join("\n")}\n`;
		resources.push({
			rid,
			name: ds.name,
			type: "dataset",
			parent: taskingFolderRid,
			createdBy: me.id,
			createdAt: seededAt,
			updatedAt: seededAt,
			description: ds.description,
		});
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${ds.name}-master`,
			datasetRid: rid,
			parentBranchId: null,
			createdAt: seededAt,
		});
		transactions.push({
			rid: transactionRid,
			datasetRid: rid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: seededAt,
			closedAt: seededAt,
		});
		files.push({
			path: "data.csv",
			datasetRid: rid,
			transactionRid,
			sizeBytes: Buffer.byteLength(content),
			content,
		});
		schemas.push({ datasetRid: rid, branchId: "master", fields: ds.fields });
		notifyTransactionCommit(rid);
		added.push(rid);
	}
	if (added.length) scheduleFlush();
	return added;
};

export const taskingDatasetRids = () => datasets.map((ds) => datasetRid(ds.name));
