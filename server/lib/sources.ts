import {
	describeQuery,
	describeTable,
	filesPattern,
	filesReader,
} from "../query/introspect";
import {
	branches,
	type Connection,
	connections,
	datasetSources,
	me,
	notifyTransactionCommit,
	now,
	resources,
	schemas,
	transactions,
} from "./store";

export { clickhouseFieldType } from "../query/introspect";

export const ensureConnection = (connection: Connection) => {
	const existing = connections.find((c) => c.rid === connection.rid);
	if (existing) return existing;
	connections.push(connection);
	return connection;
};

export const registerVirtualDataset = async ({
	connection,
	table,
	query: inputQuery,
	datasetRid,
	name,
	parent,
	description,
	slug,
}: {
	connection: Connection;
	table?: string;
	query?: string;
	datasetRid: string;
	name: string;
	parent: string;
	description?: string;
	slug?: string;
}) => {
	if (!table && !inputQuery)
		throw new Error("registerVirtualDataset needs a table or query");
	const fields = inputQuery
		? await describeQuery(connection, inputQuery)
		: await describeTable(connection, table as string);
	const query = inputQuery
		? inputQuery
		: connection.type === "files"
			? `SELECT * FROM ${filesReader(filesPattern(connection, table as string))}`
			: null;
	const key = slug ?? name;
	const stamp = now();
	if (!resources.some((r) => r.rid === datasetRid))
		resources.push({
			rid: datasetRid,
			name,
			type: "dataset",
			parent,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
			description:
				description ??
				`virtual dataset over ${connection.name} ${table ?? "query"}`,
		});
	if (!branches.some((b) => b.datasetRid === datasetRid))
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${key}-master`,
			datasetRid,
			parentBranchId: null,
			createdAt: stamp,
		});
	if (!transactions.some((t) => t.datasetRid === datasetRid))
		transactions.push({
			rid: `ri.foundry-catalog.main.transaction.${key}-virtual`,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: stamp,
			closedAt: stamp,
		});
	const schema = schemas.find(
		(s) => s.datasetRid === datasetRid && s.branchId === "master",
	);
	if (schema) schema.fields = fields;
	else schemas.push({ datasetRid, branchId: "master", fields });
	const source = datasetSources.find((s) => s.datasetRid === datasetRid);
	if (source) {
		source.connectionRid = connection.rid;
		source.tableRef = query ? null : table;
		source.query = query;
	} else
		datasetSources.push({
			datasetRid,
			connectionRid: connection.rid,
			tableRef: query ? null : table,
			query,
		});
	notifyTransactionCommit(datasetRid);
	return fields;
};

export const registerClickhouseTable = registerVirtualDataset;
