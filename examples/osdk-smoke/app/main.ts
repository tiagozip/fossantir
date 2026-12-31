import { createClient } from "@osdk/client";
import {
	$ontologyRid,
	createFlights,
	flights,
	modifyFlights,
	sumOrderAmounts,
} from "@fossantir-smoke/sdk";

const baseUrl = process.env.FOSSANTIR_URL ?? "http://localhost:5173";
const token = process.env.FOSSANTIR_TOKEN ?? "";
const client = createClient(baseUrl, $ontologyRid, async () => token);

const results: boolean[] = [];
const check = (label: string, ok: boolean, detail: unknown) => {
	results.push(ok);
	console.log(`${ok ? "ok  " : "FAIL"} ${label}`, JSON.stringify(detail));
};

const page = await client(flights).fetchPage({ $pageSize: 5 });
check(
	"generated sdk fetchPage",
	page.data.length > 0,
	page.data.map((flight) => flight.flight_id),
);

const origin = page.data[0].origin ?? "";
const filtered = await client(flights)
	.where({ origin: { $eq: origin } })
	.fetchPage();
check(
	`generated sdk where origin = ${origin}`,
	filtered.data.every((flight) => flight.origin === origin),
	filtered.data.length,
);

const grouped = await client(flights).aggregate({
	$select: { $count: "unordered", "delay_min:max": "unordered" },
	$groupBy: { origin: "exact" },
});
check(
	"generated sdk aggregate by origin",
	grouped.length > 0,
	grouped.map((group) => [group.$group.origin, group.$count]),
);

const id = 200_000 + (Date.now() % 1_000_000);
const edits = await client(createFlights).applyAction(
	{ flight_id: id, origin: "LIS", dest: "OPO", delay_min: 3 },
	{ $returnEdits: true },
);
check(
	"generated sdk applyAction create",
	edits.type === "edits" && edits.addedObjects?.length === 1,
	edits.type,
);

await client(modifyFlights).applyAction({ objectRid: id, delay_min: 11 });
const flight = await client(flights).fetchOne(id);
check("generated sdk applyAction modify", flight.delay_min === 11, flight.delay_min);

const sum = await client(sumOrderAmounts).executeFunction({ amounts: [2, 3.25] });
check("generated sdk executeFunction", sum === 5.25, sum);

console.log(`${results.filter(Boolean).length}/${results.length} passed`);
if (results.includes(false)) process.exit(1);
