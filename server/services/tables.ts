import {
	branches,
	branchesOf,
	byRid,
	isDataset,
	now,
	type Resource,
	resources,
	scheduleFlush,
	type Schema,
	schemaOf,
	schemas,
	txnsOf,
} from "../lib/store";
import { authorize, deniedResponse, rawReadAllowed, READ, readabilityFor, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { activeFiles } from "../query/executor";
import { json, type Service } from "../router";
import { parseCsv } from "./foundry-sql-server";

const datasetPrefix = "ri.foundry.main.dataset.";
const tablePrefix = "ri.tables.main.table.";
const defaultBranch = "master";

const tableRidOf = (datasetRid: string) =>
	datasetRid.replace(datasetPrefix, tablePrefix);

const datasetOf = (tableRid: string) => {
	const datasetRid = tableRid.replace(tablePrefix, datasetPrefix);
	return isDataset(datasetRid) ? byRid(datasetRid) : undefined;
};

const guard = async (rid: string, operation: string) => {
	const decision = await authorize(rid, operation);
	return decision.allowed ? undefined : deniedResponse(decision);
};

const toTable = (ds: Resource) => ({
	rid: tableRidOf(ds.rid),
	name: ds.name,
	description: ds.description ?? "",
	datasetRid: ds.rid,
	connectionRid: null,
	upstream: { type: "foundry", foundry: {} },
	branchId: defaultBranch,
	createdBy: ds.createdBy,
	createdAt: ds.createdAt,
	updatedAt: ds.updatedAt,
});

const toSchema = (ds: Resource, schema: Schema | undefined, branchId = defaultBranch) => ({
	tableRid: tableRidOf(ds.rid),
	datasetRid: ds.rid,
	branchId,
	fieldSchemaList: (schema?.fields ?? []).map((f) => ({
		name: f.name,
		type: f.type,
		nullable: f.nullable,
		customMetadata: {},
	})),
	dataFrameReaderClass: "",
	customMetadata: {},
});

const versionsOf = (ds: Resource) =>
	txnsOf(ds.rid)
		.filter((t) => t.status === "COMMITTED")
		.reverse()
		.map((t) => ({
			type: "foundry",
			foundry: { transactionRid: t.rid, branchId: t.branchId },
		}));

type BranchRequest = { branches?: unknown; branchId?: unknown };

const requestedBranches = (value?: BranchRequest | null): string[] => {
	if (Array.isArray(value?.branches))
		return value.branches.filter((branch): branch is string => typeof branch === "string");
	return [typeof value?.branchId === "string" ? value.branchId : defaultBranch];
};

const requestedBranch = (ds: Resource, request?: BranchRequest | null) => {
	const available = branchesOf(ds.rid);
	return requestedBranches(request).find((name) => available.some((branch) => branch.id === name));
};

const resolveVersion = (ds: Resource, request: BranchRequest) => {
	const branch = requestedBranch(ds, request);
	const transaction = txnsOf(ds.rid)
		.filter((tx) => tx.status === "COMMITTED" && tx.branchId === branch)
		.at(-1);
	return transaction ? { version: { type: "foundry", foundry: { transactionRid: transaction.rid, branchId: transaction.branchId } }, securityRid: tableRidOf(ds.rid) } : null;
};

const tableRidFromBody = (value: any) =>
	typeof value?.tableRid === "string" ? value.tableRid : undefined;

const datasetRidFromBody = (value: any) => {
	if (typeof value?.datasetRid === "string") return value.datasetRid;
	const tableRid = tableRidFromBody(value);
	return tableRid?.replace(tablePrefix, datasetPrefix);
};

const fieldsFromBody = (value: any) => {
	const raw = Array.isArray(value?.fieldSchemaList)
		? value.fieldSchemaList
		: Array.isArray(value?.fields)
			? value.fields
			: undefined;
	if (!raw) return undefined;
	return raw.flatMap((field: any) =>
		typeof field?.name === "string" && typeof field?.type === "string"
			? [
					{
						name: field.name,
						type: field.type,
						nullable: field.nullable !== false,
					},
				]
			: [],
	);
};

const ensureMasterBranch = (datasetRid: string) => {
	if (branches.some((b) => b.datasetRid === datasetRid && b.id === defaultBranch))
		return;
	branches.push({
		id: defaultBranch,
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid,
		parentBranchId: null,
		createdAt: now(),
	});
};

const register = (value: any) => {
	const datasetRid = datasetRidFromBody(value);
	if (!datasetRid?.startsWith(datasetPrefix) || datasetRid === datasetPrefix) return undefined;
	const existing = byRid(datasetRid);
	if (existing) return existing.type === "dataset" ? existing : undefined;
	const stamp = now();
	const name =
		typeof value?.name === "string" && value.name
			? value.name
			: datasetRid.slice(datasetPrefix.length) || "table";
	const ds: Resource = {
		rid: datasetRid,
		name,
		type: "dataset",
		parent: null,
		createdBy: currentUser().id,
		createdAt: stamp,
		updatedAt: stamp,
		description:
			typeof value?.description === "string" ? value.description : undefined,
	};
	resources.push(ds);
	ensureMasterBranch(datasetRid);
	const fields = fieldsFromBody(value);
	if (fields)
		schemas.push({ datasetRid, branchId: defaultBranch, fields });
	scheduleFlush();
	return ds;
};

const writeSchema = (ds: Resource, branchId: string, value: unknown) => {
	const fields = fieldsFromBody(value);
	if (!fields) return;
	const existing = schemas.find(
		(s) => s.datasetRid === ds.rid && s.branchId === branchId,
	);
	if (existing) {
		existing.fields = fields;
		scheduleFlush();
		return;
	}
	schemas.push({ datasetRid: ds.rid, branchId, fields });
	scheduleFlush();
};

const requestedCapabilities = (value: URLSearchParams | any) => {
	const raw =
		value instanceof URLSearchParams
			? value.getAll("capabilities")
			: Array.isArray(value?.capabilities)
				? value.capabilities
				: [];
	return raw.length
		? raw.map(String)
		: ["BRANCHING", "EXTERNAL_LINK", "INCREMENTAL", "SECURITY", "VERSIONING"];
};

const capabilitiesOf = (capabilities: string[]) => {
	const result: Record<string, unknown> = {};
	if (capabilities.includes("VERSIONING"))
		result.versioning = {
			type: "discretePointsInTime",
			discretePointsInTime: {},
		};
	if (capabilities.includes("BRANCHING"))
		result.branching = { type: "singleBranch", branchId: defaultBranch };
	if (capabilities.includes("EXTERNAL_LINK"))
		result.externalLink = { supported: false };
	if (capabilities.includes("INCREMENTAL"))
		result.incremental = { supported: false };
	if (capabilities.includes("SECURITY")) result.security = { supported: false };
	return result;
};

const connectionOf = (ds: Resource, branchId = defaultBranch) => ({
	type: "foundry",
	foundry: { datasetRid: ds.rid, branchId },
});

const latestRows = (ds: Resource, branchId = defaultBranch) => {
	return activeFiles(ds.rid, branchId)
		.filter((f) => f.path.endsWith(".csv"))
		.flatMap((file) => {
			const [header, ...rows] = parseCsv(file.content);
			if (!header) return [];
			return rows.map((row) => Object.fromEntries(header.map((h, i) => [h, row[i] ?? ""])));
		});
};

const summaryStatisticsOf = (ds: Resource, branchId = defaultBranch) => {
	const rows = latestRows(ds, branchId);
	const schema = schemaOf(ds.rid, branchId);
	const columns = Object.fromEntries(
		(schema?.fields ?? []).map((field) => {
			const values = rows.map((row) => row[field.name]);
			const present = values.filter((value) => value !== "" && value != null);
			const numeric = present.map(Number).filter(Number.isFinite);
			return [
				field.name,
				{
					type: field.type,
					count: present.length,
					nullCount: rows.length - present.length,
					distinctCount: new Set(present).size,
					...(numeric.length
						? {
								min: numeric.reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY),
								max: numeric.reduce((max, value) => Math.max(max, value), Number.NEGATIVE_INFINITY),
								mean:
									numeric.reduce((sum, value) => sum + value, 0) /
									numeric.length,
							}
						: {}),
				},
			];
		}),
	);
	return {
		tableRid: tableRidOf(ds.rid),
		datasetRid: ds.rid,
		branchId,
		rowCount: rows.length,
		columns,
	};
};

