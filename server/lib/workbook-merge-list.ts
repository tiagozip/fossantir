import { migrate, pg } from "../db";

export const listWorkbookMerges = async (workbookRid: string, statuses: string[]) => {
	await migrate();
	const rows = await pg`select value from kv where namespace = 'vector:merges' and value->>'workbookRid' = ${workbookRid} order by key`;
	return rows.map((row) => row.value).filter((merge) => !statuses.length || statuses.includes(merge.status));
};
