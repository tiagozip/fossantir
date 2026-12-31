import type {
	Branch,
	DataFile,
	LinkTypeDef,
	Resource,
	Schema,
	Transaction,
} from "../lib/store";

const t0 = "2026-11-01T09:00:00.000Z";
const meId = "78cdaabc-5f0d-49d8-a4c1-5251f635f027";

export const demoSeed = () => {
	const r = (s: string) => `ri.compass.main.folder.${s}`;
	const d = (s: string) => `ri.foundry.main.dataset.${s}`;

	const resources: Resource[] = [
		{
			rid: "ri.compass.main.folder.0",
			name: "Foundry",
			type: "compass-folder",
			parent: null,
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
		},
		{
			rid: r("home"),
			name: "Home",
			type: "compass-folder",
			parent: "ri.compass.main.folder.0",
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
		},
		{
			rid: r("proj-demo"),
			name: "Demo Project",
			type: "compass-project",
			parent: r("home"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "seed project",
		},
		{
			rid: r("datasets"),
			name: "datasets",
			type: "compass-folder",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
		},
		{
			rid: d("flights"),
			name: "flights",
			type: "dataset",
			parent: r("datasets"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
		},
		{
			rid: d("airports"),
			name: "airports",
			type: "dataset",
			parent: r("datasets"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
		},
		{
			rid: "ri.aip-agents.main.skill.flights-ops-briefing",
			name: "flights-ops-briefing",
			type: "aip-skill",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "Standard instructions for summarizing flight and airport operations.",
		},
		{
			rid: "ri.aip-assist.main.walkthrough.welcome",
			name: "Welcome to fossantir",
			type: "aip-assist-walkthrough",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "Interactive onboarding walkthrough for datasets and flight operations.",
		},
		{
			rid: "ri.third-party-applications.main.application.ontology-mcp-app",
			name: "Ontology Assistant MCP App",
			type: "third-party-application",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description:
				"Developer Console OAuth application backing Flight Operations Ontology MCP",
		},
		{
			rid: "ri.third-party-applications.main.application.demo-app",
			name: "Foundry Demo App",
			type: "third-party-application",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "Internal demo OAuth client",
		},
		{
			rid: "ri.third-party-applications.main.application.ops-copilot-app",
			name: "Operations Copilot App",
			type: "third-party-application",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description:
				"Developer Console OAuth application for Operations Copilot",
		},
		{
			rid: "ri.mcp.main.ontology-mcp.flight-ops-mcp",
			name: "Flight Operations Ontology MCP",
			type: "ontology-mcp",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description:
				"Ontology MCP server exposing flight, airport, and maintenance object types, actions, and functions.",
		},
		{
			rid: "ri.mcp.main.ontology-mcp.demo-app-mcp",
			name: "Foundry Demo Ontology MCP",
			type: "ontology-mcp",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "Ontology MCP server for Foundry Demo App.",
		},
		{
			rid: "ri.stemma.main.repository.repo-airline",
			name: "Flight Operations Codex Plugin",
			type: "code-repository",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description:
				"Codex plugin repository for Flight Operations Ontology MCP.",
		},
		{
			rid: "ri.models.main.model.demo",
			name: "Demo model",
			type: "model",
			parent: r("proj-demo"),
			createdBy: meId,
			createdAt: t0,
			updatedAt: t0,
			description: "Synthetic tabular model for the model asset screen.",
		},
	];

	const branches: Branch[] = [
		{
			id: "master",
			rid: "ri.foundry-catalog.main.branch.flights-master",
			datasetRid: d("flights"),
			parentBranchId: null,
			createdAt: t0,
		},
		{
			id: "master",
			rid: "ri.foundry-catalog.main.branch.airports-master",
			datasetRid: d("airports"),
			parentBranchId: null,
			createdAt: t0,
		},
	];

	const transactions: Transaction[] = [
		{
			rid: "ri.foundry-catalog.main.transaction.flights-1",
			datasetRid: d("flights"),
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: t0,
			closedAt: t0,
		},
		{
			rid: "ri.foundry-catalog.main.transaction.airports-1",
			datasetRid: d("airports"),
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: t0,
			closedAt: t0,
		},
	];

	const files: DataFile[] = [
		{
			path: "data.csv",
			datasetRid: d("flights"),
			transactionRid: "ri.foundry-catalog.main.transaction.flights-1",
			sizeBytes: 0,
			content:
				"flight_id,origin,dest,delay_min,date\n1,JFK,LAX,12,2026-10-25\n2,SFO,ORD,0,2026-10-26\n3,BOS,SEA,45,2026-10-27\n",
		},
		{
			path: "data.csv",
			datasetRid: d("airports"),
			transactionRid: "ri.foundry-catalog.main.transaction.airports-1",
			sizeBytes: 0,
			content:
				"code,city,lat,lon,location\nJFK,New York,40.64,-73.78,dr5x1n711\nLAX,Los Angeles,33.94,-118.41,9q5c1d86z\nSFO,San Francisco,37.62,-122.38,9q8yp0t87\nORD,Chicago,41.98,-87.90,dp3qzf1pj\nBOS,Boston,42.37,-71.01,drt901hp5\nSEA,Seattle,47.45,-122.31,c23jby086\n",
		},
	].map((f) => ({ ...f, sizeBytes: Buffer.byteLength(f.content) }));

	const schemas: Schema[] = [
		{
			datasetRid: d("flights"),
			branchId: "master",
			fields: [
				{ name: "flight_id", type: "INTEGER", nullable: false },
				{ name: "origin", type: "STRING", nullable: false },
				{ name: "dest", type: "STRING", nullable: false },
				{ name: "delay_min", type: "INTEGER", nullable: true },
				{ name: "date", type: "DATE", nullable: true },
			],
		},
		{
			datasetRid: d("airports"),
			branchId: "master",
			fields: [
				{ name: "code", type: "STRING", nullable: false },
				{ name: "city", type: "STRING", nullable: false },
				{ name: "lat", type: "DOUBLE", nullable: true },
				{ name: "lon", type: "DOUBLE", nullable: true },
				{ name: "location", type: "STRING", nullable: true },
			],
		},
	];

	const europeanAirports = [
		{ code: "LHR", city: "London", lat: 51.47, lon: -0.4543 },
		{ code: "CDG", city: "Paris", lat: 49.0097, lon: 2.5479 },
		{ code: "AMS", city: "Amsterdam", lat: 52.3105, lon: 4.7683 },
		{ code: "FRA", city: "Frankfurt", lat: 50.0379, lon: 8.5622 },
		{ code: "MAD", city: "Madrid", lat: 40.4983, lon: -3.5676 },
		{ code: "LIS", city: "Lisbon", lat: 38.7742, lon: -9.1342 },
		{ code: "FCO", city: "Rome", lat: 41.8003, lon: 12.2389 },
		{ code: "ATH", city: "Athens", lat: 37.9364, lon: 23.9445 },
		{ code: "CPH", city: "Copenhagen", lat: 55.618, lon: 12.6508 },
		{ code: "OSL", city: "Oslo", lat: 60.1939, lon: 11.1004 },
	];

	{
		const airportFile = files.find((file) => file.datasetRid === d("airports"));
		if (airportFile) {
			airportFile.content += europeanAirports
				.map((airport) => {
					const bounds = [
						[-180, 180],
						[-90, 90],
					];
					const coordinates = [airport.lon, airport.lat];
					let hash = "";
					let value = 0;
					for (let bit = 0; bit < 45; bit++) {
						const axis = bit % 2;
						const midpoint = (bounds[axis][0] + bounds[axis][1]) / 2;
						const upper = coordinates[axis] >= midpoint;
						value = value * 2 + Number(upper);
						bounds[axis][upper ? 0 : 1] = midpoint;
						if (bit % 5 === 4) {
							hash += "0123456789bcdefghjkmnpqrstuvwxyz"[value];
							value = 0;
						}
					}
					return `${airport.code},${airport.city},${airport.lat},${airport.lon},${hash}\n`;
				})
				.join("");
			airportFile.sizeBytes = Buffer.byteLength(airportFile.content);
		}
		const statuses = [
			"Operational",
			"Operational",
			"Operational",
			"Monitoring",
			"Alert",
		];
		const shippingLanes = [
			[-5.5, 49.8, 3.5, 52.2],
			[-10.2, 37.0, -10.0, 43.5],
			[3.5, 54.5, 9.5, 58.0],
			[1.5, 38.0, 11.0, 38.5],
			[15.0, 35.0, 25.0, 35.0],
		];
		const tracks = Array.from({ length: 200 }, (_, index) => {
			const airport = europeanAirports[index % europeanAirports.length];
			const vessel = index % 3 === 0;
			const fraction = (((index * 37) % 197) + 1) / 199;
			const destination =
				europeanAirports[(index + 3) % europeanAirports.length];
			const lane = shippingLanes[index % shippingLanes.length];
			const lat = vessel
				? lane[1] + (lane[3] - lane[1]) * fraction
				: airport.lat + (destination.lat - airport.lat) * fraction;
			const lon = vessel
				? lane[0] + (lane[2] - lane[0]) * fraction
				: airport.lon + (destination.lon - airport.lon) * fraction;
			return `${index + 1},${vessel ? "Vessel" : "Aircraft"} ${String(index + 1).padStart(3, "0")},${vessel ? "Vessel" : "Aircraft"},${statuses[index % statuses.length]},${airport.code},${lat.toFixed(5)},${lon.toFixed(5)}`;
		});
		const demos = [
			{
				name: "tracked_assets",
				columns: [
					"asset_id",
					"name",
					"kind",
					"status",
					"airport",
					"lat",
					"lon",
				],
				rows: tracks,
			},
			{
				name: "areas_of_interest",
				columns: [
					"area_id",
					"name",
					"status",
					"airport",
					"lat",
					"lon",
					"radius_km",
				],
				rows: europeanAirports.map(
					(airport, index) =>
						`${index + 1},${airport.city} monitoring area,${statuses[index % statuses.length]},${airport.code},${airport.lat},${airport.lon},${80 + (index % 3) * 40}`,
				),
			},
			{
				name: "inv_organizations",
				description: "Synthetic investigation demo organizations",
				columns: ["org_id", "name", "sector", "country", "founded"],
				rows: [
					"O1,Halden Maritime Logistics,shipping,Norway,2009-03-14",
					"O2,Corvane Holdings,finance,Cyprus,2014-07-01",
					"O3,Brightwater Freight,shipping,Netherlands,2011-05-20",
					"O4,Ostrava Tool Works,manufacturing,Czechia,1998-10-02",
					"O5,Meridian Charitable Trust,nonprofit,Malta,2018-01-15",
				],
			},
			{
				name: "inv_people",
				description: "Synthetic investigation demo people",
				columns: ["person_id", "name", "role", "nationality", "born", "org_id"],
				rows: [
					"P1,Anja Vold,director,Norway,1974-06-02,O1",
					"P2,Tomas Reiner,accountant,Czechia,1981-11-19,O2",
					"P3,Lena Markovic,broker,Serbia,1986-02-27,O2",
					"P4,Joris Bakker,captain,Netherlands,1969-08-08,O3",
					"P5,Petr Hajek,procurement lead,Czechia,1977-04-30,O4",
					"P6,Sofia Grech,trustee,Malta,1990-09-12,O5",
					"P7,Mikkel Strand,deckhand,Norway,1995-12-01,O1",
					"P8,Ilse de Wit,compliance officer,Netherlands,1983-03-03,O3",
				],
			},
			{
				name: "inv_events",
				description: "Synthetic investigation demo events",
				columns: [
					"event_id",
					"title",
					"kind",
					"occurred_on",
					"location",
					"person_id",
					"org_id",
				],
				rows: [
					"E1,Charter agreement signed,contract,2026-02-11,Bergen,P1,O3",
					"E2,Wire transfer of 240000 EUR,payment,2026-03-02,Limassol,P2,O1",
					"E3,Shell company registered,filing,2026-03-19,Valletta,P6,O5",
					"E4,Cargo manifest amended,shipping,2026-04-07,Rotterdam,P4,O3",
					"E5,Machine parts order,purchase,2026-04-22,Ostrava,P5,O2",
					"E6,Port call outside schedule,shipping,2026-05-09,Gdansk,P7,O1",
					"E7,Donation received,payment,2026-05-30,Valletta,P3,O5",
					"E8,Compliance alert raised,report,2026-06-14,Amsterdam,P8,O3",
					"E9,Board meeting,meeting,2026-07-01,Limassol,P1,O2",
					"E10,Second wire transfer,payment,2026-07-18,Limassol,P3,O4",
					"E11,Vessel inspection,inspection,2026-08-05,Rotterdam,P4,O1",
					"E12,Account frozen,report,2026-09-22,Nicosia,P2,O2",
				],
			},
		];
		for (const demo of demos) {
			const datasetRid = d(demo.name);
			const transactionRid = `ri.foundry-catalog.main.transaction.${demo.name}-1`;
			const content = `${demo.columns.join(",")}\n${demo.rows.join("\n")}\n`;
			resources.push({
				rid: datasetRid,
				name: demo.name,
				type: "dataset",
				parent: r("datasets"),
				createdBy: meId,
				createdAt: t0,
				updatedAt: t0,
				description: demo.description ?? "Synthetic European operations demo",
			});
			branches.push({
				id: "master",
				rid: `ri.foundry-catalog.main.branch.${demo.name}-master`,
				datasetRid,
				parentBranchId: null,
				createdAt: t0,
			});
			transactions.push({
				rid: transactionRid,
				datasetRid,
				branchId: "master",
				status: "COMMITTED",
				type: "SNAPSHOT",
				startedAt: t0,
				closedAt: t0,
			});
			files.push({
				path: "data.csv",
				datasetRid,
				transactionRid,
				sizeBytes: Buffer.byteLength(content),
				content,
			});
			schemas.push({
				datasetRid,
				branchId: "master",
				fields: demo.columns.map((name) => ({
					name,
					type: ["lat", "lon", "radius_km"].includes(name)
						? "DOUBLE"
						: "STRING",
					nullable: false,
				})),
			});
		}
	}

	const link = (
		id: string,
		from: string,
		fromKey: string,
		to: string,
		toKey: string,
		metadata: Record<string, string>,
	): LinkTypeDef => ({
		id,
		rid: `ri.ontology.main.link-type.${id}`,
		fromObjectType: from,
		fromKey,
		toObjectType: to,
		toKey,
		cardinality: "ONE_TO_MANY",
		metadata,
	});
	const linkTypes = [
		link("inv-org-members", "inv_organizations", "org_id", "inv_people", "org_id", {
			manyApiName: "members",
			manyPluralDisplayName: "Members",
			oneApiName: "organization",
			oneDisplayName: "Organization",
			onePluralDisplayName: "Organizations",
		}),
		link("inv-person-events", "inv_people", "person_id", "inv_events", "person_id", {
			manyApiName: "events",
			manyPluralDisplayName: "Events",
			oneApiName: "subject",
			oneDisplayName: "Subject",
			onePluralDisplayName: "Subjects",
		}),
		link("inv-org-events", "inv_organizations", "org_id", "inv_events", "org_id", {
			manyApiName: "events",
			manyPluralDisplayName: "Events",
			oneApiName: "organization",
			oneDisplayName: "Organization",
			onePluralDisplayName: "Organizations",
		}),
		link(
			"tracked_assets-airport",
			"airports",
			"code",
			"tracked_assets",
			"airport",
			{
				manyApiName: "tracked_assets",
				manyPluralDisplayName: "Tracked assets",
				oneApiName: "airport",
				oneDisplayName: "Airport",
				onePluralDisplayName: "Airports",
			},
		),
		link(
			"areas_of_interest-airport",
			"airports",
			"code",
			"areas_of_interest",
			"airport",
			{
				manyApiName: "areas_of_interest",
				manyPluralDisplayName: "Areas of interest",
				oneApiName: "airport",
				oneDisplayName: "Airport",
				onePluralDisplayName: "Airports",
			},
		),
		link("flight-origin-airport", "airports", "code", "flights", "origin", {
			manyApiName: "flights",
			manyPluralDisplayName: "Flights",
			oneApiName: "originAirport",
			oneDisplayName: "Origin airport",
			onePluralDisplayName: "Origin airports",
		}),
		link(
			"customer-orders",
			"customers",
			"customer_id",
			"orders",
			"customer_id",
			{
				manyApiName: "orders",
				manyPluralDisplayName: "Orders",
				oneApiName: "customer",
				oneDisplayName: "Customer",
				onePluralDisplayName: "Customers",
			},
		),
		link("product-orders", "products", "product_id", "orders", "product_id", {
			manyApiName: "orders",
			manyPluralDisplayName: "Orders",
			oneApiName: "product",
			oneDisplayName: "Product",
			onePluralDisplayName: "Products",
		}),
		link(
			"customer-events",
			"customers",
			"customer_id",
			"events",
			"customer_id",
			{
				manyApiName: "events",
				manyPluralDisplayName: "Events",
				oneApiName: "customer",
				oneDisplayName: "Customer",
				onePluralDisplayName: "Customers",
			},
		),
	];
	return { resources, branches, transactions, files, schemas, linkTypes };
};
