import { me, schemaOf, transactions } from "./store";
import { authorize, READ } from "./access";

type RidAndBranch = { rid: string; branch: string };
type QueryRequest = {
	query?: unknown;
	variables?: { datasets?: RidAndBranch[] };
};

const schemaOfRow = ({ rid, branch }: RidAndBranch) => {
	const schema = schemaOf(rid, branch);
	return {
		rid,
		branch,
		schema: schema
			? {
					fieldSchemaList: schema.fields.map((field) => ({
						...field,
						type: field.type.toUpperCase(),
						customMetadata: {},
					})),
				}
			: null,
	};
};

const transactionOfRow = ({ rid, branch }: RidAndBranch) => {
	const transaction = transactions.findLast(
		(candidate) =>
			candidate.datasetRid === rid && candidate.branchId === branch,
	);
	return {
		rid,
		branch,
		transaction: transaction
			? {
					rid: transaction.rid,
					datasetRid: transaction.datasetRid,
					branchId: transaction.branchId,
					type: transaction.type,
					transactionType: transaction.type,
					status: transaction.status,
					startTime: transaction.startedAt,
					closeTime: transaction.closedAt,
					attribution: { userId: me.id, time: transaction.startedAt },
					isDataDeleted: false,
				}
			: null,
	};
};

export const monocleQuery = async (request: QueryRequest) => {
	if (typeof request.query !== "string") return undefined;
	const datasets = Array.isArray(request.variables?.datasets) ? request.variables.datasets : [];
	const visible = await Promise.all(datasets.map(async (item) =>
		typeof item?.rid === "string" && (await authorize(item.rid, READ)).allowed ? item : undefined,
	));
	if (/ret:\s*schemas\(/.test(request.query))
		return { data: { ret: visible.map((item) => item ? schemaOfRow(item) : { rid: undefined, branch: undefined, schema: null }) } };
	if (/ret:\s*transactions\(/.test(request.query))
		return { data: { ret: visible.map((item) => item ? transactionOfRow(item) : { rid: undefined, branch: undefined, transaction: null }) } };
	if (/ret:\s*(schemas|transactions)Unsubscribe\(/.test(request.query))
		return { data: { ret: true } };
	return undefined;
};
