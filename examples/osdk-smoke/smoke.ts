import { createClient } from "@osdk/client";
import { Ontologies } from "@osdk/foundry";

const baseUrl = process.env.FOSSANTIR_URL ?? "http://localhost:5173";
const token = process.env.FOSSANTIR_TOKEN;
if (!token) throw new Error("set FOSSANTIR_TOKEN to a personal access token");

const client = createClient(
	baseUrl,
	"ri.ontology.main.ontology.fossantir",
	async () => token,
);

const Flight = { type: "object", apiName: "flights" } as never;
const CreateFlight = { type: "action", apiName: "create-flights" } as never;
const ModifyFlight = { type: "action", apiName: "modify-flights" } as never;
const SumOrderAmounts = { type: "query", apiName: "sumOrderAmounts" } as never;

type Row = Record<string, unknown>;
const results: { label: string; ok: boolean }[] = [];
const check = (label: string, ok: boolean, detail: unknown) => {
	results.push({ label, ok });
	console.log(`${ok ? "ok  " : "FAIL"} ${label}`, JSON.stringify(detail));
};

const ontologies = await Ontologies.OntologiesV2.list(client);
check(
	"platform sdk lists ontologies",
	ontologies.data.some((o) => o.apiName === "fossantir"),
	ontologies.data.map((o) => o.apiName),
);

const page = await client(Flight).fetchPage({ $pageSize: 5 });
const rows = page.data as Row[];
check("fetchPage flights", rows.length > 0, rows.map((f) => f.$primaryKey));

const origin = rows[0].origin as string;
const filtered = (
	await client(Flight)
		.where({ origin: { $eq: origin } } as never)
		.fetchPage({ $pageSize: 50 })
).data as Row[];
check(
	`where origin = ${origin}`,
	filtered.length > 0 && filtered.every((f) => f.origin === origin),
	filtered.length,
);

const totals = (await client(Flight).aggregate({
	$select: { $count: "unordered", "delay_min:avg": "unordered" },
} as never)) as { $count: number };
check("aggregate count and avg", totals.$count >= rows.length, totals);

const grouped = (await client(Flight).aggregate({
	$select: { $count: "unordered" },
	$groupBy: { origin: "exact" },
} as never)) as unknown[];
check("aggregate group by origin", grouped.length > 0, grouped.slice(0, 3));

const id = 100_000 + (Date.now() % 1_000_000);
const edits = (await client(CreateFlight).applyAction(
	{ flight_id: id, origin: "SFO", dest: "JFK", date: "2026-11-26", delay_min: 7 } as never,
	{ $returnEdits: true } as never,
)) as { addedObjects?: unknown[] } | undefined;
check(
	"applyAction create-flights returns edits",
	(edits?.addedObjects?.length ?? 0) === 1,
	edits,
);

const created = (await client(Flight).fetchOne(id as never)) as Row;
check("fetchOne created flight", created.dest === "JFK", created);

await client(ModifyFlight).applyAction({ objectRid: id, delay_min: 42 } as never);
const modified = (await client(Flight).fetchOne(id as never)) as Row;
check("applyAction modify-flights", modified.delay_min === 42, modified.delay_min);

const sum = await client(SumOrderAmounts).executeFunction({
	amounts: [1, 2.5],
} as never);
check("executeFunction sumOrderAmounts", sum === 3.5, sum);

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
