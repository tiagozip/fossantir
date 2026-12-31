import contour from "../services/contour";
import vertex from "../services/vertex";
import workshop from "../services/workshop";
import { routes } from "./geo";
import { customActionTypes, modifyOntology } from "./ontology-changes";
import {
	branches,
	type Field,
	files,
	type LinkTypeDef,
	linkTypeDefs,
	me,
	notifyTransactionCommit,
	resources,
	schemas,
	scheduleFlush,
	transactions,
} from "./store";

const seededAt = "2026-11-20T08:00:00.000Z";
export const airlineFolderRid = "ri.compass.main.folder.airline-ops";
const projectRid = "ri.compass.main.folder.proj-demo";
export const demoAnalysisRid = "ri.contour.main.analysis.airline-ops-delays";
const datasetRid = (name: string) => `ri.foundry.main.dataset.${name}`;
const field = (name: string, type: Field["type"], nullable = false): Field => ({ name, type, nullable });

const datasets: { name: string; description: string; fields: Field[]; lines: string[] }[] = [
	{
		name: "aircraft",
		description: "airline fleet with tail number, type and home base",
		fields: [
			field("tail_number", "STRING"),
			field("model", "STRING"),
			field("seats", "INTEGER"),
			field("home_base", "STRING"),
			field("status", "STRING"),
		],
		lines: [
			"N101FX,A320neo,180,JFK,ACTIVE",
			"N102FX,A320neo,180,LAX,ACTIVE",
			"N201FX,737-800,166,ORD,MAINTENANCE",
			"N202FX,737-800,166,SEA,ACTIVE",
			"N301FX,A321XLR,206,BOS,ACTIVE",
		],
	},
	{
		name: "crew_members",
		description: "pilots and cabin crew with their base airport",
		fields: [field("crew_id", "STRING"), field("name", "STRING"), field("role", "STRING"), field("base", "STRING")],
		lines: [
			"C001,Ana Ribeiro,CAPTAIN,JFK",
			"C002,Marcus Lee,FIRST_OFFICER,JFK",
			"C003,Priya Nair,CAPTAIN,LAX",
			"C004,Tom Becker,PURSER,ORD",
			"C005,Lena Ortiz,FIRST_OFFICER,SEA",
		],
	},
	{
		name: "flight_legs",
		description: "scheduled flight legs with the operating aircraft, crew and delay",
		fields: [
			field("leg_id", "STRING"),
			field("flight_number", "STRING"),
			field("tail_number", "STRING"),
			field("captain_id", "STRING"),
			field("origin", "STRING"),
			field("dest", "STRING"),
			field("departure", "TIMESTAMP"),
			field("delay_min", "INTEGER"),
			field("status", "STRING"),
		],
		lines: [
			"L1,FX100,N101FX,C001,JFK,LAX,2026-11-20T07:00:00Z,0,LANDED",
			"L2,FX101,N102FX,C003,LAX,SFO,2026-11-20T09:30:00Z,25,LANDED",
			"L3,FX200,N202FX,C005,SEA,ORD,2026-11-20T11:15:00Z,70,DELAYED",
			"L4,FX300,N301FX,C001,BOS,JFK,2026-11-20T13:00:00Z,5,SCHEDULED",
			"L5,FX301,N301FX,C002,JFK,SEA,2026-11-20T18:40:00Z,0,SCHEDULED",
			"L6,FX102,N101FX,C003,LAX,BOS,2026-11-21T06:10:00Z,15,SCHEDULED",
		],
	},
	{
		name: "maintenance_events",
		description: "maintenance work orders raised against aircraft",
		fields: [
			field("event_id", "STRING"),
			field("tail_number", "STRING"),
			field("kind", "STRING"),
			field("opened_at", "TIMESTAMP"),
			field("severity", "STRING"),
		],
		lines: [
			"M1,N201FX,A_CHECK,2026-11-18T22:00:00Z,ROUTINE",
			"M2,N202FX,HYDRAULIC_LEAK,2026-11-19T04:30:00Z,HIGH",
			"M3,N101FX,TIRE_CHANGE,2026-11-19T16:00:00Z,LOW",
		],
	},
];

const link = (id: string, from: string, fromKey: string, to: string, toKey: string, many: string, one: string): LinkTypeDef => ({
	id,
	rid: `ri.ontology.main.link-type.${id}`,
	fromObjectType: from,
	fromKey,
	toObjectType: to,
	toKey,
	cardinality: "ONE_TO_MANY",
	metadata: {
		manyApiName: to,
		manyPluralDisplayName: many,
		oneApiName: from,
		oneDisplayName: one,
		onePluralDisplayName: `${one}s`,
	},
});

