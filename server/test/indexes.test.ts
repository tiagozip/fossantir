import { afterAll, beforeAll, expect, test } from "bun:test";
import { runMigrations } from "../db";
import { scratchDatabase } from "./scratch-db";

let scratch: Awaited<ReturnType<typeof scratchDatabase>>;

beforeAll(async () => {
	scratch = await scratchDatabase("fossantir_big_prod_hardening_idx");
	await runMigrations(scratch.sql);
});

afterAll(async () => {
	await scratch.drop();
});

const expected: Record<string, string[]> = {
	resources: ["resources_parent"],
	branches: ["branches_dataset"],
	transactions: ["transactions_dataset", "transactions_dataset_branch"],
	files: ["files_transaction"],
	audit_log: [
		"audit_log_ts_idx",
		"audit_log_actor_idx",
		"audit_log_rid_idx",
		"audit_log_action_idx",
	],
	sessions: ["sessions_user", "sessions_expires"],
	api_tokens: ["api_tokens_hash_key", "api_tokens_user"],
	group_members: ["group_members_user"],
	kv: ["kv_pkey", "kv_namespace_updated"],
};

test("every hot query path has its index", async () => {
	const rows = (await scratch.sql`select tablename, indexname from pg_indexes where schemaname = 'public'`) as Array<{
		tablename: string;
		indexname: string;
	}>;
	const have = new Set(rows.map((row) => `${row.tablename}.${row.indexname}`));
	const missing = Object.entries(expected).flatMap(([table, names]) =>
		names
			.filter((name) => !have.has(`${table}.${name}`))
			.map((name) => `${table}.${name}`),
	);
	expect(missing).toEqual([]);
});

test("the sessions expiry lookup and the group membership lookup use an index", async () => {
	const plan = async (query: string) =>
		(
			await scratch.sql.begin(async (tx) => {
				await tx.unsafe("set local enable_seqscan = off");
				return (await tx.unsafe(`explain ${query}`)) as Array<
					Record<string, string>
				>;
			})
		)
			.map((row) => Object.values(row)[0])
			.join("\n");
	expect(await plan("select id from sessions where expires_at < now()")).toContain(
		"sessions_expires",
	);
	expect(
		await plan(
			"select group_id from group_members where user_id = '00000000-0000-0000-0000-000000000000'",
		),
	).toContain("group_members_user");
});