const batchOf = async (rids: unknown, toEntry: (ds: Resource, rid: string) => unknown) => {
	const list = Array.isArray(rids) ? (rids as string[]) : [];
	const visible = await readabilityFor();
	return Object.fromEntries(
		list.flatMap((rid) => {
			const ds = datasetOf(rid);
			return ds && visible(ds.rid) ? [[rid, toEntry(ds, rid)]] : [];
		}),
	);
};

const svc: Service = {
	name: "tables",
	prefix: "/tables/api",
	handle: async ({ path, url, method, body }) => {
		const rest = path.slice("/tables/api".length);

		if (method === "GET" && rest === "/tables") {
			if (url.searchParams.get("connectionRid"))
				return json({ tables: [], nextPageToken: null });
			const requestedLimit = Number(
				url.searchParams.get("limit") ??
					url.searchParams.get("pageSize") ??
					100,
			);
			const limit = Number.isInteger(requestedLimit)
				? Math.max(1, Math.min(requestedLimit, 1000))
				: 100;
			const requestedStart = Number(url.searchParams.get("pageToken") ?? 0);
			const start = Number.isInteger(requestedStart)
				? Math.max(0, requestedStart)
				: 0;
			const visible = await readabilityFor();
			const found = resources.filter((r) => r.type === "dataset" && visible(r.rid)).map(toTable);
			return json({
				tables: found.slice(start, start + limit),
				nextPageToken:
					start + limit < found.length ? String(start + limit) : null,
			});
		}

		if (method === "POST" && rest === "/tables") {
			const input = await body();
			const requested = datasetRidFromBody(input);
			if (requested && byRid(requested)) {
				const denied = await guard(requested, WRITE);
				if (denied) return denied;
			}
			const ds = register(input);
			if (!ds) return invalidArgument("Default:InvalidArgument", { message: "tableRid or datasetRid is required" });
			return json(toTable(ds));
		}

		if (method === "POST" && rest === "/tables/batch") {
			return json({ tables: await batchOf(await body(), toTable) });
		}

		if (method === "POST" && rest === "/tables/batch/schema") {
			const request = await body();
			if (Array.isArray(request)) return json(await batchOf(request, (ds) => toSchema(ds, schemaOf(ds.rid, defaultBranch))));
			const visibleSchemas = await readabilityFor();
			return json({ schemas: Object.fromEntries(Object.entries(request.requests ?? {}).flatMap(([rid, options]) => {
				const ds = datasetOf(rid);
				const branch = ds && requestedBranch(ds, options as BranchRequest);
				return ds && branch && visibleSchemas(ds.rid) ? [[rid, toSchema(ds, schemaOf(ds.rid, branch), branch)]] : [];
			})) });
		}

		if (method === "POST" && rest === "/tables/batch/version") {
			const request = await body();
			const visibleVersions = await readabilityFor();
			return json({ versions: Object.fromEntries(Object.entries(request.requests ?? {}).flatMap(([rid, options]) => {
				const ds = datasetOf(rid);
				return ds && visibleVersions(ds.rid) ? [[rid, resolveVersion(ds, options as BranchRequest)]] : [];
			})) });
		}

		if (method === "POST" && rest === "/tables/batch/capabilities") {
			const request = await body();
			const rids = Array.isArray(request) ? request : (request as any)?.tableRids;
			return json(
				await batchOf(rids, (_ds, rid) =>
					capabilitiesOf(requestedCapabilities((request as any)?.requests?.[rid])),
				),
			);
		}

		const match = rest.match(
			/^\/tables\/(?:v[23]\/)?([^/]+)\/(versions|schema|branches|connection|capabilities|statistics\/summary)$/,
		);
		if (!match) return undefined;

		const [, tableRid, resource] = match;
		const ds = datasetOf(tableRid);
		if (!ds) return resourceNotFound("Default:NotFound", { tableRid });
		const writesSchema = resource === "schema" && method === "PUT" && fieldsFromBody(await body()) !== undefined;
		const denied = await guard(ds.rid, writesSchema ? WRITE : READ);
		if (denied) return denied;

		if (resource === "schema" && ["GET", "PUT", "POST"].includes(method)) {
			const request = method === "GET" ? {} : await body();
			const branch = requestedBranch(ds, request);
			if (!branch) return json(null);
			if (writesSchema) writeSchema(ds, branch, request);
			return json(toSchema(ds, schemaOf(ds.rid, branch), branch));
		}

		if (resource === "versions" && ["GET", "POST"].includes(method)) {
			if (method === "POST") return json(resolveVersion(ds, await body()));
			const versions = versionsOf(ds);
			const offset = Math.max(0, Number(url.searchParams.get("pageToken") ?? 0) || 0);
			const limit = Math.max(1, Number(url.searchParams.get("limit") ?? versions.length) || versions.length);
			return json({ versions: versions.slice(offset, offset + limit), nextPageToken: offset + limit < versions.length ? String(offset + limit) : null });
		}

		if (resource === "branches" && method === "POST") {
			const request = await body();
			const names = requestedBranches(request);
			return json({ branches: Object.fromEntries(branchesOf(ds.rid).filter((branch) => names.includes(branch.id)).map((branch) => [branch.id, { branchId: branch.id }])) });
		}

		if (resource === "connection" && ["GET", "PUT", "POST"].includes(method)) {
			const branch = requestedBranch(ds, method === "GET" ? {} : await body());
			if (!branch) return json(null);
			return json(connectionOf(ds, branch));
		}

		if (resource === "capabilities" && method === "GET") {
			return json(capabilitiesOf(requestedCapabilities(url.searchParams)));
		}

		if (resource === "statistics/summary" && ["PUT", "POST"].includes(method)) {
			const branch = requestedBranch(ds, await body());
			if (!branch) return json(null);
			if (!rawReadAllowed(ds.rid, branch))
				return permissionDenied("Default:PermissionDenied", {
					resourceRid: ds.rid,
					reason: "row or column policies apply; read through a query instead",
				});
			return json(summaryStatisticsOf(ds, branch));
		}

		return undefined;
	},
};

export default svc;