export const demoLinkTypes = [
	link("aircraft-flight_legs", "aircraft", "tail_number", "flight_legs", "tail_number", "Flight legs", "Aircraft"),
	link("aircraft-maintenance_events", "aircraft", "tail_number", "maintenance_events", "tail_number", "Maintenance events", "Aircraft"),
	link("crew-flight_legs", "crew_members", "crew_id", "flight_legs", "captain_id", "Captained legs", "Captain"),
	link("airport-flight_legs", "airports", "code", "flight_legs", "origin", "Departing legs", "Origin airport"),
];

export const demoActionApiName = "report-maintenance-event";

const seedDatasets = () => {
	if (!resources.some((x) => x.rid === airlineFolderRid))
		resources.push({
			rid: airlineFolderRid,
			name: "Airline Ops",
			type: "compass-folder",
			parent: projectRid,
			createdBy: me.id,
			createdAt: seededAt,
			updatedAt: seededAt,
		});
	for (const ds of datasets) {
		const rid = datasetRid(ds.name);
		if (resources.some((x) => x.rid === rid)) continue;
		const transactionRid = `ri.foundry-catalog.main.transaction.${ds.name}-1`;
		const content = `${[ds.fields.map((f) => f.name).join(","), ...ds.lines].join("\n")}\n`;
		resources.push({
			rid,
			name: ds.name,
			type: "dataset",
			parent: airlineFolderRid,
			createdBy: me.id,
			createdAt: seededAt,
			updatedAt: seededAt,
			description: ds.description,
		});
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${ds.name}-master`, datasetRid: rid, parentBranchId: null, createdAt: seededAt });
		transactions.push({ rid: transactionRid, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: seededAt, closedAt: seededAt });
		files.push({ path: "data.csv", datasetRid: rid, transactionRid, sizeBytes: Buffer.byteLength(content), content });
		schemas.push({ datasetRid: rid, branchId: "master", fields: ds.fields });
		notifyTransactionCommit(rid);
	}
	linkTypeDefs.push(...demoLinkTypes.filter((l) => !linkTypeDefs.some((x) => x.id === l.id)));
};

const seedAction = async () => {
	if (customActionTypes().some((x) => (x as { metadata?: { apiName?: string } }).metadata?.apiName === demoActionApiName)) return;
	const param = (displayName: string) => ({
		type: { type: "string", string: {} },
		displayMetadata: { displayName },
		validation: { defaultValidation: {} },
	});
	const ids = ["event_id", "tail_number", "kind", "severity"];
	await modifyOntology({
		actionTypesToCreate: {
			reportMaintenance: {
				apiName: demoActionApiName,
				displayMetadata: { displayName: "Report maintenance event" },
				logic: {
					rules: [
						{
							type: "addObjectRule",
							addObjectRule: {
								objectTypeId: "maintenance_events",
								propertyValues: Object.fromEntries(ids.map((id) => [id, { type: "parameterId", parameterId: id }])),
								logicRuleIdentifier: { type: "logicRuleIdInRequest", logicRuleIdInRequest: "r1" },
							},
						},
					],
				},
				parameters: {
					event_id: param("Event id"),
					tail_number: param("Tail number"),
					kind: param("Kind"),
					severity: param("Severity"),
				},
				parameterOrdering: ids,
			},
		},
	});
};

const call = async (svc: { handle: (ctx: never) => unknown }, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = (await svc.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as never)) as Response | undefined;
	return response?.ok ? response.json() : undefined;
};

const ridNamed = (name: string) => resources.find((x) => x.parent === airlineFolderRid && x.name === name)?.rid;

const seedApps = async () => {
	if (!ridNamed("Delay analysis"))
		await call(
			contour,
			"POST",
			`/contour/api/analyses/create-analysis?name=${encodeURIComponent("Delay analysis")}&parentFolderId=${airlineFolderRid}&analysisRid=${demoAnalysisRid}`,
		);
	if (!ridNamed("Ops control center"))
		await call(workshop, "POST", "/carbon-server/api/modules/v2", {
			parentFolderRid: airlineFolderRid,
			defaultName: "Ops control center",
		});
	if (!ridNamed("Fleet network"))
		await call(vertex, "POST", "/opus-server/api/graph/v2/graph", {
			name: "Fleet network",
			parentFolderRid: airlineFolderRid,
			graphState: { notes: { notes: {}, componentRootIdToNotes: {} } },
			subGraphs: { root: { subGraphType: "GRAPH", displayName: "Fleet network", components: {} } },
		});
	return { analysis: ridNamed("Delay analysis"), workshop: ridNamed("Ops control center"), graph: ridNamed("Fleet network") };
};

export const registerDemoSeed = async () => {
	if (process.env.FOSSANTIR_DEMO_SEED !== "1") return undefined;
	seedDatasets();
	if (!routes.some((r) => r.objectType === "flight_legs"))
		routes.push({ objectType: "flight_legs", property: "route", from: "origin", to: "dest", target: "airports", key: "code", point: "location" });
	await seedAction();
	const apps = await seedApps();
	scheduleFlush();
	return apps;
};

export const airlineDatasetRids = () => datasets.map((ds) => datasetRid(ds.name));
