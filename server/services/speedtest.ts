import { databaseReady, kvGet, kvSet, pg, transaction } from "../db";
import { internalError, invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/speedtest";
type RecordValue = { kind: string; value: unknown; timestamp: string; userId?: string };
const read = async () => (await kvGet<RecordValue[]>("speedtest", "results")) ?? [];
const record = async (kind: string, value: unknown) => {
	await transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext('speedtest:results'))`;
		const records = await read();
		records.push({ kind, value, timestamp: new Date().toISOString(), userId: currentUser().id });
		await kvSet("speedtest", "results", records.slice(-1000));
	});
};
const handle = async ({ path, method, url, req, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (method === "GET" && rest === "/info") {
		const records = await read();
		return json({ maxDownloadSize: 1048576, resultsRecorded: records.length });
	}
	if (method === "GET" && rest === "/ping") {
		return (await databaseReady()) ? json({}) : internalError();
	}
	if (method === "GET" && rest === "/download") {
		const size = Number(url.searchParams.get("size") ?? 0);
		const seed = Number(url.searchParams.get("seed") ?? 0);
		if (!Number.isInteger(size) || size < 0 || size > 1048576 || !Number.isFinite(seed)) return invalidArgument();
		const bytes = new Uint8Array(size);
		let state = seed >>> 0;
		for (let i = 0; i < size; i++) {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			bytes[i] = state >>> 24;
		}
		await record("download", { size, seed });
		return new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
	}
	if (method === "POST" && (rest === "/sink" || rest === "/upload")) {
		const bytes = await req.arrayBuffer();
		await record(rest.slice(1), { size: bytes.byteLength });
		return json({});
	}
	if (method === "POST" && (rest === "/result" || rest === "/browser-benchmark-result")) {
		await record(rest.slice(1), await body());
		return json({});
	}
	if (method === "PUT" && rest === "/network-metrics") {
		await record("network-metrics", await body());
		return json({});
	}
	if (method === "PUT" && rest === "/remote-network-diagnostics") {
		const request = await body();
		const records = await read();
		await record("remote-network-diagnostics", request);
		const user = currentUser();
		return json({ results: records.filter((entry) => entry.kind === "network-metrics" && (user.isAdmin || entry.userId === user.id)).map((entry) => entry.value) });
	}
	return undefined;
};

export default { name: "speedtest", prefix, handle } satisfies Service;
