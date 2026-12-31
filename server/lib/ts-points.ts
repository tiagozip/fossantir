import { migrate, pg } from "../db";

export type TsPoint = { t: number; v: number | string };

export type TsAgg = "min" | "max" | "avg" | "count" | "first" | "last";

export type TsBucket = {
	t: number;
	min?: number;
	max?: number;
	avg?: number;
	count?: number;
	first?: number | string;
	last?: number | string;
};

type Row = { t: string | number; num: number | null; str: string | null };

const batchSize = 50000;
const allAggs: TsAgg[] = ["min", "max", "avg", "count", "first", "last"];

const toPoint = (row: Row): TsPoint => ({
	t: Number(row.t),
	v: row.num ?? (row.str as string),
});

export const putPoints = async (seriesId: string, points: TsPoint[]) => {
	if (!points.length) return 0;
	await migrate();
	const unique = new Map<number, TsPoint>();
	for (const point of points) {
		if (!Number.isFinite(point.t))
			throw new Error(`invalid timestamp ${point.t}`);
		const validNumber = typeof point.v === "number" && Number.isFinite(point.v);
		if (!validNumber && typeof point.v !== "string")
			throw new Error(`invalid value at ${point.t}`);
		unique.set(Math.trunc(point.t), point);
	}
	const rows = [...unique.entries()];
	const numeric = rows.filter(([, point]) => typeof point.v === "number");
	const text = rows.filter(([, point]) => typeof point.v !== "number");
	for (let start = 0; start < numeric.length; start += batchSize) {
		const batch = numeric.slice(start, start + batchSize);
		const times = `{${batch.map(([t]) => t).join(",")}}`;
		const values = `{${batch.map(([, point]) => point.v).join(",")}}`;
		await pg`insert into ts_points (series_id, t, num, str)
			select ${seriesId}, u.t, u.num, null
			from unnest(${times}::bigint[], ${values}::double precision[]) as u(t, num)
			on conflict (series_id, t) do update set num = excluded.num, str = excluded.str`;
	}
	for (let start = 0; start < text.length; start += batchSize) {
		const batch = JSON.stringify(text.slice(start, start + batchSize).map(([t, point]) => ({ t, str: point.v })));
		await pg`insert into ts_points (series_id, t, num, str)
			select ${seriesId}, r.t, null, r.str
			from jsonb_to_recordset((${batch}::text)::jsonb) as r(t bigint, str text)
			on conflict (series_id, t) do update set num = excluded.num, str = excluded.str`;
	}
	return rows.length;
};

export const getPoints = async (
	seriesId: string,
	fromMs: number,
	toMs: number,
	limit?: number,
) => {
	await migrate();
	const max =
		limit !== undefined && Number.isFinite(limit) && limit >= 0
			? Math.floor(limit)
			: null;
	const rows = (await pg`select t, num, str from ts_points
		where series_id = ${seriesId} and t >= ${fromMs} and t < ${toMs}
		order by t asc limit ${max}`) as Row[];
	return rows.map(toPoint);
};

export const firstPoint = async (seriesId: string) => {
	await migrate();
	const rows = (await pg`select t, num, str from ts_points
		where series_id = ${seriesId} order by t asc limit 1`) as Row[];
	return rows[0] ? toPoint(rows[0]) : undefined;
};

export const lastPoint = async (seriesId: string) => {
	await migrate();
	const rows = (await pg`select t, num, str from ts_points
		where series_id = ${seriesId} order by t desc limit 1`) as Row[];
	return rows[0] ? toPoint(rows[0]) : undefined;
};

export const downsample = async (
	seriesId: string,
	fromMs: number,
	toMs: number,
	bucketMs: number,
	aggs: TsAgg[] = allAggs,
) => {
	if (!(bucketMs >= 1)) throw new Error("bucketMs must be at least 1");
	await migrate();
	const size = Math.floor(bucketMs);
	const rows = (await pg`select
			(t - ${fromMs}::bigint) / ${size}::bigint as b,
			min(num) as min, max(num) as max, avg(num) as avg, count(*) as count,
			(array_agg(num order by t asc))[1] as first_num,
			(array_agg(str order by t asc))[1] as first_str,
			(array_agg(num order by t desc))[1] as last_num,
			(array_agg(str order by t desc))[1] as last_str
		from ts_points
		where series_id = ${seriesId} and t >= ${fromMs} and t < ${toMs}
		group by b order by b`) as Record<string, unknown>[];
	return rows.map((row) => {
		const bucket: TsBucket = { t: Number(fromMs) + Number(row.b) * size };
		for (const agg of aggs) {
			if (agg === "count") bucket.count = Number(row.count);
			else if (agg === "first")
				bucket.first = (row.first_num ?? row.first_str) as number | string;
			else if (agg === "last")
				bucket.last = (row.last_num ?? row.last_str) as number | string;
			else if (row[agg] !== null && row[agg] !== undefined)
				bucket[agg] = Number(row[agg]);
		}
		return bucket;
	});
};

export const deleteRange = async (
	seriesId: string,
	fromMs: number,
	toMs: number,
) => {
	await migrate();
	const rows = await pg`delete from ts_points
		where series_id = ${seriesId} and t >= ${fromMs} and t < ${toMs} returning t`;
	return rows.length as number;
};
