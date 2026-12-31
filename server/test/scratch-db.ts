import { SQL } from "bun";

const base =
	process.env.FOSSANTIR_PG ??
	"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";

export const scratchDatabase = async (label: string) => {
	const name = `${process.env.TEST_DB_PREFIX ?? ""}${label}`;
	const admin = new SQL(base, { max: 1 });
	await admin.unsafe(`drop database if exists ${name} with (force)`);
	await admin.unsafe(`create database ${name}`);
	await admin.close();
	const url = base.replace(/\/[^/]+$/, `/${name}`);
	const sql = new SQL(url, { max: 4 });
	return {
		url,
		sql,
		drop: async () => {
			await sql.close();
			const cleaner = new SQL(base, { max: 1 });
			await cleaner.unsafe(`drop database if exists ${name} with (force)`);
			await cleaner.close();
		},
	};
};
